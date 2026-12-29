---
type: ui-chunk:chunk
plugin: meta-harness
id: context-analytics
title: Context loading graph & analytics suite
description: Inspect per-run context-loading token staircases, duplicate/dead context slices, allowance burn velocity, stage latency funnels, and sync learnings to Project Manager.
timestamp: "2026-12-29T08:45:00Z"
intents: [inspect context loading graph, review token burn analytics, find dead context slices, sync metaharness learnings to project manager]
surfaces: [page, right]
operations: [analytics]
data: ["analytics:/summary"]
---

<section>
  <h2>Context loading graph &amp; analytics suite</h2>
  <p>Use <code>present meta-harness analytics --job &lt;jobId&gt; --json</code> to inspect every context slice loaded during a run, cumulative token growth, prompt-cache hit ratio, and duplicate waste.</p>
  <p>Use <code>present meta-harness analytics --sync-pm --json</code> to aggregate multi-run token efficiency, stage latencies, and model leaderboards and push empirical learnings into Project Manager.</p>
</section>
