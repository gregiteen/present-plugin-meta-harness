/** Local admission owned by Metaharness and measured by System Monitor. */
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { activeManagedJobIds, processOwnsReceipt } from './jobs.mjs';
import { configDir, resolveScratchDir } from './paths.mjs';
import { readMetaharnessConfiguration } from './configuration.mjs';

const ownerAlive = ({ pid, recordedAt }) => processOwnsReceipt(pid, recordedAt);

function nodeConfigDir() {
  return configDir({ ...process.env, TR_SECRETS_BRAIN: process.env.TR_GLOBAL_BRAIN_DIR });
}

async function reservationStore() {
  const { PluginStateStore } = await import('./ssss-store.mjs');
  return new PluginStateStore(path.join(nodeConfigDir(), 'host-admission.json'), 'meta-harness');
}

function readReservations(store) {
  const rows = store.read([]);
  if (!Array.isArray(rows) || rows.some(row => !row?.id || !row.token || !Number.isSafeInteger(row.pid) || row.pid < 2)) {
    throw new Error('Invalid host admission reservations.');
  }
  return rows;
}

function currentIds(reservations, options) {
  const dirs = new Set([path.join(nodeConfigDir(), 'jobs'), options?.directory || path.join(configDir(), 'jobs')]);
  return new Set([
    ...[...dirs].flatMap(directory => activeManagedJobIds({ ...options, directory })),
    ...reservations.filter(ownerAlive).map(row => row.id),
  ]);
}

/** Diagnostic packet consumed by System Monitor without loading System Monitor back. */
export async function readManagedJobCount(options) {
  const runningManagedJobs = currentIds(readReservations(await reservationStore()), options).size;
  return { ok: true, schemaVersion: 1, observedAt: new Date().toISOString(), runningManagedJobs };
}

/** Disk evidence is a hard prerequisite, even for read-only or busy-node work. */
export function diskHoldReasons(capacity, now = Date.now()) {
  const reported = capacity?.reasons?.filter?.(reason => ['capacity-disk-unavailable', 'disk-free-limit'].includes(reason)) || [];
  if (reported.length) return [...new Set(reported)];
  const disk = capacity?.disk;
  const floor = capacity?.limits?.minDiskFreeBytes;
  const age = now - Date.parse(disk?.observedAt);
  const validBytes = bytes => Number.isSafeInteger(bytes) && bytes >= 0;
  if (disk?.version !== 1 || !Number.isSafeInteger(floor) || floor <= 0 ||
      !Number.isFinite(age) || age < -30_000 || age > 120_000 ||
      !validBytes(disk.workspaceFreeBytes) || !validBytes(disk.scratchFreeBytes)) {
    return ['capacity-disk-unavailable'];
  }
  return Math.min(disk.workspaceFreeBytes, disk.scratchFreeBytes) < floor ? ['disk-free-limit'] : [];
}

export function canReserveCapacity(capacity) {
  return diskHoldReasons(capacity).length === 0 && capacity?.ok === true &&
    capacity.verdict === 'admit' && evaluateNodeMemoryHealth(capacity).ok;
}

export const CLOUD_DAEMON_RAM_RESERVE_BYTES = 2 * 1024 ** 3;
export const MIN_AVAILABLE_RAM_BYTES = 1024 ** 3;
export const MAX_SAFE_SWAP_PERCENT = 70;
const DEFAULT_CLOUD_ROLES = new Set(['cloud', 'server', 'daemon']);

/** Evaluate optional System Monitor v2 memory/swap telemetry against anti-crash floors. */
export function evaluateNodeMemoryHealth(capacity, {
  isCloud = false,
  minAvailableRamBytes = MIN_AVAILABLE_RAM_BYTES,
  cloudReserveBytes = CLOUD_DAEMON_RAM_RESERVE_BYTES,
  maxSwapPercent = MAX_SAFE_SWAP_PERCENT,
} = {}) {
  const mem = capacity?.memory;
  if (!mem || typeof mem !== 'object') return { ok: true, reasons: [] };
  const reasons = [];
  if (Number.isFinite(mem.swapUsedPercent) && mem.swapUsedPercent > maxSwapPercent) {
    reasons.push('swap-pressure-limit');
  }
  const ramFloor = isCloud ? Math.max(minAvailableRamBytes, cloudReserveBytes) : minAvailableRamBytes;
  if (Number.isFinite(mem.availableBytes) && mem.availableBytes < ramFloor) {
    reasons.push(isCloud ? 'cloud-daemon-ram-reserve' : 'ram-floor-limit');
  }
  return { ok: reasons.length === 0, reasons };
}

/** Composite anti-crash score (lower is better; Infinity = disqualified). */
export function scoreExecutionNode(capacity, { isCloud = false } = {}) {
  if (!capacity || capacity.ok !== true || capacity.verdict !== 'admit' || capacity.saturated === true) return Infinity;
  if (diskHoldReasons(capacity).length > 0) return Infinity;
  if (!evaluateNodeMemoryHealth(capacity, { isCloud }).ok) return Infinity;
  const load = Number.isFinite(capacity.loadPerCore) ? capacity.loadPerCore : 1;
  const jobs = Number.isSafeInteger(capacity.runningManagedJobs) ? capacity.runningManagedJobs : 0;
  const mem = capacity.memory || {};
  const swapPenalty = Number.isFinite(mem.swapUsedPercent) ? (mem.swapUsedPercent / 100) * 3 : 0;
  const ramPenalty = Number.isFinite(mem.availableBytes) && Number.isFinite(mem.totalBytes) && mem.totalBytes > 0
    ? (1 - Math.min(1, mem.availableBytes / mem.totalBytes)) * 2
    : 0;
  const cloudBias = isCloud ? 0.35 : 0;
  return Number((load * 2 + jobs * 0.75 + swapPenalty + ramPenalty + cloudBias).toFixed(4));
}

/** Select the healthiest execution node across online mesh compute nodes and Cloudroom. */
export function selectBestExecutionTarget(nodes = [], { cloudHosts = null } = {}) {
  const isCloudHost = entry => {
    if (entry?.isCloud === true) return true;
    if (entry?.role && DEFAULT_CLOUD_ROLES.has(String(entry.role).toLowerCase())) return true;
    if (entry?.brainPort === 3900 || entry?.brain_port === 3900) return true;
    const id = String(entry?.node || entry?.hostname || '').toLowerCase();
    if (id === 'cloud' || id.startsWith('cloud.')) return true;
    if (cloudHosts instanceof Set) return cloudHosts.has(id);
    if (Array.isArray(cloudHosts)) return cloudHosts.map(h => String(h).toLowerCase()).includes(id);
    return false;
  };
  const ranked = [];
  const rejected = [];
  for (const entry of nodes) {
    const id = entry?.node || entry?.hostname || 'unknown';
    const isCloud = isCloudHost(entry);
    const capacity = entry?.capacity;
    const disk = capacity ? diskHoldReasons(capacity) : ['capacity-unavailable'];
    const mem = capacity ? evaluateNodeMemoryHealth(capacity, { isCloud }) : { ok: false, reasons: ['capacity-unavailable'] };
    const score = scoreExecutionNode(capacity, { isCloud });
    if (!Number.isFinite(score)) {
      rejected.push({ node: id, isCloud, reasons: [...new Set([...(capacity?.reasons || []), ...disk, ...mem.reasons])] });
    } else {
      ranked.push({ ...entry, node: id, isCloud, score });
    }
  }
  ranked.sort((a, b) => a.score - b.score || String(a.node).localeCompare(String(b.node)));
  return { selected: ranked[0] || null, ranked, rejected };
}

async function admissionSource({ cwd = process.cwd(), scratch } = {}) {
  const { hostModule } = await import('./executor.mjs');
  const { maxLoadPerCore, maxManagedJobs, minDiskFreeBytes } = await readMetaharnessConfiguration();
  const resolvedScratch = scratch ?? resolveScratchDir({ minDiskFreeBytes });
  const limits = { maxLoadPerCore, maxManagedJobs, minDiskFreeBytes };
  if (!Number.isSafeInteger(minDiskFreeBytes) || minDiskFreeBytes <= 0) throw new Error('Disk admission requires a positive whole byte floor.');
  if (!Number.isFinite(maxLoadPerCore) || maxLoadPerCore < 0 || !Number.isSafeInteger(maxManagedJobs) || maxManagedJobs < 0) {
    throw new Error('Host admission requires a non-negative load threshold and a non-negative whole managed-job limit; zero removes that limit.');
  }
  let read;
  try {
    const { loadPluginModule } = await hostModule('plugin-runtime');
    ({ readAdmissionCapacity: read } = await loadPluginModule('system-monitor', 'capacity', { activeRequired: true }));
  } catch { /* Missing capacity evidence holds a new launch. */ }
  return runningManagedJobs => {
    if (typeof read === 'function') {
      const result = read({ runningManagedJobs, limits, diskPaths: { workspace: cwd, scratch: resolvedScratch } });
      const reasons = [...new Set([...(result.reasons || []), ...diskHoldReasons({ ...result, limits })])];
      return { ...result, limits, reasons, verdict: reasons.length ? 'hold' : result.verdict };
    }
    return {
      ok: true, schemaVersion: 1, observedAt: new Date().toISOString(),
      loadObservedAt: null, loadPerCore: null, saturated: null, runningManagedJobs, limits,
      verdict: 'hold', reasons: ['capacity-source-unavailable', 'capacity-disk-unavailable'],
    };
  };
}

/** Pre-staging check: no reservation or job state is needed to measure disk space. */
export async function readDiskAdmission(options) {
  const measure = await admissionSource(options);
  const capacity = measure(0);
  const reasons = diskHoldReasons(capacity);
  return { ok: capacity.ok === true && reasons.length === 0, reasons, disk: capacity.disk };
}

export async function readCapacityStatus(options) {
  const measure = await admissionSource(options);
  return measure((await readManagedJobCount()).runningManagedJobs);
}

export async function readFleetCapacity() {
  const { hostModule, readPeerMetaHarness } = await import('./executor.mjs');
  const local = await readCapacityStatus();
  let mesh, targets;
  try {
    mesh = await hostModule('mesh');
    targets = mesh.listEnrichedMeshNodes();
  } catch (error) {
    return { ok: false, nodes: [{ node: 'local', self: true, capacity: local }], error: error.message };
  }
  const nodes = await Promise.all(targets.map(async target => {
    const node = target.hostname;
    if (target.self) return { node, self: true, capacity: local };
    if (!target.online || !target.ip || !target.access?.ssh_user) {
      return { node, status: target.online ? 'access-unavailable' : 'offline' };
    }
    try {
      const capacity = await readPeerMetaHarness(target, ['capacity-status'], { mesh });
      if (capacity.ok !== true || !['admit', 'hold'].includes(capacity.verdict)) {
        throw new Error(capacity.error || 'Invalid capacity result.');
      }
      return { node, capacity };
    } catch (error) {
      return { node, status: 'unavailable', error: error.message };
    }
  }));
  if (!targets.some(target => target.self)) nodes.unshift({ node: 'local', self: true, capacity: local });
  return { ok: true, observedAt: new Date().toISOString(), nodes };
}

async function mutateReservations(change) {
  for (;;) {
    const store = await reservationStore();
    const reservations = readReservations(store).filter(ownerAlive);
    const result = change(reservations);
    if (!result.write) return result.value;
    try { store.write(reservations); return result.value; }
    catch (error) { if (!error.message.includes('version conflict')) throw error; }
  }
}

export async function reserveCapacity(id, { cwd, scratch } = {}) {
  const measure = await admissionSource({ cwd, scratch });
  const token = randomUUID();
  return mutateReservations(reservations => {
    const ids = currentIds(reservations);
    const capacity = measure(ids.size);
    if (!canReserveCapacity(capacity)) return { value: { capacity } };
    if (ids.has(id)) throw new Error('The job already has a live owner.');
    reservations.push({ id, token, pid: process.pid, recordedAt: Date.now() });
    return {
      write: true,
      value: { capacity, release: () => mutateReservations(rows => {
        const index = rows.findIndex(row => row.token === token);
        if (index < 0) return { write: false };
        rows.splice(index, 1);
        return { write: true };
      }) },
    };
  });
}

/**
 * Count heavy work that Metaharness does not launch, such as a Code Quality gate, as a managed job for its whole run.
 * It is recorded without an admission check: the work runs, and the drain admits fewer jobs while it does.
 */
export async function registerExternalLoad(id, { pid = process.pid } = {}) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(id)) throw new Error('External load needs a stable ID.');
  if (!Number.isSafeInteger(pid) || pid < 2) throw new Error('External load needs the owning process ID.');
  const token = randomUUID();
  await mutateReservations(reservations => {
    reservations.push({ id, token, pid, recordedAt: Date.now(), external: true });
    return { write: true };
  });
  return { token, release: () => mutateReservations(rows => {
    const index = rows.findIndex(row => row.token === token);
    if (index < 0) return { write: false };
    rows.splice(index, 1);
    return { write: true };
  }) };
}

export function heldForCapacity(id, capacity) {
  const reason = capacity.reasons.join(', ');
  const message = `Job ${id} is held for host capacity (${reason}). It will retry automatically when capacity is available.`;
  return { ok: false, held: true, status: 'held', queued: true, queueId: id,
    failureKind: 'host-capacity', launchPrevented: true, error: message, message, capacity };
}
