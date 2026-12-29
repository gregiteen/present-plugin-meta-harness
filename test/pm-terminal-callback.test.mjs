import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { flushPendingPmTerminalCallbacks, notifyProjectManagerTerminal } from '../src/analytics.mjs';
import { deliverMcpAlert } from '../src/mcp-server.mjs';

test('MH-PM-03: notifyProjectManagerTerminal persists durable retry marker on Cloud failure and drains on recovery', async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-cb-'));
  try {
    const failed = await notifyProjectManagerTerminal({
      jobId: 'job-cb-1',
      pmRunId: 'pm-run-1',
      status: 'failed',
      summary: 'Worker failed deterministic gate',
      needsHuman: true,
      baseDir,
      runner: async () => ({ exitCode: 1, stdout: '', stderr: 'Cloud unreachable' }),
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.retryQueued, true);

    const marker = path.join(baseDir, 'pm-callback-retries', 'job-cb-1.json');
    assert.equal(fs.existsSync(marker), true);

    const calls = [];
    const flushed = await flushPendingPmTerminalCallbacks({
      baseDir,
      runner: async (bin, args) => {
        calls.push({ bin, args });
        return { exitCode: 0, stdout: JSON.stringify({ ok: true }), stderr: '' };
      },
    });
    assert.equal(flushed.ok, true);
    assert.equal(flushed.delivered, 1);
    assert.equal(flushed.remaining, 0);
    assert.equal(fs.existsSync(marker), false);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].args.includes('notify-terminal'));
    assert.ok(calls[0].args.includes('--needs-human'));
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('MH-PM-03: deliverMcpAlert routes to Project Manager notify-terminal instead of direct alerts send', async () => {
  const prevSink = process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  const prevMode = process.env.TR_META_HARNESS_TEST_MODE;
  delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  delete process.env.TR_META_HARNESS_TEST_MODE;
  try {
    let called = null;
    await deliverMcpAlert(
      { kind: 'message:blocker', urgency: 'high', text: 'Need schema clarification' },
      {
        job: 'job-mcp-9',
        run: async (bin, args) => {
          called = { bin, args };
          return { stdout: JSON.stringify({ ok: true }), stderr: '' };
        },
      },
    );
    assert.ok(called, 'Expected runner to be invoked');
    assert.deepEqual(called.args.slice(0, 3), ['project-manager', 'runs', 'notify-terminal']);
    assert.ok(!called.args.includes('alerts'));
    assert.ok(called.args.includes('--needs-human'));
  } finally {
    if (prevSink !== undefined) process.env.TR_META_HARNESS_ALERT_TEST_SINK = prevSink;
    if (prevMode !== undefined) process.env.TR_META_HARNESS_TEST_MODE = prevMode;
  }
});
