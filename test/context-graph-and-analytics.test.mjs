import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyContextCommand, createContextTracker, extractContextMetricsFromOutput, extractLlmUsage } from '../src/context-telemetry.mjs';
import { buildAnalyticsSuite, buildJobContextGraph, notifyProjectManagerTerminal, syncLearningsToProjectManager } from '../src/analytics.mjs';
import { recordRunReceipt, readReceipts } from '../src/learner.mjs';
import { createProgress } from '../src/worker.mjs';

test('classifyContextCommand and createContextTracker emit context-load and llm-usage frames and detect duplicate & dead slices', () => {
  assert.equal(classifyContextCommand('present tr-preflight --ack --task "x" --action read')?.source, 'preflight:full');
  assert.equal(classifyContextCommand('present context "x" --progressive --stage 1')?.source, 'preflight:stage1');
  assert.equal(classifyContextCommand('present context --skill domains')?.skillId, 'domains');
  assert.equal(classifyContextCommand('present project-manager context --task PM-01')?.source, 'pm:context-slice');
  assert.equal(classifyContextCommand('present openwiki context "auth"')?.source, 'openwiki');

  const metrics = extractContextMetricsFromOutput('ready:true tokens:4339 budget:7000 rules:48 rules_hash:ab12cd34ef567890');
  assert.equal(metrics.tokensAdded, 4339);
  assert.equal(metrics.hash, 'ab12cd34ef567890');

  let clock = 1_700_000_000_000;
  const emitted = [];
  const tracker = createContextTracker({ startedAtMs: clock, now: () => clock });
  const fakeProgress = { event: frame => emitted.push(frame) };

  // 1. Preflight stage 0
  clock += 250;
  tracker.observeFrame('codex', {
    type: 'item.started',
    item: { id: 'c1', type: 'command_execution', command: 'present tr-preflight --ack --progressive --task "test"' },
  }, fakeProgress);
  clock += 300;
  tracker.observeFrame('codex', {
    type: 'item.completed',
    item: { id: 'c1', type: 'command_execution', command: 'present tr-preflight --ack --progressive --task "test"', aggregated_output: 'ready:true tokens:4200 budget:7000 rules_hash:1122334455667788' },
  }, fakeProgress);

  // 2. Duplicate preflight call -> flagged as duplicateTokens: 4200
  clock += 200;
  tracker.observeFrame('codex', {
    type: 'item.completed',
    item: { id: 'c2', type: 'command_execution', command: 'present tr-preflight --ack --progressive --task "test"', aggregated_output: 'ready:true tokens:4200 budget:7000 rules_hash:1122334455667788' },
  }, fakeProgress);

  // 3. Unused domain skill loaded (dead slice) + PM slice loaded
  clock += 150;
  tracker.observeFrame('codex', {
    type: 'item.completed',
    item: { id: 'c3', type: 'command_execution', command: 'present context --skill domains', aggregated_output: 'skill-rules:domains rules:2 tokens:240 rules_hash:deadbeef12345678' },
  }, fakeProgress);
  clock += 180;
  tracker.observeFrame('codex', {
    type: 'item.completed',
    item: { id: 'c4', type: 'command_execution', command: 'present project-manager context', aggregated_output: '{"estimatedTokens":1336,"documentDigest":"9988776655443322"}' },
  }, fakeProgress);

  // 4. Turn usage + coding edit + gate run
  clock += 1200;
  tracker.observeFrame('codex', {
    type: 'item.completed',
    item: { id: 'e1', type: 'file_change', changes: [{ path: 'src/app.mjs' }] },
  }, fakeProgress);
  tracker.observeFrame('codex', {
    type: 'turn.completed',
    usage: { input_tokens: 12000, cached_input_tokens: 9000, output_tokens: 800, reasoning_output_tokens: 200 },
  }, fakeProgress);
  clock += 2000;
  tracker.observeFrame('codex', {
    type: 'item.completed',
    item: { id: 'g1', type: 'command_execution', command: 'present code-quality test', aggregated_output: 'ok' },
  }, fakeProgress);

  clock += 500;
  const summary = tracker.finalize({ finishedAtMs: clock });
  assert.equal(summary.presentContextTokens, 4200 + 4200 + 240 + 1336);
  assert.equal(summary.duplicateContextTokens, 4200);
  assert.equal(summary.inputTokens, 12000);
  assert.equal(summary.cachedInputTokens, 9000);
  assert.equal(summary.outputTokens, 800);
  assert.equal(summary.reasoningTokens, 200);
  assert.equal(summary.totalTokens, 12800);
  assert.deepEqual(summary.deadContextSlices, ['skill:domains']);
  assert.ok(summary.stageDurationsMs.preflight > 0);
  assert.ok(summary.stageDurationsMs.gate > 0);
  assert.ok(emitted.some(e => e.kind === 'context-load' && e.duplicateTokens === 4200));
  assert.ok(emitted.some(e => e.kind === 'llm-usage' && e.cachedInputTokens === 9000));

  // Claude & AGY usage extraction
  const claudeU = extractLlmUsage('claude', { type: 'assistant', message: { usage: { input_tokens: 500, cache_read_input_tokens: 3500, output_tokens: 250 } } });
  assert.equal(claudeU.inputTokens, 4000);
  assert.equal(claudeU.cachedInputTokens, 3500);
  const agyU = extractLlmUsage('agy', { event: 'result', usage: { promptTokenCount: 6000, cachedContentTokenCount: 4500, candidatesTokenCount: 400 } });
  assert.equal(agyU.inputTokens, 6000);
  assert.equal(agyU.cachedInputTokens, 4500);
  assert.equal(agyU.isTerminalSummary, true);
});

test('buildJobContextGraph, buildAnalyticsSuite, enriched SSSS receipts, and PM feedback bridge work end-to-end', async t => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-ctx-analytics-'));
  const prevBrain = process.env.TR_SECRETS_BRAIN;
  process.env.TR_SECRETS_BRAIN = path.join(scratch, 'brain');
  t.after(() => {
    if (prevBrain === undefined) delete process.env.TR_SECRETS_BRAIN;
    else process.env.TR_SECRETS_BRAIN = prevBrain;
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  const jobsDir = path.join(scratch, 'brain', 'config', 'meta-harness', 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  const eventsFile = path.join(jobsDir, 'job-ctx-1.events.jsonl');
  let nowMs = Date.parse('2026-12-29T08:00:00.000Z');
  const prog = createProgress({ file: eventsFile, harness: 'codex', watchdog: false, now: () => nowMs });
  fs.writeFileSync(eventsFile.replace('.events.jsonl', '.session.json'), JSON.stringify({
    workspace: '/repos/present-plugin-project-manager',
    branch: 'meta-harness/job-ctx-1',
    request: { agent: 'codex', model: 'gpt-5.3-codex', maxTokens: 25000 },
  }));

  nowMs += 300;
  prog.event({
    kind: 'context-load',
    source: 'preflight:stage0',
    label: 'Progressive Stage 0',
    tokensAdded: 4400,
    duplicateTokens: 0,
    cumulativeContextTokens: 4400,
    latencyMs: 240,
    text: 'Stage 0 loaded',
  });
  nowMs += 200;
  prog.event({
    kind: 'context-load',
    source: 'skill:music-generator',
    label: 'Skill rules (music-generator)',
    tokensAdded: 620,
    duplicateTokens: 0,
    cumulativeContextTokens: 5020,
    latencyMs: 80,
    text: 'Skill loaded',
  });
  nowMs += 1500;
  prog.event({
    kind: 'llm-usage',
    turn: 1,
    inputTokens: 9000,
    cachedInputTokens: 6300,
    outputTokens: 700,
    reasoningTokens: 150,
    text: 'Turn 1 usage',
  });
  nowMs += 500;
  prog.close({ ok: true });

  const graph = buildJobContextGraph('job-ctx-1', { jobsRoot: jobsDir, now: nowMs });
  assert.equal(graph.ok, true);
  assert.equal(graph.repo, 'present-plugin-project-manager');
  assert.equal(graph.maxTokens, 25000);
  assert.equal(graph.totals.presentContextTokens, 5020);
  assert.equal(graph.totals.cacheHitPercent, 70);
  assert.deepEqual(graph.deadContextSlices, ['skill:music-generator']);
  assert.equal(graph.slices.length, 2);
  assert.equal(graph.slices[1].isDead, true);

  await recordRunReceipt({
    harness: 'codex',
    model: 'gpt-5.3-codex',
    jobId: 'job-ctx-1',
    pmRunId: 'pmr-ctx-01',
    repo: 'present-plugin-project-manager',
    project: 'PROJECT_MANAGER',
    taskId: 'PM-MH-01',
    task: 'Implement unified CTO run spine',
    success: true,
    durationMs: 2500,
    billingMode: 'included',
    inputTokens: 9000,
    cachedInputTokens: 6300,
    outputTokens: 700,
    reasoningTokens: 150,
    totalTokens: 9700,
    peakContextTokens: 9000,
    presentContextTokens: 5020,
    duplicateContextTokens: 0,
    contextSlices: graph.slices,
    deadContextSlices: graph.deadContextSlices,
    stageDurationsMs: graph.stageDurationsMs,
  });

  const saved = await readReceipts();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].pmRunId, 'pmr-ctx-01');
  assert.equal(saved[0].totalTokens, 9700);
  assert.deepEqual(saved[0].deadContextSlices, ['skill:music-generator']);

  const suite = await buildAnalyticsSuite({
    jobsRoot: jobsDir,
    codexLimits: {
      observedAt: '2026-12-29T08:00:00.000Z',
      primary: { used_percent: 18, window_minutes: 300, resets_at: Math.floor(nowMs / 1000) + 3600 },
      secondary: { used_percent: 42, window_minutes: 10080, resets_at: Math.floor(nowMs / 1000) + 86400 },
    },
    now: nowMs,
  });
  assert.equal(suite.ok, true);
  assert.equal(suite.summary.verifiedRuns, 1);
  assert.equal(suite.summary.avgTokensPerVerifiedRun, 9700);
  assert.equal(suite.summary.cacheHitPercent, 70);
  assert.equal(suite.burnVelocity.codexWindows.weeklyUsedPercent, 42);
  assert.equal(suite.contextEfficiency.topDeadSlices[0].slice, 'skill:music-generator');
  assert.equal(suite.leaderboard[0].firstPassRatePercent, 100);

  const pmCalls = [];
  let observedFilePayload = null;
  const syncRes = await syncLearningsToProjectManager(saved, {
    bin: 'present',
    runner: async (bin, argv) => {
      const fileIdx = argv.indexOf('--receipts-json');
      if (fileIdx >= 0 && argv[fileIdx + 1]) {
        observedFilePayload = JSON.parse(fs.readFileSync(argv[fileIdx + 1], 'utf8'));
      }
      pmCalls.push({ bin, argv });
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, added: 1, totalIngested: 1 }), stderr: '' };
    },
  });
  assert.equal(syncRes.ok, true);
  assert.equal(pmCalls[0].argv[0], 'project-manager');
  assert.equal(pmCalls[0].argv[1], 'learnings');
  assert.equal(observedFilePayload?.length, 1);
  assert.equal(observedFilePayload?.[0]?.repo, 'present-plugin-project-manager');

  const termRes = await notifyProjectManagerTerminal({
    jobId: 'job-ctx-1',
    pmRunId: 'pmr-ctx-01',
    status: 'completed',
    summary: 'All gates green',
    bin: 'present',
    runner: async (bin, argv) => {
      pmCalls.push({ bin, argv });
      return { exitCode: 0, stdout: JSON.stringify({ ok: true }), stderr: '' };
    },
  });
  assert.equal(termRes.ok, true);
  assert.ok(pmCalls[1].argv.includes('notify-terminal'));
});
