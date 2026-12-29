/**
 * Metaharness Live Context Loading Graph, Full Analytics Suite,
 * and Closed-Loop Project Manager CTO Feedback Engine (`MH-CTX-02`, `MH-CTX-03`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configDir } from './paths.mjs';
import { readReceipts, activeQuotaWalls, activeAgyBucketWalls } from './learner.mjs';
import { readCodexRateLimits, codexWindowsByLength } from './telemetry.mjs';
import { classifyContextCommand, extractContextMetricsFromOutput, extractObservedSkillUsage } from './context-telemetry.mjs';
import { runProcess } from './worker.mjs';

const UNIVERSAL_META_SKILLS = new Set([
  'total-recall', 'present', 'ssss', 'project-management', 'project-manager', 'code-quality', 'git', 'meta-harness',
]);

function percentile(values = [], p = 0.5) {
  const nums = values.filter(n => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (!nums.length) return 0;
  const idx = Math.min(nums.length - 1, Math.max(0, Math.ceil(nums.length * p) - 1));
  return Math.round(nums[idx]);
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function resolveJobEventsFile(jobIdOrFile, jobsRoot = path.join(configDir(), 'jobs')) {
  if (!jobIdOrFile) return null;
  const str = String(jobIdOrFile).trim();
  if (str.endsWith('.events.jsonl') && fs.existsSync(str)) return str;
  const direct = path.join(jobsRoot, `${str}.events.jsonl`);
  if (fs.existsSync(direct)) return direct;
  if (!fs.existsSync(jobsRoot)) return null;
  const match = fs.readdirSync(jobsRoot)
    .filter(name => name.endsWith('.events.jsonl') && name.startsWith(str))
    .sort()
    .at(-1);
  return match ? path.join(jobsRoot, match) : null;
}

/**
 * Folds a job's `<jobId>.events.jsonl` stream (plus `.status.json` and `.session.json`)
 * into a deterministic Context Loading & Token Burn Graph payload for CLI and Home UI SVG plotting.
 */
export function buildJobContextGraph(jobIdOrFile, {
  jobsRoot = path.join(configDir(), 'jobs'),
  maxTokens = null,
  budgetTarget = 7000,
  now = Date.now(),
} = {}) {
  const eventsFile = resolveJobEventsFile(jobIdOrFile, jobsRoot);
  if (!eventsFile || !fs.existsSync(eventsFile)) {
    return {
      ok: false,
      error: `No event stream found for job ${JSON.stringify(jobIdOrFile)}`,
      jobId: typeof jobIdOrFile === 'string' ? path.basename(jobIdOrFile, '.events.jsonl') : null,
    };
  }

  const jobId = path.basename(eventsFile, '.events.jsonl');
  const statusObj = readJsonSafe(eventsFile.replace(/\.events\.jsonl$/, '.status.json'), {});
  const sessionObj = readJsonSafe(eventsFile.replace(/\.events\.jsonl$/, '.session.json'), {});
  const resolvedMaxTokens = maxTokens ?? sessionObj?.request?.maxTokens ?? null;
  const repo = sessionObj?.workspace ? path.basename(String(sessionObj.workspace)) : null;

  const lines = fs.readFileSync(eventsFile, 'utf8').split(/\r?\n/).filter(Boolean);
  const rawEvents = [];
  for (const line of lines) {
    try { rawEvents.push(JSON.parse(line)); } catch { /* skip partial trailing line */ }
  }

  const startedAtIso = statusObj?.started_at || rawEvents[0]?.t || new Date(now).toISOString();
  const startedMs = Date.parse(startedAtIso) || now;

  let cumulativeContextTokens = 0;
  let duplicateContextTokens = 0;
  let sumInputTokens = 0;
  let sumCachedInputTokens = 0;
  let sumOutputTokens = 0;
  let sumReasoningTokens = 0;
  let peakPromptTokens = 0;
  let turnCount = 0;
  let latestEventMs = startedMs;

  const seenFallbackHashes = new Set();
  const loadedSkills = new Set();
  const usedSkills = new Set();
  let hadFullDocRead = false;
  const slices = [];
  const series = [{
    t: startedAtIso,
    offsetMs: 0,
    cumulativeContextTokens: 0,
    promptTokens: 0,
    cachedTokens: 0,
    uncachedTokens: 0,
    outputTokens: 0,
    kind: 'start',
    label: 'Run started',
  }];

  const marks = { preflightMs: null, codingMs: null, gateMs: null, deployMs: null };

  for (const ev of rawEvents) {
    const evMs = Date.parse(ev.t || '') || latestEventMs;
    if (evMs > latestEventMs) latestEventMs = evMs;
    const offsetMs = Math.max(0, evMs - startedMs);

    if (ev.kind === 'context-load') {
      const added = Math.max(0, Number(ev.tokensAdded || 0));
      const dup = Math.max(0, Number(ev.duplicateTokens || 0));
      const cached = Math.max(0, Number(ev.cachedTokens || 0));
      cumulativeContextTokens = Number.isFinite(ev.cumulativeContextTokens) && ev.cumulativeContextTokens >= cumulativeContextTokens
        ? Number(ev.cumulativeContextTokens)
        : (cumulativeContextTokens + added);
      duplicateContextTokens += dup;
      const src = String(ev.source || 'context');
      if (src.startsWith('skill:')) loadedSkills.add(src.slice('skill:'.length));
      if (src === 'pm:full-doc-read') hadFullDocRead = true;
      if (marks.preflightMs === null && src.startsWith('preflight:')) marks.preflightMs = evMs;

      const slice = {
        index: slices.length + 1,
        t: ev.t || new Date(evMs).toISOString(),
        offsetMs,
        latencyMs: Math.max(0, Number(ev.latencyMs || 0)),
        source: src,
        category: ev.category || src.split(':')[0] || 'context',
        label: ev.label || ev.text || src,
        tokensAdded: added,
        cachedTokens: cached,
        duplicateTokens: dup,
        cumulativeContextTokens,
        hash: ev.hash || null,
        isDuplicate: dup > 0,
      };
      slices.push(slice);
      series.push({
        t: slice.t,
        offsetMs,
        cumulativeContextTokens,
        promptTokens: Math.max(peakPromptTokens, cumulativeContextTokens),
        cachedTokens: sumCachedInputTokens,
        uncachedTokens: Math.max(0, sumInputTokens - sumCachedInputTokens),
        outputTokens: sumOutputTokens,
        kind: 'context-load',
        label: slice.label,
      });
      continue;
    }

    if (ev.kind === 'llm-usage' || ev.kind === 'usage') {
      let inTok = Number(ev.inputTokens ?? 0);
      let cachedTok = Number(ev.cachedInputTokens ?? 0);
      let outTok = Number(ev.outputTokens ?? 0);
      const reasonTok = Number(ev.reasoningTokens ?? 0);
      if (!inTok && !outTok && typeof ev.text === 'string') {
        const m = ev.text.match(/\((\d+)\s+in,\s*(\d+)\s+out\s+tokens\)/i);
        if (m) { inTok = Number(m[1]); outTok = Number(m[2]); }
      }
      if (inTok > 0 || outTok > 0) {
        turnCount += 1;
        sumInputTokens += inTok;
        sumCachedInputTokens += Math.min(inTok, cachedTok);
        sumOutputTokens += outTok;
        sumReasoningTokens += reasonTok;
        if (inTok > peakPromptTokens) peakPromptTokens = inTok;
        series.push({
          t: ev.t || new Date(evMs).toISOString(),
          offsetMs,
          cumulativeContextTokens,
          promptTokens: inTok,
          cachedTokens: Math.min(inTok, cachedTok),
          uncachedTokens: Math.max(0, inTok - Math.min(inTok, cachedTok)),
          outputTokens: outTok,
          kind: 'llm-usage',
          label: `Turn ${ev.turn || turnCount}`,
        });
      }
      continue;
    }

    if (ev.kind === 'step-start' || ev.kind === 'step-end') {
      const txt = String(ev.text || '');
      for (const verb of extractObservedSkillUsage(txt)) usedSkills.add(verb);
      const cmdMatch = txt.replace(/^(?:Running|Ran):\s*/i, '').replace(/\s*\(exit\s+[^)]+\)\s*$/, '');
      const classified = classifyContextCommand(cmdMatch);
      if (classified?.stageMark === 'gate' && marks.gateMs === null) marks.gateMs = evMs;
      if (classified?.stageMark === 'deploy' && marks.deployMs === null) marks.deployMs = evMs;
      if (!classified && ev.kind === 'step-start' && marks.codingMs === null) marks.codingMs = evMs;
      // Legacy log fallback: synthesize context-load slice for older logs captured before contextTracker
      if (classified && !classified.markerOnly && ev.kind === 'step-end' && !rawEvents.some(r => r.kind === 'context-load')) {
        const est = extractContextMetricsFromOutput('', classified.category === 'preflight' ? 28000 : 4800);
        const key = `${classified.source}:${cmdMatch}`;
        const isDup = seenFallbackHashes.has(key);
        seenFallbackHashes.add(key);
        const dup = isDup ? est.tokensAdded : 0;
        cumulativeContextTokens += est.tokensAdded;
        duplicateContextTokens += dup;
        if (classified.skillId) loadedSkills.add(classified.skillId);
        slices.push({
          index: slices.length + 1,
          t: ev.t || new Date(evMs).toISOString(),
          offsetMs,
          latencyMs: 0,
          source: classified.source,
          category: classified.category,
          label: `${classified.label} (inferred)`,
          tokensAdded: est.tokensAdded,
          cachedTokens: 0,
          duplicateTokens: dup,
          cumulativeContextTokens,
          hash: null,
          isDuplicate: isDup,
        });
        series.push({
          t: ev.t || new Date(evMs).toISOString(),
          offsetMs,
          cumulativeContextTokens,
          promptTokens: Math.max(peakPromptTokens, cumulativeContextTokens),
          cachedTokens: sumCachedInputTokens,
          uncachedTokens: Math.max(0, sumInputTokens - sumCachedInputTokens),
          outputTokens: sumOutputTokens,
          kind: 'context-load',
          label: classified.label,
        });
      }
    } else if (ev.kind === 'edit' && marks.codingMs === null) {
      marks.codingMs = evMs;
    }
  }

  const deadContextSlices = [];
  for (const sk of loadedSkills) {
    if (!UNIVERSAL_META_SKILLS.has(sk) && !usedSkills.has(sk)) deadContextSlices.push(`skill:${sk}`);
  }
  if (hadFullDocRead) deadContextSlices.push('pm:full-doc-read');
  const deadSet = new Set(deadContextSlices);
  for (const s of slices) s.isDead = deadSet.has(s.source);

  const state = statusObj?.state || 'running';
  const endMs = ['finished', 'failed', 'cancelled'].includes(state)
    ? latestEventMs
    : Math.max(latestEventMs, typeof now === 'number' ? now : Date.parse(now));
  const elapsedMs = Math.max(0, endMs - startedMs);

  const preflightEnd = marks.codingMs ?? marks.gateMs ?? endMs;
  const codingStart = marks.codingMs ?? marks.preflightMs ?? startedMs;
  const codingEnd = marks.gateMs ?? marks.deployMs ?? endMs;
  const stageDurationsMs = {
    preflight: marks.preflightMs !== null ? Math.max(0, preflightEnd - startedMs) : 0,
    coding: Math.max(0, codingEnd - codingStart),
    gate: marks.gateMs !== null ? Math.max(0, (marks.deployMs ?? endMs) - marks.gateMs) : 0,
    deploy: marks.deployMs !== null ? Math.max(0, endMs - marks.deployMs) : 0,
    total: elapsedMs,
  };

  const cacheHitPercent = sumInputTokens > 0
    ? Math.round((sumCachedInputTokens * 100) / sumInputTokens)
    : 0;
  const duplicateWastePercent = cumulativeContextTokens > 0
    ? Math.round((duplicateContextTokens * 100) / cumulativeContextTokens)
    : 0;

  return {
    ok: true,
    jobId,
    eventsFile,
    state,
    harness: statusObj?.harness || sessionObj?.request?.agent || null,
    model: sessionObj?.request?.model || null,
    repo,
    startedAt: startedAtIso,
    elapsedMs,
    maxTokens: resolvedMaxTokens,
    budgetTarget,
    totals: {
      presentContextTokens: cumulativeContextTokens,
      duplicateContextTokens,
      inputTokens: sumInputTokens,
      cachedInputTokens: sumCachedInputTokens,
      uncachedInputTokens: Math.max(0, sumInputTokens - sumCachedInputTokens),
      outputTokens: sumOutputTokens,
      reasoningTokens: sumReasoningTokens,
      totalTokens: (sumInputTokens + sumOutputTokens) || cumulativeContextTokens,
      peakPromptTokens: Math.max(peakPromptTokens, cumulativeContextTokens),
      cacheHitPercent,
      duplicateWastePercent,
      sliceCount: slices.length,
      turnCount,
    },
    deadContextSlices,
    stageDurationsMs,
    slices,
    series,
  };
}
/**
 * Aggregates SSSS run receipts, recent `.events.jsonl` context graphs, and live rate-limit telemetry
 * into the full Metaharness Analytics Suite (`MH-CTX-03`).
 */
export async function buildAnalyticsSuite({
  receipts = null,
  jobsRoot = path.join(configDir(), 'jobs'),
  repoFilter = null,
  windowDays = 14,
  codexLimits = undefined,
  now = Date.now(),
} = {}) {
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  const cutoffMs = nowMs - Math.max(1, Number(windowDays) || 14) * 24 * 60 * 60 * 1000;
  const dayCutoffMs = nowMs - 24 * 60 * 60 * 1000;
  const weekCutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;

  const allReceipts = Array.isArray(receipts) ? receipts : await readReceipts();
  const repoNeedle = repoFilter ? String(repoFilter).trim().toLowerCase() : null;

  const filtered = allReceipts.filter(r => {
    const ts = Date.parse(r.timestamp || '');
    if (Number.isFinite(ts) && ts < cutoffMs) return false;
    if (repoNeedle && String(r.repo || '').toLowerCase() !== repoNeedle) return false;
    return true;
  });

  // Fold up to 20 most-recent .events.jsonl files so runs recorded before enriched receipts still supply graphs
  let recentGraphs = [];
  if (jobsRoot && fs.existsSync(jobsRoot)) {
    try {
      const files = fs.readdirSync(jobsRoot)
        .filter(n => n.endsWith('.events.jsonl'))
        .map(n => {
          const full = path.join(jobsRoot, n);
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, 16);

      for (const f of files) {
        const g = buildJobContextGraph(f.full, { jobsRoot, now: nowMs });
        if (!g.ok) continue;
        if (repoNeedle && String(g.repo || '').toLowerCase() !== repoNeedle) continue;
        recentGraphs.push({
          jobId: g.jobId,
          state: g.state,
          harness: g.harness,
          model: g.model,
          repo: g.repo,
          startedAt: g.startedAt,
          elapsedMs: g.elapsedMs,
          totals: g.totals,
          deadContextSlices: g.deadContextSlices,
          stageDurationsMs: g.stageDurationsMs,
          sliceCount: g.slices.length,
        });
      }
    } catch { /* optional jobs dir scan */ }
  }

  let totalTokens = 0;
  let totalInputTokens = 0;
  let totalCachedTokens = 0;
  let totalPresentContext = 0;
  let totalDuplicateContext = 0;
  let tokensLast24h = 0;
  let tokensLast7d = 0;
  let deadSliceRuns = 0;

  const verifiedTokensList = [];
  const contextTokensList = [];
  const stage0TokensList = [];
  const bySourceMap = new Map();
  const deadSlicesMap = new Map();
  const repoStatsMap = new Map();
  const modelMap = new Map();
  const stageBuckets = { preflight: [], coding: [], gate: [], deploy: [], total: [] };

  for (const r of filtered) {
    const ts = Date.parse(r.timestamp || '') || nowMs;
    const inTok = Number(r.inputTokens || 0);
    const cachedTok = Number(r.cachedInputTokens || 0);
    const outTok = Number(r.outputTokens || 0);
    const presTok = Number(r.presentContextTokens || 0);
    const dupTok = Number(r.duplicateContextTokens || 0);
    const runTok = Number(r.totalTokens || (inTok + outTok) || presTok || 0);

    totalTokens += runTok;
    totalInputTokens += inTok;
    totalCachedTokens += Math.min(inTok, cachedTok);
    totalPresentContext += presTok;
    totalDuplicateContext += dupTok;

    if (ts >= dayCutoffMs) tokensLast24h += runTok;
    if (ts >= weekCutoffMs) tokensLast7d += runTok;
    if (r.success && runTok > 0) verifiedTokensList.push(runTok);
    if (presTok > 0) contextTokensList.push(presTok);

    if (Array.isArray(r.contextSlices)) {
      for (const s of r.contextSlices) {
        const src = s.source || 'context';
        if (src.startsWith('preflight:') && s.tokensAdded > 0) stage0TokensList.push(s.tokensAdded);
        const cur = bySourceMap.get(src) || { source: src, loads: 0, tokens: [], duplicateTokens: 0 };
        cur.loads += 1;
        cur.tokens.push(Number(s.tokensAdded || 0));
        cur.duplicateTokens += Number(s.duplicateTokens || 0);
        bySourceMap.set(src, cur);
      }
    }

    if (Array.isArray(r.deadContextSlices) && r.deadContextSlices.length) {
      deadSliceRuns += 1;
      for (const ds of r.deadContextSlices) {
        deadSlicesMap.set(ds, (deadSlicesMap.get(ds) || 0) + 1);
      }
    }

    if (r.repo) {
      const rk = String(r.repo);
      const rs = repoStatsMap.get(rk) || { repo: rk, runs: 0, contextTokens: [], duplicateTokens: [], deadSlices: new Set() };
      rs.runs += 1;
      if (presTok > 0) rs.contextTokens.push(presTok);
      if (dupTok > 0) rs.duplicateTokens.push(dupTok);
      for (const ds of r.deadContextSlices || []) rs.deadSlices.add(ds);
      repoStatsMap.set(rk, rs);
    }

    const sd = r.stageDurationsMs;
    if (sd && typeof sd === 'object') {
      if (Number.isFinite(sd.preflight)) stageBuckets.preflight.push(sd.preflight);
      if (Number.isFinite(sd.coding)) stageBuckets.coding.push(sd.coding);
      if (Number.isFinite(sd.gate)) stageBuckets.gate.push(sd.gate);
      if (Number.isFinite(sd.deploy)) stageBuckets.deploy.push(sd.deploy);
    }
    if (Number.isFinite(r.durationMs) && r.durationMs > 0) stageBuckets.total.push(r.durationMs);

    const mk = `${r.harness}::${r.model || 'default'}`;
    const ms = modelMap.get(mk) || {
      harness: r.harness,
      model: r.model || 'default',
      runs: 0,
      passed: 0,
      quotaFailures: 0,
      durations: [],
      tokens: [],
    };
    ms.runs += 1;
    if (r.success) ms.passed += 1;
    if (r.failureKind === 'quota') ms.quotaFailures += 1;
    if (r.durationMs > 0) ms.durations.push(r.durationMs);
    if (runTok > 0) ms.tokens.push(runTok);
    modelMap.set(mk, ms);
  }

  // Fold event-stream graphs if receipt-level contextSlices were absent on historical runs
  if (bySourceMap.size === 0 && recentGraphs.length > 0) {
    for (const g of recentGraphs) {
      if (g.totals.presentContextTokens > 0) {
        totalPresentContext += g.totals.presentContextTokens;
        totalDuplicateContext += g.totals.duplicateContextTokens;
        contextTokensList.push(g.totals.presentContextTokens);
      }
      if (g.deadContextSlices.length) {
        deadSliceRuns += 1;
        for (const ds of g.deadContextSlices) deadSlicesMap.set(ds, (deadSlicesMap.get(ds) || 0) + 1);
      }
    }
  }

  const totalRuns = filtered.length;
  const verifiedRuns = filtered.filter(r => r.success === true).length;
  const passRatePercent = totalRuns > 0 ? Math.round((verifiedRuns * 100) / totalRuns) : 0;
  const avgTokensPerVerifiedRun = verifiedTokensList.length > 0
    ? Math.round(verifiedTokensList.reduce((a, b) => a + b, 0) / verifiedTokensList.length)
    : 0;
  const cacheHitPercent = totalInputTokens > 0 ? Math.round((totalCachedTokens * 100) / totalInputTokens) : 0;
  const duplicateWastePercent = totalPresentContext > 0 ? Math.round((totalDuplicateContext * 100) / totalPresentContext) : 0;

  const rawLimits = codexLimits === undefined ? readCodexRateLimits({ now: nowMs }) : codexLimits;
  const codexWin = rawLimits ? codexWindowsByLength(rawLimits) : { fiveHour: null, weekly: null };
  const quotaWalls = activeQuotaWalls(allReceipts, nowMs);
  const agyWalls = activeAgyBucketWalls(allReceipts, nowMs);

  const bySource = [...bySourceMap.values()]
    .map(row => ({
      source: row.source,
      loads: row.loads,
      avgTokens: Math.round(row.tokens.reduce((a, b) => a + b, 0) / Math.max(1, row.tokens.length)),
      p95Tokens: percentile(row.tokens, 0.95),
      duplicateTokens: row.duplicateTokens,
    }))
    .sort((a, b) => b.avgTokens * b.loads - a.avgTokens * a.loads);

  const topDeadSlices = [...deadSlicesMap.entries()]
    .map(([slice, count]) => ({ slice, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const repoBloat = [...repoStatsMap.values()]
    .map(r => ({
      repo: r.repo,
      runs: r.runs,
      avgContextTokens: r.contextTokens.length ? Math.round(r.contextTokens.reduce((a, b) => a + b, 0) / r.contextTokens.length) : 0,
      avgDuplicateTokens: r.duplicateTokens.length ? Math.round(r.duplicateTokens.reduce((a, b) => a + b, 0) / r.duplicateTokens.length) : 0,
      deadSlices: [...r.deadSlices],
    }))
    .sort((a, b) => b.avgContextTokens - a.avgContextTokens)
    .slice(0, 10);

  const leaderboard = [...modelMap.values()]
    .map(m => ({
      harness: m.harness,
      model: m.model,
      runs: m.runs,
      passed: m.passed,
      firstPassRatePercent: m.runs > 0 ? Math.round((m.passed * 100) / m.runs) : 0,
      avgDurationMs: m.durations.length ? percentile(m.durations, 0.5) : 0,
      avgTokens: m.tokens.length ? percentile(m.tokens, 0.5) : 0,
      quotaFailures: m.quotaFailures,
    }))
    .sort((a, b) => b.firstPassRatePercent - a.firstPassRatePercent || b.passed - a.passed)
    .slice(0, 15);

  return {
    ok: true,
    generatedAt: new Date(nowMs).toISOString(),
    windowDays: Math.max(1, Number(windowDays) || 14),
    repoFilter: repoNeedle,
    summary: {
      totalRuns,
      verifiedRuns,
      passRatePercent,
      totalTokens,
      avgTokensPerVerifiedRun,
      medianStage0Tokens: percentile(stage0TokensList, 0.5),
      p95ContextTokens: percentile(contextTokensList, 0.95),
      cacheHitPercent,
      duplicateWastePercent,
      deadSliceRunPercent: (totalRuns || recentGraphs.length) > 0
        ? Math.round((deadSliceRuns * 100) / Math.max(1, totalRuns || recentGraphs.length))
        : 0,
    },
    contextEfficiency: {
      bySource,
      topDeadSlices,
      repoBloat,
    },
    burnVelocity: {
      tokensLast24h,
      tokensLast7d,
      projectedWeeklyTokens: tokensLast24h > 0 ? tokensLast24h * 7 : tokensLast7d,
      costPerVerifiedRunTokens: avgTokensPerVerifiedRun,
      codexWindows: {
        fiveHourUsedPercent: codexWin.fiveHour?.used_percent ?? null,
        weeklyUsedPercent: codexWin.weekly?.used_percent ?? null,
        observedAt: rawLimits?.observedAt ?? null,
      },
      agyBucketWalls: agyWalls,
      quotaWalls,
    },
    stageLatencies: {
      preflightMs: { p50: percentile(stageBuckets.preflight, 0.5), p95: percentile(stageBuckets.preflight, 0.95) },
      codingMs: { p50: percentile(stageBuckets.coding, 0.5), p95: percentile(stageBuckets.coding, 0.95) },
      gateMs: { p50: percentile(stageBuckets.gate, 0.5), p95: percentile(stageBuckets.gate, 0.95) },
      deployMs: { p50: percentile(stageBuckets.deploy, 0.5), p95: percentile(stageBuckets.deploy, 0.95) },
      totalMs: { p50: percentile(stageBuckets.total, 0.5), p95: percentile(stageBuckets.total, 0.95) },
    },
    leaderboard,
    recentGraphs,
  };
}

export async function syncLearningsToProjectManager(receipts = null, {
  cwd = process.cwd(),
  runner = runProcess,
  bin = process.env.PRESENT_BIN || process.env.TOTAL_RECALL_BIN || 'present',
} = {}) {
  const rows = Array.isArray(receipts) ? receipts : await readReceipts();
  const compact = rows.slice(-100).map(r => ({
    id: r.id,
    repo: r.repo || null,
    task: r.task || '',
    harness: r.harness,
    model: r.model,
    success: r.success === true,
    durationMs: r.durationMs || 0,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    totalTokens: r.totalTokens,
    presentContextTokens: r.presentContextTokens,
    duplicateContextTokens: r.duplicateContextTokens,
    deadContextSlices: r.deadContextSlices,
    gate: r.gate,
    error: r.error,
  }));
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-learnings-'));
  const tempFile = path.join(tempDir, 'receipts.json');
  fs.writeFileSync(tempFile, JSON.stringify(compact), { mode: 0o600 });
  let res;
  try {
    res = await runner(bin, [
      'project-manager',
      'learnings',
      'ingest',
      '--receipts-json',
      tempFile,
      '--json',
    ], { cwd, env: process.env, timeoutMs: 20000, maxBytes: 512 * 1024 });
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  let parsed = null;
  for (const line of String(res.stdout || '').trim().split(/\r?\n/).reverse()) {
    try { parsed = JSON.parse(line); break; } catch { /* ignore */ }
  }
  return {
    ok: res.exitCode === 0 && parsed?.ok !== false,
    exitCode: res.exitCode,
    syncedReceipts: compact.length,
    projectManager: parsed,
    ...(res.exitCode !== 0 ? { error: String(res.stderr || res.stdout || 'Failed to sync learnings to Project Manager').trim().slice(0, 300) } : {}),
  };
}

function pmCallbackRetryDir(baseDir = configDir()) {
  return path.join(baseDir, 'pm-callback-retries');
}

function writePmCallbackRetryMarker(payload, baseDir = configDir()) {
  try {
    const dir = pmCallbackRetryDir(baseDir);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const key = String(payload.jobId || payload.pmRunId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
    fs.writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({
      ...payload,
      failedAt: new Date().toISOString(),
    }, null, 2) + '\n', { mode: 0o600 });
  } catch { /* best-effort durable retry marker */ }
}

function clearPmCallbackRetryMarker(jobId, pmRunId, baseDir = configDir()) {
  try {
    const key = String(jobId || pmRunId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
    fs.rmSync(path.join(pmCallbackRetryDir(baseDir), `${key}.json`), { force: true });
  } catch { /* ignore */ }
}

export async function notifyProjectManagerTerminal({
  jobId,
  pmRunId = null,
  status = 'completed',
  summary = '',
  needsHuman = false,
  cwd = process.cwd(),
  runner = runProcess,
  bin = process.env.PRESENT_BIN || process.env.TOTAL_RECALL_BIN || 'present',
  baseDir,
} = {}) {
  if (!jobId && !pmRunId) return { ok: false, error: 'jobId or pmRunId required' };
  const args = [
    'project-manager',
    'runs',
    'notify-terminal',
    ...(pmRunId ? ['--id', String(pmRunId)] : []),
    ...(jobId ? ['--job', String(jobId)] : []),
    '--status',
    String(status),
    ...(summary ? ['--summary', String(summary).slice(0, 400)] : []),
    ...(needsHuman ? ['--needs-human'] : []),
    '--json',
  ];
  try {
    const res = await runner(bin, args, { cwd, env: process.env, timeoutMs: 15000, maxBytes: 256 * 1024 });
    let parsed = null;
    for (const line of String(res.stdout || '').trim().split(/\r?\n/).reverse()) {
      try { parsed = JSON.parse(line); break; } catch { /* ignore */ }
    }
    const ok = res.exitCode === 0 && parsed?.ok !== false;
    if (ok) {
      clearPmCallbackRetryMarker(jobId, pmRunId, baseDir);
    } else {
      writePmCallbackRetryMarker({ jobId, pmRunId, status, summary: String(summary).slice(0, 400), needsHuman, cwd, exitCode: res.exitCode }, baseDir);
    }
    return {
      ok,
      exitCode: res.exitCode,
      retryQueued: !ok,
      projectManager: parsed,
    };
  } catch (error) {
    writePmCallbackRetryMarker({ jobId, pmRunId, status, summary: String(summary).slice(0, 400), needsHuman, cwd, error: error.message }, baseDir);
    return { ok: false, retryQueued: true, error: error.message };
  }
}

export async function flushPendingPmTerminalCallbacks({ runner = runProcess, bin, baseDir } = {}) {
  const dir = pmCallbackRetryDir(baseDir);
  if (!fs.existsSync(dir)) return { ok: true, attempted: 0, delivered: 0, remaining: 0 };
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  let delivered = 0;
  for (const file of files) {
    try {
      const payload = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const res = await notifyProjectManagerTerminal({ ...payload, runner, bin, baseDir });
      if (res.ok) delivered += 1;
    } catch { /* retain marker for next pass */ }
  }
  const remaining = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).length : 0;
  return { ok: remaining === 0, attempted: files.length, delivered, remaining };
}
