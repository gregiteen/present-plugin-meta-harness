/**
 * Dual-layer context-loading and per-turn token telemetry for managed agent runs.
 * Uses only Node built-ins so src/executor.mjs can bundle it cleanly to remote Mesh workers.
 */
import { createHash } from 'node:crypto';

const UNIVERSAL_META_SKILLS = new Set([
  'total-recall',
  'present',
  'ssss',
  'project-management',
  'project-manager',
  'code-quality',
  'git',
  'meta-harness',
]);

function shortSha(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 16);
}

function safeInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/**
 * Classifies a shell command or tool call into a Present context-loading stage,
 * or returns null for ordinary non-context commands.
 */
export function classifyContextCommand(commandText = '') {
  const text = String(commandText ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const isPresentCli = /\b(?:present|prsnt|total-recall)\b/.test(text);
  if (isPresentCli) {
    if (/\btr-preflight\b/.test(text)) {
      const partMatch = text.match(/--part\s+(\d+)/);
      const prog = /--progressive\b/.test(text);
      return {
        source: prog ? 'preflight:stage0' : (partMatch ? `preflight:part${partMatch[1]}` : 'preflight:full'),
        category: 'preflight',
        label: prog ? 'Preflight Stage 0 (rules + attention)' : (partMatch ? `Preflight capsule part ${partMatch[1]}` : 'Preflight full capsule'),
        stageMark: 'preflight',
      };
    }
    const skillMatch = text.match(/\bcontext\b[^\n]*--skill\s+([a-z0-9_-]+)/i);
    if (skillMatch) {
      const skillId = skillMatch[1].toLowerCase();
      return {
        source: `skill:${skillId}`,
        category: 'skill',
        skillId,
        label: `Skill rules (${skillId})`,
        stageMark: 'preflight',
      };
    }
    const stageMatch = text.match(/\bcontext\b[^\n]*--stage\s+([012])\b/);
    if (stageMatch) {
      const st = stageMatch[1];
      return {
        source: `preflight:stage${st}`,
        category: 'preflight',
        label: st === '0' ? 'Progressive Stage 0 (required rules)' : st === '1' ? 'Progressive Stage 1 (vault/CLI delta)' : 'Progressive Stage 2 (OpenWiki delta)',
        stageMark: 'preflight',
      };
    }
    if (/\bproject-manager\s+(?:context|show)\b/.test(text)) {
      const taskMatch = text.match(/--task\s+([^\s"']+)/);
      return {
        source: 'pm:context-slice',
        category: 'pm-slice',
        label: taskMatch ? `PM task slice (${taskMatch[1]})` : 'PM 5-doc task slice',
        stageMark: 'preflight',
      };
    }
    if (/\bproject-manager\s+doc\b[^\n]*--read\b/.test(text)) {
      const kindMatch = text.match(/--kind\s+([A-Z_-]+)/i);
      return {
        source: `pm:doc-${(kindMatch?.[1] || 'section').toLowerCase()}`,
        category: 'pm-slice',
        label: `PM doc section (${(kindMatch?.[1] || 'DOC').toUpperCase()})`,
      };
    }
    if (/\bopenwiki\s+(?:context|search|read)\b/.test(text)) {
      return {
        source: 'openwiki',
        category: 'openwiki',
        label: 'OpenWiki architecture & source evidence',
      };
    }
    if (/\brecall\b/.test(text)) {
      return {
        source: 'vault:recall',
        category: 'recall',
        label: 'SSSS vault memory recall',
      };
    }
    if (/\bcode-quality\s+(?:run|test|plugin-check)\b/.test(text)) {
      return {
        source: 'stage:gate',
        category: 'gate-marker',
        label: 'Code Quality gate execution',
        stageMark: 'gate',
        markerOnly: true,
      };
    }
    if (/\b(?:plugin-manager\s+(?:publish|share)|deploy\s+(?:up|release))\b/.test(text)) {
      return {
        source: 'stage:deploy',
        category: 'deploy-marker',
        label: 'Plugin Store / production deployment',
        stageMark: 'deploy',
        markerOnly: true,
      };
    }
  }

  if (/\bSKILL\.md\b/.test(text) && /\b(?:read|cat|head|sed)\b/i.test(text)) {
    return {
      source: 'skill:markdown',
      category: 'skill',
      label: 'Read SKILL.md surface',
      stageMark: 'preflight',
    };
  }
  if (/docs\/projects\/[^\s"']+_(?:AUDIT|PRD|ARCHITECTURE|DEVELOPMENT_PLAN|PROJECT_TRACKER)\.md/i.test(text)) {
    return {
      source: 'pm:full-doc-read',
      category: 'pm-full-doc',
      label: 'Full PM markdown document read',
    };
  }
  return null;
}

export function extractObservedSkillUsage(commandText = '') {
  const text = String(commandText ?? '');
  const used = new Set();
  const re = /\b(?:present|prsnt|total-recall)\s+([a-z][a-z0-9-]{1,32})\b/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const verb = m[1].toLowerCase();
    used.add(verb);
    if (verb === 'project-manager') used.add('project-management');
    if (verb === 'git') used.add('push');
  }
  return used;
}

export function extractContextMetricsFromOutput(outputText = '', fallbackChars = 0) {
  const raw = String(outputText ?? '');
  let tokensAdded = null;
  let cachedTokens = 0;

  const explicitCapsule = raw.match(/\btokens:(\d+)\s+budget:\d+/);
  const explicitUses = raw.match(/\buses\s+(\d+)\s+tokens\b/i);
  const explicitSkill = raw.match(/\bskill-rules:[a-z0-9_-]+\s+rules:\d+\s+tokens:(\d+)/i);
  const explicitTilde = raw.match(/~(\d{2,6})\s*tok\b/i);
  const explicitJson = raw.match(/"(?:total_tokens|output_tokens|estimatedTokens|tokens)"\s*:\s*(\d+)/);

  if (explicitCapsule) tokensAdded = Number(explicitCapsule[1]);
  else if (explicitSkill) tokensAdded = Number(explicitSkill[1]);
  else if (explicitUses) tokensAdded = Number(explicitUses[1]);
  else if (explicitJson) tokensAdded = Number(explicitJson[1]);
  else if (explicitTilde) tokensAdded = Number(explicitTilde[1]);
  else {
    const bytes = raw ? Buffer.byteLength(raw, 'utf8') : fallbackChars;
    tokensAdded = bytes > 0 ? Math.max(1, Math.ceil(bytes / 4)) : 0;
  }

  const hashMatch = raw.match(/\brules_hash:([a-f0-9]{8,64})/i)
    || raw.match(/\bversion:([a-f0-9]{12,64})/i)
    || raw.match(/"documentDigest"\s*:\s*"([a-f0-9]{8,64})"/i);
  const normalizedSample = raw.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<ts>').slice(0, 4096);
  const hash = hashMatch ? hashMatch[1].slice(0, 16) : (normalizedSample ? shortSha(normalizedSample) : null);

  return { tokensAdded, cachedTokens, hash };
}
/**
 * Normalizes provider token usage from raw harness stream frames across Codex,
 * Claude Code, Antigravity (agy), and OpenRouter / DSH / Pi / Hermes adapters.
 */
export function extractLlmUsage(harness, frame) {
  if (!frame || typeof frame !== 'object') return null;
  if (frame.kind === 'llm-usage') {
    const inputTokens = safeInt(frame.inputTokens) ?? 0;
    const cachedInputTokens = safeInt(frame.cachedInputTokens) ?? 0;
    const outputTokens = safeInt(frame.outputTokens) ?? 0;
    const reasoningTokens = safeInt(frame.reasoningTokens) ?? 0;
    return { inputTokens, cachedInputTokens, outputTokens, reasoningTokens };
  }

  const u = frame.usage
    || frame.message?.usage
    || frame.step_update?.usage
    || frame.result?.usage
    || frame.payload?.info?.last_token_usage
    || null;
  if (!u || typeof u !== 'object') return null;

  if (harness === 'claude') {
    const rawIn = safeInt(u.input_tokens ?? u.inputTokens);
    const cacheRead = safeInt(u.cache_read_input_tokens ?? u.cachedInputTokens) ?? 0;
    const cacheCreate = safeInt(u.cache_creation_input_tokens) ?? 0;
    const out = safeInt(u.output_tokens ?? u.outputTokens);
    if (rawIn === null && out === null && cacheRead === 0) return null;
    const totalIn = (rawIn ?? 0) + cacheRead + cacheCreate;
    return {
      inputTokens: totalIn,
      cachedInputTokens: cacheRead,
      outputTokens: out ?? 0,
      reasoningTokens: safeInt(u.reasoning_tokens ?? u.reasoningTokens) ?? 0,
      isTerminalSummary: frame.type === 'result',
    };
  }

  if (harness === 'codex') {
    const inp = safeInt(u.input_tokens ?? u.inputTokens);
    const cached = safeInt(u.cached_input_tokens ?? u.cachedInputTokens) ?? 0;
    const out = safeInt(u.output_tokens ?? u.outputTokens);
    const reasoning = safeInt(u.reasoning_output_tokens ?? u.reasoningTokens) ?? 0;
    if (inp === null && out === null) return null;
    return {
      inputTokens: inp ?? 0,
      cachedInputTokens: Math.min(inp ?? cached, cached),
      outputTokens: out ?? 0,
      reasoningTokens: reasoning,
      isTerminalSummary: false,
    };
  }

  if (harness === 'agy') {
    const inp = safeInt(u.inputTokens ?? u.promptTokenCount ?? u.input_tokens);
    const cached = safeInt(u.cachedInputTokens ?? u.cachedContentTokenCount ?? u.cached_tokens) ?? 0;
    const out = safeInt(u.outputTokens ?? u.candidatesTokenCount ?? u.output_tokens);
    const reasoning = safeInt(u.reasoningTokens ?? u.thoughtsTokenCount ?? u.reasoning_tokens) ?? 0;
    if (inp === null && out === null) return null;
    return {
      inputTokens: inp ?? 0,
      cachedInputTokens: Math.min(inp ?? cached, cached),
      outputTokens: out ?? 0,
      reasoningTokens: reasoning,
      isTerminalSummary: frame.event === 'result' || frame.type === 'result',
    };
  }

  const inp = safeInt(u.prompt_tokens ?? u.input_tokens ?? u.inputTokens);
  const cached = safeInt(u.prompt_tokens_details?.cached_tokens ?? u.cached_input_tokens ?? u.cachedInputTokens) ?? 0;
  const out = safeInt(u.completion_tokens ?? u.output_tokens ?? u.outputTokens);
  const reasoning = safeInt(u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens ?? u.reasoningTokens) ?? 0;
  if (inp === null && out === null) return null;
  return {
    inputTokens: inp ?? 0,
    cachedInputTokens: Math.min(inp ?? cached, cached),
    outputTokens: out ?? 0,
    reasoningTokens: reasoning,
    isTerminalSummary: frame.type === 'result',
  };
}

export function createContextTracker({ startedAtMs = Date.now(), now = () => Date.now() } = {}) {
  const seenHashes = new Map();
  const pendingCommands = new Map();
  const loadedSkills = new Set();
  const usedSkills = new Set();
  let hadFullDocRead = false;
  let cumulativeContextTokens = 0;
  let duplicateContextTokens = 0;
  let sumInputTokens = 0;
  let sumCachedInputTokens = 0;
  let sumOutputTokens = 0;
  let sumReasoningTokens = 0;
  let terminalUsage = null;
  let peakPromptTokens = 0;
  let turnIndex = 0;
  const slices = [];
  const turns = [];
  const stageMarks = {
    startedAtMs,
    firstPreflightAtMs: null,
    firstCodingAtMs: null,
    firstGateAtMs: null,
    firstDeployAtMs: null,
  };

  function markStage(stage, tsMs) {
    if (stage === 'preflight' && stageMarks.firstPreflightAtMs === null) stageMarks.firstPreflightAtMs = tsMs;
    else if (stage === 'coding' && stageMarks.firstCodingAtMs === null) stageMarks.firstCodingAtMs = tsMs;
    else if (stage === 'gate' && stageMarks.firstGateAtMs === null) stageMarks.firstGateAtMs = tsMs;
    else if (stage === 'deploy' && stageMarks.firstDeployAtMs === null) stageMarks.firstDeployAtMs = tsMs;
  }

  function recordContextSlice(info, outputText, { startedMs = null, progress = null, fallbackChars = 0 } = {}) {
    const tsMs = now();
    if (info.stageMark) markStage(info.stageMark, tsMs);
    if (info.markerOnly) return null;
    if (info.skillId) loadedSkills.add(info.skillId);
    if (info.source === 'pm:full-doc-read') hadFullDocRead = true;

    const { tokensAdded, cachedTokens, hash } = extractContextMetricsFromOutput(outputText, fallbackChars);
    if (!tokensAdded || tokensAdded <= 0) return null;

    const duplicateKey = hash ? `${info.source}:${hash}` : null;
    const isDup = Boolean(duplicateKey && seenHashes.has(duplicateKey));
    if (duplicateKey && !isDup) seenHashes.set(duplicateKey, { source: info.source, tokens: tokensAdded });

    const dupTok = isDup ? tokensAdded : 0;
    cumulativeContextTokens += tokensAdded;
    duplicateContextTokens += dupTok;
    const offsetMs = Math.max(0, tsMs - startedAtMs);
    const latencyMs = startedMs ? Math.max(0, tsMs - startedMs) : 0;

    const frame = {
      kind: 'context-load',
      source: info.source,
      category: info.category || 'context',
      label: info.label,
      tokensAdded,
      cachedTokens,
      duplicateTokens: dupTok,
      cumulativeContextTokens,
      offsetMs,
      latencyMs,
      ...(hash ? { hash } : {}),
      text: `${info.label}: +${tokensAdded} tok${dupTok ? ` (${dupTok} duplicate)` : ''} · cumulative ${cumulativeContextTokens} tok`,
    };

    if (slices.length < 64) {
      slices.push({
        source: frame.source,
        label: frame.label,
        tokensAdded,
        duplicateTokens: dupTok,
        cumulativeContextTokens,
        offsetMs,
        latencyMs,
        ...(hash ? { hash } : {}),
      });
    }
    try { progress?.event?.(frame); } catch { /* telemetry never interrupts worker */ }
    return frame;
  }

  function observeCommandExecution(cmdText, outputText, { startedMs = null, progress = null } = {}) {
    if (!cmdText) return;
    for (const verb of extractObservedSkillUsage(cmdText)) usedSkills.add(verb);
    const classified = classifyContextCommand(cmdText);
    if (classified) {
      recordContextSlice(classified, outputText, { startedMs, progress, fallbackChars: String(outputText || '').length });
      return;
    }
    markStage('coding', now());
    const outBytes = outputText ? Buffer.byteLength(String(outputText), 'utf8') : 0;
    if (outBytes >= 4096) {
      recordContextSlice(
        { source: 'tool:large-output', category: 'tool-output', label: `Large tool output (${String(cmdText).slice(0, 42).trim()})` },
        outputText,
        { startedMs, progress },
      );
    }
  }

  function observeFrame(harness, frame, progress = null) {
    if (!frame || typeof frame !== 'object') return;
    const tsMs = now();

    const usage = extractLlmUsage(harness, frame);
    if (usage && (usage.inputTokens > 0 || usage.outputTokens > 0)) {
      if (usage.isTerminalSummary) {
        terminalUsage = usage;
      } else {
        turnIndex += 1;
        sumInputTokens += usage.inputTokens;
        sumCachedInputTokens += usage.cachedInputTokens;
        sumOutputTokens += usage.outputTokens;
        sumReasoningTokens += usage.reasoningTokens;
      }
      if (usage.inputTokens > peakPromptTokens) peakPromptTokens = usage.inputTokens;
      const offsetMs = Math.max(0, tsMs - startedAtMs);
      const llmFrame = {
        kind: 'llm-usage',
        turn: usage.isTerminalSummary ? turnIndex || 1 : turnIndex,
        inputTokens: usage.inputTokens,
        cachedInputTokens: usage.cachedInputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        peakPromptTokens,
        offsetMs,
        text: `Turn ${usage.isTerminalSummary ? 'total' : turnIndex}: ${usage.inputTokens} in (${usage.cachedInputTokens} cached) / ${usage.outputTokens} out tok`,
      };
      if (turns.length < 120) turns.push(llmFrame);
      try { progress?.event?.(llmFrame); } catch { /* non-fatal */ }
    }

    if (harness === 'codex') {
      const item = frame.item || frame.params?.item || null;
      if ((frame.type === 'item.started' || frame.method === 'item/started') && (item?.type === 'command_execution' || item?.type === 'commandExecution')) {
        if (item.id) pendingCommands.set(item.id, { cmd: item.command || '', startedMs: tsMs });
      } else if ((frame.type === 'item.completed' || frame.method === 'item/completed') && (item?.type === 'command_execution' || item?.type === 'commandExecution')) {
        const saved = item.id ? pendingCommands.get(item.id) : null;
        if (item.id) pendingCommands.delete(item.id);
        observeCommandExecution(item.command || saved?.cmd || '', item.aggregated_output ?? item.aggregatedOutput ?? '', {
          startedMs: saved?.startedMs ?? null,
          progress,
        });
      } else if ((frame.type === 'item.completed' || frame.method === 'item/completed') && item?.type === 'file_change') {
        markStage('coding', tsMs);
      }
      return;
    }

    if (harness === 'claude') {
      const blocks = Array.isArray(frame.message?.content) ? frame.message.content : [];
      if (frame.type === 'assistant') {
        for (const b of blocks) {
          if (b?.type !== 'tool_use') continue;
          const cmd = b.input?.command || (b.input?.file_path ? `read ${b.input.file_path}` : '');
          if (b.id && cmd) pendingCommands.set(b.id, { cmd, startedMs: tsMs, toolName: b.name });
          if (/edit|write/i.test(String(b.name || ''))) markStage('coding', tsMs);
        }
      } else if (frame.type === 'user') {
        for (const b of blocks) {
          if (b?.type !== 'tool_result') continue;
          const saved = b.tool_use_id ? pendingCommands.get(b.tool_use_id) : null;
          if (b.tool_use_id) pendingCommands.delete(b.tool_use_id);
          const outText = typeof b.content === 'string'
            ? b.content
            : Array.isArray(b.content)
              ? b.content.map(x => x?.text || '').join('\n')
              : '';
          if (saved?.cmd) observeCommandExecution(saved.cmd, outText, { startedMs: saved.startedMs, progress });
        }
      }
      return;
    }

    if (harness === 'agy') {
      const su = frame.step_update || frame.stepUpdate;
      if (su) {
        const cmd = su.command || su.input?.command || su.args?.command || (su.input?.path ? `read ${su.input.path}` : '');
        const out = su.output || su.stdout || '';
        if (su.state === 'COMPLETED' || su.state === 'DONE' || out) {
          if (cmd) observeCommandExecution(cmd, out, { progress });
        }
      }
      return;
    }

    if (frame.type === 'tool_execution_end' || frame.type === 'tool_result') {
      const cmd = frame.command || frame.input?.command || '';
      const out = frame.output || frame.result || '';
      if (cmd) observeCommandExecution(cmd, out, { progress });
    }
  }

  function finalize({ finishedAtMs = now(), parsedUsage = null } = {}) {
    const inputTokens = parsedUsage?.inputTokens ?? terminalUsage?.inputTokens ?? (sumInputTokens > 0 ? sumInputTokens : null);
    const cachedInputTokens = parsedUsage?.cachedInputTokens ?? terminalUsage?.cachedInputTokens ?? (sumInputTokens > 0 ? sumCachedInputTokens : null);
    const outputTokens = parsedUsage?.outputTokens ?? terminalUsage?.outputTokens ?? (sumOutputTokens > 0 ? sumOutputTokens : null);
    const reasoningTokens = parsedUsage?.reasoningTokens ?? terminalUsage?.reasoningTokens ?? (sumReasoningTokens > 0 ? sumReasoningTokens : null);
    const totalTokens = (inputTokens !== null || outputTokens !== null)
      ? (Number(inputTokens || 0) + Number(outputTokens || 0))
      : (cumulativeContextTokens > 0 ? cumulativeContextTokens : null);

    const deadContextSlices = [];
    for (const sk of loadedSkills) {
      if (UNIVERSAL_META_SKILLS.has(sk)) continue;
      if (!usedSkills.has(sk)) deadContextSlices.push(`skill:${sk}`);
    }
    if (hadFullDocRead) deadContextSlices.push('pm:full-doc-read');

    const endMs = Math.max(startedAtMs, finishedAtMs);
    const preflightEnd = stageMarks.firstCodingAtMs ?? stageMarks.firstGateAtMs ?? endMs;
    const codingStart = stageMarks.firstCodingAtMs ?? stageMarks.firstPreflightAtMs ?? startedAtMs;
    const codingEnd = stageMarks.firstGateAtMs ?? stageMarks.firstDeployAtMs ?? endMs;
    const gateStart = stageMarks.firstGateAtMs;
    const gateEnd = stageMarks.firstDeployAtMs ?? endMs;

    const stageDurationsMs = {
      preflight: stageMarks.firstPreflightAtMs !== null ? Math.max(0, preflightEnd - startedAtMs) : 0,
      coding: Math.max(0, codingEnd - codingStart),
      ...(gateStart !== null ? { gate: Math.max(0, gateEnd - gateStart) } : {}),
      ...(stageMarks.firstDeployAtMs !== null ? { deploy: Math.max(0, endMs - stageMarks.firstDeployAtMs) } : {}),
      total: Math.max(0, endMs - startedAtMs),
    };

    return {
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningTokens,
      totalTokens,
      peakContextTokens: Math.max(peakPromptTokens, cumulativeContextTokens),
      presentContextTokens: cumulativeContextTokens,
      duplicateContextTokens,
      contextSlices: slices,
      deadContextSlices,
      stageDurationsMs,
    };
  }

  return { observeFrame, observeCommandExecution, recordContextSlice, finalize };
}
