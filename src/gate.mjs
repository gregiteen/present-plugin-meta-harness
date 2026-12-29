/** Run the repository's own quality gates through the code-quality plugin with mesh offload and load accounting. */
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { cancellationResult, runProcess } from './worker.mjs';
import { registerExternalLoad } from './capacity.mjs';

const run = async (binary, args, { cwd, timeoutMs }) => {
  // Asynchronous, so a gate never stalls another agent in the same run, and stoppable with the run.
  const result = await runProcess(binary, args, { cwd, timeoutMs, env: process.env, maxBytes: 16 * 1024 * 1024 });
  return { status: result.exitCode, stdout: result.stdout, stderr: result.stderr, error: result.reason ? new Error(result.reason) : undefined };
};

function isLockContention(status, report, output) {
  return (status === 3 || report?.exit_code === 3) && /already running|machine-wide lock/i.test(output);
}

export async function runQualityGate(directory, {
  tier = 'fast',
  route = 'auto',
  runner = run,
  registerLoad = registerExternalLoad,
  timeoutMs = tier === 'full' ? 0 : 600000,
  lockWaitMs = 900_000,
  lockPollMs = 10_000,
  sleep = delay,
} = {}) {
  let externalLoad = null;
  if (typeof registerLoad === 'function') {
    try {
      externalLoad = await registerLoad(`gate-${tier}-${randomUUID().slice(0, 8)}`);
    } catch { /* non-fatal in isolated environments without an active host store */ }
  }
  const deadline = Date.now() + Math.max(0, lockWaitMs);
  const bin = process.env.TOTAL_RECALL_BIN || process.env.PRESENT_BIN || 'present';
  const args = ['code-quality', 'run', '--tier', tier, ...(route ? ['--route', String(route)] : []), '--json'];
  try {
    for (;;) {
      const result = await runner(bin, args, { cwd: directory, timeoutMs });
      const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
      if (result.error || result.status === null) return { status: 'unavailable', passed: false, tier, route, summary: `The gate did not run: ${result.error?.message || 'terminated'}` };
      let report = null;
      try { report = JSON.parse(result.stdout); } catch { /* a text report */ }
      if (isLockContention(result.status, report, output)) {
        if (cancellationResult()) return { status: 'cancelled', passed: false, tier, route, summary: 'Gate cancelled while waiting for code-quality lock.', report };
        const remaining = deadline - Date.now();
        if (remaining > 0) {
          await sleep(Math.min(lockPollMs, remaining));
          continue;
        }
        return { status: 'locked', passed: false, tier, route, summary: output.slice(-2000), report };
      }
      if (/No code-quality state|No checks at tier/.test(output)) return { status: 'unconfigured', passed: false, tier, route, summary: String(report?.error || output).slice(0, 500) };
      return { status: result.status === 0 ? 'passed' : 'failed', passed: result.status === 0, tier, route, summary: output.slice(-2000), report };
    }
  } finally {
    try { await externalLoad?.release?.(); } catch { /* ignore */ }
  }
}
