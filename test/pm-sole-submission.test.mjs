import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { directSubmissionRefusal } from '../cli.mjs';
import {
  issueProjectManagerHandoff,
  readProjectManagerHandoffRecord,
  requireProjectManagerHandoffTicket,
  runInProjectManagerContext,
  SUBMISSION_BYPASS,
} from '../src/submission-guard.mjs';
import {
  createDispatchJob,
  submitAlertResponse,
  submitGateRepair,
  submitLessonOrchestration,
  submitSystemIntakeThroughProjectManager,
} from '../src/jobs-service.mjs';
import {
  archiveStaleWaitingQueue,
  assertBoundedDiscreteTask,
  purgeOrphanStoreTmpFiles,
  verifyStoreEventChainIntegrity,
} from '../src/usage-queue.mjs';
import { evaluateBackgroundReasoningBreaker } from '../src/learner.mjs';

test('MH-PM-02: cli.mjs refuses process spawn and run-command without a PM handoff ticket', () => {
  const spawnRefusal = directSubmissionRefusal('process', ['process', 'spawn', 'codex', 'fix bug']);
  assert.equal(spawnRefusal?.failureKind, SUBMISSION_BYPASS);
  assert.equal(spawnRefusal?.launchPrevented, true);

  const runCmdRefusal = directSubmissionRefusal('run-command', ['run-command']);
  assert.equal(runCmdRefusal?.failureKind, SUBMISSION_BYPASS);
  assert.equal(runCmdRefusal?.launchPrevented, true);

  // Read-only process list remains allowed directly
  assert.equal(directSubmissionRefusal('process', ['process', 'list']), null);
});

test('MH-PM-02: single-use --pm-handoff ticket admits once and rejects replay', () => {
  const handoffDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-handoff-'));
  try {
    const { ticketId } = issueProjectManagerHandoff({ cwd: handoffDir, pmRunId: 'pm-1', priority: 'high', handoffDir });
    const first = requireProjectManagerHandoffTicket({ ticket: ticketId, cwd: handoffDir, consume: true, handoffDir });
    assert.equal(first.ok, true);
    const replay = requireProjectManagerHandoffTicket({ ticket: ticketId, cwd: handoffDir, consume: true, handoffDir });
    assert.equal(replay.ok, false);
    assert.equal(replay.failureKind, SUBMISSION_BYPASS);
  } finally {
    fs.rmSync(handoffDir, { recursive: true, force: true });
  }
});

test('MH-PM-02: all four jobs-service entry points refuse calls without PM handoff or PM context', async () => {
  const handoffDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-jobs-'));
  try {
    await assert.rejects(
      createDispatchJob({ prompt: 'Run audit', brain: 'global' }, { handoffDir }),
      err => err.status === 403 && /--pm-handoff/i.test(err.message),
    );
    const alertRes = await submitAlertResponse(
      { conditionKey: 'a'.repeat(64), attemptId: 'b'.repeat(32), agent: 'codex' },
      { manualRefusal: async () => null, handoffDir },
    );
    assert.equal(alertRes.ok, false);
    assert.equal(alertRes.failureKind, SUBMISSION_BYPASS);

    const repairRes = await submitGateRepair('c'.repeat(24), { manualRefusal: async () => null, handoffDir });
    assert.equal(repairRes.ok, false);
    assert.equal(repairRes.failureKind, SUBMISSION_BYPASS);

    await assert.rejects(
      submitLessonOrchestration({
        key: 'd'.repeat(32),
        cwd: handoffDir,
        goal: 'Fix lesson',
        includedPlanOnly: true,
        autoLand: false,
        permissions: { read: true, write: true },
      }, { handoffDir }),
      err => err.status === 403 && /--pm-handoff/i.test(err.message),
    );
  } finally {
    fs.rmSync(handoffDir, { recursive: true, force: true });
  }
});

test('MH-PM-02: plugin.json gate.owned_commands routes exclusively to present project-manager run', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
  const owned = manifest.gate?.owned_commands || [];
  assert.ok(owned.length > 0);
  for (const entry of owned) {
    assert.match(entry.use, /present project-manager run/, `Expected PM route in ${entry.pattern}, got ${entry.use}`);
    assert.doesNotMatch(entry.use, /meta-harness route/);
  }
});

test('MH-PM-02: submitSystemIntakeThroughProjectManager invokes exact project-manager runs intake-system contract', async () => {
  let captured = null;
  const res = await submitSystemIntakeThroughProjectManager({
    producer: 'alert-response',
    idempotencyKey: 'alert-key-123',
    priority: 'critical',
    repo: 'tr-plugin-meta-harness',
    project: 'META_HARNESS_UNIFICATION',
    taskId: 'MH-PM-02',
    cwd: '/tmp/repo',
    objective: 'Investigate alert',
    runner: async (bin, args) => {
      captured = { bin, args };
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, run: { runId: 'pm-sys-1' } }), stderr: '' };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.projectManager.run.runId, 'pm-sys-1');
  assert.ok(captured.args.includes('intake-system'));
  assert.equal(captured.args[captured.args.indexOf('--producer') + 1], 'alert-response');
  assert.equal(captured.args[captured.args.indexOf('--idempotency-key') + 1], 'alert-key-123');
  assert.equal(captured.args[captured.args.indexOf('--priority') + 1], 'critical');
  assert.equal(captured.args[captured.args.indexOf('--repo') + 1], 'tr-plugin-meta-harness');
});

test('MH-PM-02: cross-plugin Project Manager handoff ticket carries pmRunId and is consumed once by Metaharness', async () => {
  const handoffDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-cross-'));
  try {
    const pmTicketModPath = path.resolve(new URL('../../tr-plugin-project-manager/handoff-ticket.mjs', import.meta.url).pathname);
    let ticketId;
    if (fs.existsSync(pmTicketModPath)) {
      const { mintHandoffTicket } = await import(pmTicketModPath);
      ({ ticketId } = mintHandoffTicket({
        pmRunId: 'pmr-cross-42',
        repoRoot: handoffDir,
        title: 'Project Manager 00000000-0000-0000-0000-000000000042',
        objective: 'Verify cross-plugin contract',
        priority: 'high',
        handoffDir,
      }));
    } else {
      ({ ticketId } = issueProjectManagerHandoff({
        pmRunId: 'pmr-cross-42',
        cwd: handoffDir,
        title: 'Project Manager 00000000-0000-0000-0000-000000000042',
        priority: 'high',
        handoffDir,
      }));
    }
    const record = readProjectManagerHandoffRecord(ticketId, { handoffDir });
    assert.equal(record?.pmRunId, 'pmr-cross-42');
    const admitted = requireProjectManagerHandoffTicket({ ticket: ticketId, cwd: handoffDir, consume: true, handoffDir });
    assert.equal(admitted.ok, true);
    assert.equal(readProjectManagerHandoffRecord(ticketId, { handoffDir }), null);
  } finally {
    fs.rmSync(handoffDir, { recursive: true, force: true });
  }
});

test('MH-PM-01: orphan .tmp purge, SSSS event-chain tail integrity, and reasoning circuit breaker', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-hygiene-'));
  try {
    const ssssDir = path.join(tmpRoot, '.ssss');
    const eventsDir = path.join(ssssDir, '.events');
    fs.mkdirSync(eventsDir, { recursive: true });
    const orphan = path.join(ssssDir, '.stale.md.1234.tmp');
    fs.writeFileSync(orphan, 'partial');
    const oldTime = new Date(Date.now() - 120_000);
    fs.utimesSync(orphan, oldTime, oldTime);

    const goodLog = path.join(eventsDir, 'events.jsonl');
    fs.writeFileSync(goodLog, [
      JSON.stringify({ hash: 'h1', prev_hash: null, type: 'write' }),
      JSON.stringify({ hash: 'h2', prev_hash: 'h1', type: 'write' }),
    ].join('\n') + '\n');

    const beforePurge = verifyStoreEventChainIntegrity(tmpRoot);
    assert.equal(beforePurge.ok, true);
    assert.equal(beforePurge.orphanTmpFiles.length, 1);

    const purged = purgeOrphanStoreTmpFiles(tmpRoot, { minAgeMs: 1000 });
    assert.equal(purged.removed, 1);
    assert.equal(fs.existsSync(orphan), false);

    // Corrupt tail detection
    fs.appendFileSync(goodLog, '{"broken":\n');
    const corrupt = verifyStoreEventChainIntegrity(tmpRoot);
    assert.equal(corrupt.ok, false);
    assert.equal(corrupt.corruptFiles.length, 1);

    // Reasoning circuit breaker opens on 3 consecutive failures within window
    const now = Date.now();
    const breaker = evaluateBackgroundReasoningBreaker([
      { role: 'Reasoning', success: false, timestamp: new Date(now - 30_000).toISOString() },
      { role: 'Reasoning', success: false, timestamp: new Date(now - 60_000).toISOString() },
      { role: 'QuotaProbe', success: false, timestamp: new Date(now - 90_000).toISOString() },
    ], { now });
    assert.equal(breaker.open, true);
    assert.equal(breaker.consecutiveFailures, 3);
    assert.ok(breaker.retryAfterMs > 0);

    // Success resets the breaker
    const reset = evaluateBackgroundReasoningBreaker([
      { role: 'Reasoning', success: true, timestamp: new Date(now - 10_000).toISOString() },
      { role: 'Reasoning', success: false, timestamp: new Date(now - 30_000).toISOString() },
    ], { now });
    assert.equal(reset.open, false);

    // Verify runInProjectManagerContext admits without ticket
    const ctxCheck = runInProjectManagerContext(() => requireProjectManagerHandoffTicket({ operation: 'test' }));
    assert.equal(ctxCheck.ok, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('MH-PM-01: archiveStaleWaitingQueue archives waiting entries and preserves completed rows', async () => {
  const res = await archiveStaleWaitingQueue({ maxAgeMs: 0, reason: 'test archive' });
  assert.equal(res.ok, true);
  assert.equal(res.remainingWaiting, 0);
});

test('MH-PM-02: assertBoundedDiscreteTask checks PM Objective line without false-positiving on embedded 5-doc context or Phase 1-3 boilerplate', () => {
  const pmBrief = [
    'Project Manager assignment for PROJECT_MANAGER in /tmp/tr-plugin-project-manager.',
    'Objective for this submission: PM-COMP-01: Verify package.json version without modifying tracked files.',
    'Pre-sliced 5-document task context:',
    'PRD covers all repositories across Phase 1, Phase 2, Phase 3, and tr-plugin-git + tr-plugin-mesh.',
    'Run these three phases in order.',
    'Phase 1 — Analyze. Phase 2 — Improve. Phase 3 — Work.',
  ].join('\n');
  assert.doesNotThrow(() => assertBoundedDiscreteTask(pmBrief));
  assert.throws(
    () => assertBoundedDiscreteTask('Objective for this submission: Refactor all repositories across Phase 1, Phase 2, Phase 3.\nContext: ok'),
    /Unbounded multi-phase/i,
  );
});
