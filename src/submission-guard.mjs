/**
 * Project Manager is the ONLY entry point for all work submissions to Metaharness.
 *
 * Nothing may call `meta-harness orchestrate`, `dispatch`, `route --execute`,
 * `coordinate --execute`, `resume`, `fork` or `usage-retry` directly.
 * Only Project Manager (`total-recall project-manager`) decides whether to invoke
 * Metaharness (by minting a single-use private handoff ticket or running inside an
 * in-process Project Manager context) or return direct execution instructions to the
 * calling agent.
 *
 * Read-only status and operator control commands (`status`, `watch`, `quota`,
 * `active-sessions`, `capacity-status`, `harness`, `cancel`, `reply`, `approve`,
 * `reviews`, `docs-*`) remain available directly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { configDir } from './paths.mjs';

const store = new AsyncLocalStorage();
const pmStore = new AsyncLocalStorage();

/** The failureKind a bypassing invocation reports at the tool layer. */
export const SUBMISSION_BYPASS = 'submission-bypass';

/** The sole sanctioned entry point for submitting work. */
export const PROJECT_MANAGER_COMMAND = 'present project-manager run --repo <repo> --project <name> --objective "<task>" --execute';

/** Retained alias so existing callers/tests inspecting ORCHESTRATION_COMMAND resolve to Project Manager. */
export const ORCHESTRATION_COMMAND = PROJECT_MANAGER_COMMAND;

/** Private single-use handoff flag passed exclusively by tr-plugin-project-manager. */
export const PM_HANDOFF_FLAG = '--pm-handoff';
export const PM_HANDOFF_TTL_MS = 120_000;

/** Retired operator escape hatches (kept solely for refusal recognition). */
export const OPERATOR_DIRECT_FLAG = '--operator-direct';
export const OPERATOR_DIRECT_ENV = 'TR_METAHARNESS_OPERATOR_DIRECT';

/** Legacy spellings, retained solely for refusal/compatibility recognition. */
export const ORCHESTRATOR_ISSUED_FLAG = '--orchestrator-issued';
export const ORCHESTRATOR_ISSUED_ENV = 'TR_META_HARNESS_ORCHESTRATOR_ISSUED';

export const MIGRATION_PENDING_ENV = 'TR_METAHARNESS_MIGRATION_PENDING';
export const MIGRATION_PENDING_PRODUCERS = Object.freeze({});

export const SUBMISSION = {
  PROJECT_MANAGER: 'project-manager',
  ORCHESTRATOR: 'orchestrator',
  ORCHESTRATOR_ISSUED: 'orchestrator-issued',
  MIGRATION_PENDING: 'migration-pending',
};

function defaultHandoffDir(handoffDir) {
  return handoffDir || path.join(configDir(), 'pm-handoffs');
}

export function issueProjectManagerHandoff({ title = null, cwd = null, pmRunId = null, objectiveSha256 = null, priority = null, handoffDir } = {}) {
  const dir = defaultHandoffDir(handoffDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ticketId = randomBytes(24).toString('hex');
  const now = Date.now();
  const record = {
    ticketId,
    issuer: 'project-manager',
    title: typeof title === 'string' && title.trim() ? title.trim() : null,
    cwd: typeof cwd === 'string' && cwd.trim() ? path.resolve(cwd) : null,
    ...(typeof pmRunId === 'string' && pmRunId.trim() ? { pmRunId: pmRunId.trim() } : {}),
    ...(typeof objectiveSha256 === 'string' && objectiveSha256.trim() ? { objectiveSha256: objectiveSha256.trim() } : {}),
    ...(typeof priority === 'string' && priority.trim() ? { priority: priority.trim() } : {}),
    issuedAt: now,
    expiresAt: now + PM_HANDOFF_TTL_MS,
  };
  fs.writeFileSync(path.join(dir, `${ticketId}.json`), JSON.stringify(record) + '\n', { mode: 0o600, flag: 'wx' });
  return { ticketId, expiresAt: record.expiresAt };
}

export function extractProjectManagerHandoff(args = []) {
  if (!Array.isArray(args)) return null;
  const idx = args.indexOf(PM_HANDOFF_FLAG);
  if (idx < 0) return null;
  const value = args[idx + 1];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function stripProjectManagerHandoff(args = []) {
  if (!Array.isArray(args)) return [];
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === PM_HANDOFF_FLAG) { i++; continue; }
    out.push(args[i]);
  }
  return out;
}

export function readProjectManagerHandoffRecord(ticketId, { handoffDir } = {}) {
  if (typeof ticketId !== 'string' || !/^[0-9a-f]{32,64}$/i.test(ticketId)) return null;
  const file = path.join(defaultHandoffDir(handoffDir), `${ticketId}.json`);
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (record?.issuer !== 'project-manager' || record?.ticketId !== ticketId) return null;
    if (!Number.isFinite(record?.expiresAt) || Date.now() > record.expiresAt) return null;
    return record;
  } catch {
    return null;
  }
}

export function verifyProjectManagerHandoff(ticketId, { consume = false, title, cwd, handoffDir } = {}) {
  if (typeof ticketId !== 'string' || !/^[0-9a-f]{32,64}$/i.test(ticketId)) return false;
  const file = path.join(defaultHandoffDir(handoffDir), `${ticketId}.json`);
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return false;
  }
  const expired = !Number.isFinite(record?.expiresAt) || Date.now() > record.expiresAt;
  const validIssuer = record?.issuer === 'project-manager' && record?.ticketId === ticketId;
  const titleMatch = !record?.title || !title || record.title === title;
  const cwdMatch = !record?.cwd || !cwd || path.resolve(cwd) === record.cwd;
  if (consume || expired) {
    try { fs.unlinkSync(file); } catch { /* already consumed */ }
  }
  return validIssuer && !expired && titleMatch && cwdMatch;
}

export function runInProjectManagerContext(fn) {
  if (isProjectManagerContext()) return fn();
  const scope = { marker: Symbol('meta-harness.project-manager'), active: true, provenance: SUBMISSION.PROJECT_MANAGER };
  const release = () => { scope.active = false; };
  let outcome;
  try {
    outcome = pmStore.run(scope, fn);
    if (outcome && typeof outcome.then === 'function') return Promise.resolve(outcome).finally(release);
  } catch (error) {
    release();
    throw error;
  }
  release();
  return outcome;
}

export function isProjectManagerContext() {
  return pmStore.getStore()?.active === true;
}

/** Run an internal operation within its owning execution. Nested calls reuse the active owner. */
export function runInOrchestratorContext(fn, provenance = SUBMISSION.ORCHESTRATOR) {
  if (isOrchestratorContext()) return fn();
  const scope = { marker: Symbol('meta-harness.operator-submission'), active: true, provenance };
  const release = () => { scope.active = false; };
  let outcome;
  try {
    outcome = store.run(scope, fn);
    if (outcome && typeof outcome.then === 'function') return Promise.resolve(outcome).finally(release);
  } catch (error) {
    release();
    throw error;
  }
  release();
  return outcome;
}

export function isOrchestratorContext() {
  return store.getStore()?.active === true;
}

export function orchestratorMarker() {
  return isOrchestratorContext() ? store.getStore().marker : null;
}

export function requireDispatchAdmission(marker) {
  const current = orchestratorMarker();
  return current !== null && (marker === undefined || marker === current);
}

export function migrationPendingProducer({ operation, env = process.env } = {}) {
  const declared = typeof env?.[MIGRATION_PENDING_ENV] === 'string' ? env[MIGRATION_PENDING_ENV].trim() : '';
  const entry = declared ? MIGRATION_PENDING_PRODUCERS[declared] : null;
  if (!entry) return null;
  return operation === undefined || entry.arm === operation ? { id: declared, ...entry } : null;
}

export function submissionProvenance({ args = [], env = process.env, operation, consumeHandoff = false, handoffDir } = {}) {
  if (isOrchestratorContext()) return store.getStore().provenance;
  if (isProjectManagerContext()) return SUBMISSION.PROJECT_MANAGER;
  const ticket = extractProjectManagerHandoff(args);
  if (ticket) {
    const titleIdx = Array.isArray(args) ? args.indexOf('--title') : -1;
    const cwdIdx = Array.isArray(args) ? args.indexOf('--cwd') : -1;
    const title = titleIdx >= 0 ? args[titleIdx + 1] : undefined;
    const cwd = cwdIdx >= 0 ? args[cwdIdx + 1] : undefined;
    if (verifyProjectManagerHandoff(ticket, { consume: consumeHandoff, title, cwd, handoffDir })) {
      return SUBMISSION.PROJECT_MANAGER;
    }
  }
  if (migrationPendingProducer({ operation, env })) return SUBMISSION.MIGRATION_PENDING;
  return null;
}

export function requireProjectManagerHandoffTicket({
  ticket,
  pmHandoff,
  cwd,
  title,
  operation = 'submission',
  surface,
  consume = true,
  handoffDir,
} = {}) {
  if (isOrchestratorContext()) return { ok: true, provenance: store.getStore().provenance };
  if (isProjectManagerContext()) return { ok: true, provenance: SUBMISSION.PROJECT_MANAGER };
  const token = ticket ?? pmHandoff;
  if (token && verifyProjectManagerHandoff(token, { consume, cwd, title, handoffDir })) {
    return { ok: true, provenance: SUBMISSION.PROJECT_MANAGER };
  }
  const where = typeof surface === 'string' && surface.trim() ? surface.trim() : `meta-harness ${operation}`;
  return {
    ok: false,
    failureKind: SUBMISSION_BYPASS,
    launchPrevented: true,
    operatorAction: PROJECT_MANAGER_COMMAND,
    error: `${where} requires a single-use Project Manager --pm-handoff ticket. Submit work through \`${PROJECT_MANAGER_COMMAND}\`.`,
  };
}

export function submissionRecord(provenance, { producer } = {}) {
  if (provenance === SUBMISSION.MIGRATION_PENDING) {
    return { submission: provenance, ...(producer ? { migrationPending: producer } : {}) };
  }
  if (provenance === SUBMISSION.PROJECT_MANAGER || provenance === SUBMISSION.ORCHESTRATOR_ISSUED) {
    return { submission: provenance };
  }
  return {};
}

export function submissionDetail({ args = [], env = process.env, operation, handoffDir } = {}) {
  const provenance = submissionProvenance({ args, env, operation, consumeHandoff: false, handoffDir });
  const producer = provenance === SUBMISSION.MIGRATION_PENDING ? migrationPendingProducer({ operation, env })?.id : null;
  return submissionRecord(provenance, { producer });
}

export function submissionEnvironment(provenance, env = process.env) {
  const clean = { ...env }; delete clean[ORCHESTRATOR_ISSUED_ENV]; return clean;
}

export function issueOrchestratorContext(args = []) {
  return stripProjectManagerHandoff(args.filter(arg => arg !== ORCHESTRATOR_ISSUED_FLAG));
}

export function announceMigrationPending({ operation, env = process.env } = {}) {
  const producer = migrationPendingProducer({ operation, env });
  if (!producer) return null;
  const announcement = {
    warning: 'migration-pending-submission',
    producer: producer.id,
    owner: producer.owner,
    operation,
    message: `Producer ${producer.id} still calls \`meta-harness ${operation}\` directly. Submit work through \`${PROJECT_MANAGER_COMMAND}\`.`,
  };
  process.stderr.write(`${JSON.stringify(announcement)}\n`);
  return announcement;
}

export function requireOrchestratorSubmission({ operation, surface, args = [], env = process.env, consumeHandoff = false, handoffDir } = {}) {
  const provenance = submissionProvenance({ args, env, operation, consumeHandoff, handoffDir });
  if (provenance === SUBMISSION.MIGRATION_PENDING) announceMigrationPending({ operation, env });
  if (provenance) return true;
  const verb = typeof operation === 'string' && operation.trim() ? operation.trim() : 'submission';
  const where = typeof surface === 'string' && surface.trim() ? surface.trim() : `meta-harness ${verb}`;
  return {
    ok: false,
    failureKind: SUBMISSION_BYPASS,
    launchPrevented: true,
    operatorAction: PROJECT_MANAGER_COMMAND,
    error: `${where} may not submit a job directly to Metaharness. Project Manager is the single entry point for all work; submit it with \`${PROJECT_MANAGER_COMMAND}\`. Project Manager decides whether to invoke Metaharness or return direct execution instructions to the calling agent. \`${OPERATOR_DIRECT_FLAG}\` and ${OPERATOR_DIRECT_ENV}=1 are retired and no longer admit a submission.`,
  };
}
