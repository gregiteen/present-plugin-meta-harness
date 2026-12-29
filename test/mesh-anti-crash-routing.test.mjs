import test from 'node:test';
import assert from 'node:assert/strict';
import { portableOrchestration } from '../cli.mjs';
import {
  CLOUD_DAEMON_RAM_RESERVE_BYTES,
  evaluateNodeMemoryHealth,
  selectBestExecutionTarget,
} from '../src/capacity.mjs';
import { runQualityGate } from '../src/gate.mjs';

const GiB = 1024 ** 3;
const freshDisk = () => ({
  version: 1,
  observedAt: new Date().toISOString(),
  workspaceFreeBytes: 25 * GiB,
  scratchFreeBytes: 25 * GiB,
});

test('MH-PM-04: portableOrchestration allows write + --gate jobs for mesh placement', () => {
  assert.equal(portableOrchestration(['orchestrate', 'Fix bug', '--execute', '--gate']), true);
  assert.equal(portableOrchestration(['orchestrate', 'Fix bug', '--execute']), true);
  assert.equal(portableOrchestration(['orchestrate', 'Fix bug', '--execute', '--node', 'local']), false);
});

test('MH-PM-04: anti-crash memory health rejects >70% swap and protects Cloud 2.0 GiB daemon reserve', () => {
  const swapOverloaded = evaluateNodeMemoryHealth({
    memory: { swapUsedPercent: 89.6, availableBytes: 2 * GiB, totalBytes: 8 * GiB },
  });
  assert.equal(swapOverloaded.ok, false);
  assert.ok(swapOverloaded.reasons.includes('swap-pressure-limit'));

  const cloudBelowReserve = evaluateNodeMemoryHealth({
    memory: { swapUsedPercent: 10, availableBytes: 1.5 * GiB, totalBytes: 8 * GiB },
  }, { isCloud: true });
  assert.equal(cloudBelowReserve.ok, false);
  assert.ok(cloudBelowReserve.reasons.includes('cloud-daemon-ram-reserve'));

  const cloudHealthy = evaluateNodeMemoryHealth({
    memory: { swapUsedPercent: 10, availableBytes: CLOUD_DAEMON_RAM_RESERVE_BYTES + 0.5 * GiB, totalBytes: 8 * GiB },
  }, { isCloud: true });
  assert.equal(cloudHealthy.ok, true);
});

test('MH-PM-04: selectBestExecutionTarget ranks MacBook Pro ahead of swap-saturated Mac mini and tight Cloud', () => {
  const now = new Date().toISOString();
  const baseLimits = { minDiskFreeBytes: 5 * GiB, maxLoadPerCore: 0.85, maxManagedJobs: 2 };
  const result = selectBestExecutionTarget([
    {
      node: 'macmini.mesh.ultrachat.app',
      capacity: {
        ok: true, verdict: 'admit', saturated: false, loadPerCore: 0.4, runningManagedJobs: 1,
        loadObservedAt: now, limits: baseLimits, disk: freshDisk(),
        memory: { swapUsedPercent: 89.6, availableBytes: 1.5 * GiB, totalBytes: 16 * GiB },
      },
    },
    {
      node: 'cloud.mesh.ultrachat.app',
      capacity: {
        ok: true, verdict: 'admit', saturated: false, loadPerCore: 0.3, runningManagedJobs: 0,
        loadObservedAt: now, limits: baseLimits, disk: freshDisk(),
        memory: { swapUsedPercent: 5, availableBytes: 1.8 * GiB, totalBytes: 8 * GiB },
      },
    },
    {
      node: 'gregs-macbook-pro.mesh.ultrachat.app',
      capacity: {
        ok: true, verdict: 'admit', saturated: false, loadPerCore: 0.2, runningManagedJobs: 0,
        loadObservedAt: now, limits: baseLimits, disk: freshDisk(),
        memory: { swapUsedPercent: 12, availableBytes: 4.5 * GiB, totalBytes: 8 * GiB },
      },
    },
  ]);

  assert.equal(result.selected?.node, 'gregs-macbook-pro.mesh.ultrachat.app');
  assert.equal(result.rejected.length, 2);
});

test('MH-PM-04: runQualityGate routes through code-quality run --route auto and releases external load', async () => {
  let registered = 0;
  let released = 0;
  let capturedArgs = null;
  const gate = await runQualityGate('/tmp/repo', {
    tier: 'fast',
    registerLoad: async () => {
      registered += 1;
      return { release: async () => { released += 1; } };
    },
    runner: async (_bin, args) => {
      capturedArgs = args;
      return { status: 0, stdout: JSON.stringify({ ok: true }), stderr: '' };
    },
  });
  assert.equal(gate.passed, true);
  assert.equal(registered, 1);
  assert.equal(released, 1);
  assert.deepEqual(capturedArgs, ['code-quality', 'run', '--tier', 'fast', '--route', 'auto', '--json']);
});
