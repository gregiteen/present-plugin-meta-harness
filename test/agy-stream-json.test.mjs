import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createResumeDriver } from '../src/session/resume.mjs';
import { runSession } from '../src/session/run.mjs';
import { agyAdapter } from '../src/gate-adapters/agy.mjs';
import { inspectQuotas } from '../src/router.mjs';
import { normalizeFrame, parseAgentResult } from '../src/worker.mjs';
import { harnessAuthChangedAt } from '../src/telemetry.mjs';
import { jobPaths } from '../src/control.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function fakeSpawn(lines, exitCode = 0, captureArgv = null, captureOpts = null) {
  return (_binary, argv, opts) => {
    if (captureArgv) captureArgv.push(argv);
    if (captureOpts) captureOpts.push(opts);
    const child = new EventEmitter();
    child.pid = 42424;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    const frameList = typeof lines === 'function' ? lines(argv) : lines;
    queueMicrotask(() => {
      child.emit('spawn');
      for (const line of frameList) child.stdout.write(`${JSON.stringify(line)}\n`);
      child.stdout.end();
      child.stderr.end();
      child.emit('close', exitCode, null);
    });
    return child;
  };
}

test('agy v1.5.25 event/step_update stream-json extracts response, tool activity, sessionId, and usage', async () => {
  const events = [];
  const driver = createResumeDriver({
    harness: 'agy',
    binary: 'agy',
    cwd: process.cwd(),
    onEvent: e => events.push(e),
    spawnFn: fakeSpawn([
      { event: 'init', conversation_id: 'conv-123', init: { model: 'gemini-4-neon-medium' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 0, state: 'DONE', step_type: 'user_input' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 1, state: 'ACTIVE', step_type: 'tool_call', tool_name: 'run_command' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 1, state: 'DONE', step_type: 'tool_call', tool_name: 'run_command' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Hello ' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: 'world!', usage: { input_tokens: 1200, output_tokens: 45 } } },
    ]),
  });

  await driver.start('Say hello');
  const result = await driver.done;
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.response, 'Hello world!');
  assert.equal(result.sessionId, 'conv-123');
  assert.equal(result.usage.inputTokens, 1200);
  assert.equal(result.usage.outputTokens, 45);
  assert.ok(events.some(e => e.kind === 'step-start' && e.text === 'run_command'));
  assert.ok(events.some(e => e.kind === 'step-end' && e.text === 'run_command'));
  assert.ok(events.some(e => e.kind === 'message' && e.text === 'Hello '));
});

test('agy v1.6.4 result envelope extracts structured_output, cumulative usage, conversation_id, and passes --json-schema', async () => {
  const launches = [];
  const spawnOpts = [];
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };
  const goalSchema = { type: 'object', properties: { met: { type: 'boolean' } }, required: ['met'] };
  const driver = createResumeDriver({
    harness: 'agy',
    binary: 'agy',
    cwd: process.cwd(),
    options: { resultSchema: schema },
    spawnFn: fakeSpawn(argv => {
      if (launches.length === 1) {
        return [
          { event: 'init', init: { model: 'gemini-4-carbon-medium', permission_mode: 'always-proceed' } },
          { event: 'step_update', step_update: { conversation_id: 'conv-v164', step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'Checking...\n', usage: { input_tokens: 1000, output_tokens: 20 } } },
          { event: 'step_update', step_update: { conversation_id: 'conv-v164', step_index: 2, state: 'DONE', step_type: 'finish' } },
          { event: 'result', result: { conversation_id: 'conv-v164', status: 'SUCCESS', response: '', structured_output: { ok: true }, usage: { input_tokens: 2500, output_tokens: 80 } } },
        ];
      }
      assert.ok(argv.includes('--conversation'));
      return [
        { event: 'result', result: { conversation_id: 'conv-v164', status: 'SUCCESS', response: '{"met":true}', structured_output: { met: true }, usage: { input_tokens: 500, output_tokens: 30 } } },
      ];
    }, 0, launches, spawnOpts),
  });

  await driver.start('Run schema check');
  const first = await driver.done;
  assert.equal(first.ok, true);
  assert.equal(first.sessionId, 'conv-v164');
  assert.deepEqual(first.structured, { ok: true });
  assert.equal(first.response, 'Checking...\n');
  assert.equal(first.usage.inputTokens, 2500);
  assert.equal(first.usage.outputTokens, 80);
  assert.ok(launches[0].includes('--dangerously-skip-permissions'));
  assert.ok(launches[0].includes('--disable-slash-commands'));
  assert.equal(spawnOpts[0]?.env?.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(launches[0][launches[0].indexOf('--json-schema') + 1], JSON.stringify(schema));

  const second = await driver.next('Goal check', { resultSchema: goalSchema });
  assert.equal(second.ok, true);
  assert.deepEqual(second.structured, { met: true });
  assert.equal(second.usage.inputTokens, 3000);
  assert.equal(second.usage.outputTokens, 110);
  assert.equal(launches[1][launches[1].indexOf('--json-schema') + 1], JSON.stringify(goalSchema));

  const third = await driver.next('Plain turn without schema');
  assert.equal(third.ok, true);
  assert.equal(launches[2].includes('--json-schema'), false, 'omitted resultSchema must not pass --json-schema');
});

test('agy v1.6.4 result envelope classifies quota errors and sums step_update usage when result.usage is absent', async () => {
  const quotaDriver = createResumeDriver({
    harness: 'agy',
    binary: 'agy',
    cwd: process.cwd(),
    spawnFn: fakeSpawn([
      { event: 'result', result: { conversation_id: 'conv-q', status: 'FAILED', error: 'RESOURCE_EXHAUSTED: 429 quota limit reached' } },
    ], 1),
  });
  await quotaDriver.start('Test quota error');
  const quotaRes = await quotaDriver.done;
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.failureKind, 'quota');
  assert.match(quotaRes.error, /RESOURCE_EXHAUSTED/);

  const stepSumDriver = createResumeDriver({
    harness: 'agy',
    binary: 'agy',
    cwd: process.cwd(),
    spawnFn: fakeSpawn([
      { event: 'step_update', step_update: { conversation_id: 'conv-s', step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Part ', usage: { input_tokens: 900, output_tokens: 20 } } },
      { event: 'step_update', step_update: { conversation_id: 'conv-s', step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: '1 ', usage: { input_tokens: 900, output_tokens: 40 } } },
      { event: 'step_update', step_update: { conversation_id: 'conv-s', step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: 'Part 2', usage: { input_tokens: 300, output_tokens: 10 } } },
    ]),
  });
  await stepSumDriver.start('Sum steps');
  const stepSumRes = await stepSumDriver.done;
  assert.equal(stepSumRes.ok, true);
  assert.equal(stepSumRes.usage.inputTokens, 1200);
  assert.equal(stepSumRes.usage.outputTokens, 50);
});

test('agy runSession records run_command tool execution and goalCheck via native --json-schema', async () => {
  const launches = [];
  let turn = 0;
  const session = await runSession({
    request: {
      agent: 'agy',
      cwd: process.cwd(),
      prompt: 'Inspect status',
      goal: 'Run status check',
      maxTurns: 4,
    },
    adapter: { id: 'agy', name: 'Antigravity', binary: 'agy', input: 'argument' },
    binary: 'agy',
    args: ['--dangerously-skip-permissions', '--output-format', 'stream-json', '-p'],
    env: { PATH: process.env.PATH },
    prompt: 'Inspect status',
    driverFactory: opts => createResumeDriver({
      ...opts,
      spawnFn: fakeSpawn(argv => {
        turn += 1;
        if (turn === 1) {
          return [
            { event: 'init', conversation_id: 'conv-run', init: { model: 'gemini-4-carbon-medium' } },
            { event: 'step_update', step_update: { conversation_id: 'conv-run', step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', output: 'ok' } } },
            { event: 'result', result: { conversation_id: 'conv-run', status: 'SUCCESS', response: 'Checked status.', usage: { input_tokens: 1000, output_tokens: 50 } } },
          ];
        }
        assert.ok(argv.includes('--json-schema'), 'goalCheck turn must pass --json-schema to agy');
        return [
          { event: 'result', result: { conversation_id: 'conv-run', status: 'SUCCESS', response: '', structured_output: { met: true, evidence: ['ran run_command'], remaining: [] }, usage: { input_tokens: 600, output_tokens: 40 } } },
        ];
      }, 0, launches),
    }),
  });
  assert.equal(session.ok, true, session.error);
  assert.equal(session.toolExecutionVerified, true);
  assert.equal(session.commandExecutionVerified, true);
  assert.equal(session.goalCheck.met, true);
  assert.equal(session.usage.inputTokens, 1600);
  assert.equal(session.usage.outputTokens, 90);
});

test('built-in agyAdapter classifies all 60 agy v1.6.4 CLI tools with mutating safety, normalizeFrame strips raw output, and inspectQuotas resolves mesh aliases', async (t) => {
  const expectedByTool = {
    ask_custom_permission: 'meta', ask_permission: 'meta', ask_question: 'meta',
    browser_click_element: 'other', browser_drag_pixel_to_pixel: 'other', browser_get_dom: 'browser',
    browser_get_network_request: 'browser', browser_input: 'other', browser_list_network_requests: 'browser',
    browser_mouse_down: 'other', browser_mouse_up: 'other', browser_move_mouse: 'other', browser_press_key: 'other',
    browser_refresh_page: 'other', browser_resize_window: 'other', browser_scroll: 'browser', browser_scroll_dom: 'browser',
    browser_select_option: 'other', browser_subagent: 'other', call_mcp_tool: 'mcp',
    capture_browser_console_logs: 'browser', capture_browser_screenshot: 'browser', click_browser_pixel: 'other',
    command_status: 'meta', define_subagent: 'agent', delete_knowledge: 'write', execute_browser_javascript: 'other',
    find_by_name: 'read', finish: 'meta', generate_image: 'write', grep_search: 'read', invoke_subagent: 'agent',
    list_browser_pages: 'browser', list_dir: 'read', list_permissions: 'meta', list_plugin_accounts: 'meta',
    list_resources: 'read', manage_inbox: 'other', manage_subagents: 'agent', manage_task: 'meta',
    multi_replace_file_content: 'write', notebook_edit: 'write', notebook_execution: 'shell', open_browser_url: 'other',
    read_browser_page: 'browser', read_resource: 'read', read_url_content: 'web', replace_file_content: 'write',
    run_command: 'shell', run_workflow: 'agent', schedule: 'meta', search_marketplace: 'meta', search_web: 'web',
    sed_file: 'write', send_command_input: 'shell', send_message: 'agent', view_file: 'read', wait: 'meta',
    wait_5_seconds: 'meta', write_to_file: 'write',
  };
  assert.equal(Object.keys(expectedByTool).length, 60);
  for (const [name, expected] of Object.entries(expectedByTool)) {
    assert.equal(agyAdapter.parse({ toolCall: { name, args: {} } }).tool, expected, `${name} class mismatch`);
  }

  assert.equal(agyAdapter.parse({ toolCall: { name: 'send_command_input', args: { Input: 'yes\n' } } }).command, 'yes\n');
  assert.equal(agyAdapter.parse({ toolCall: { name: 'notebook_execution', args: { NotebookPath: '/repo/nb.ipynb' } } }).path, '/repo/nb.ipynb');
  assert.equal(agyAdapter.parse({ toolCall: { name: 'find_by_name', args: { SearchDirectory: '/repo/src' } } }).path, '/repo/src');
  assert.equal(agyAdapter.parse({ toolCall: { name: 'grep_search', args: { SearchPath: '/repo/lib' } } }).path, '/repo/lib');
  assert.equal(agyAdapter.parse({ toolCall: { name: 'list_dir', args: { DirectoryPath: '/repo' } } }).path, '/repo');
  assert.equal(agyAdapter.parse({ toolCall: { name: 'view_file', args: { AbsolutePath: '/repo/a.mjs' } } }).path, '/repo/a.mjs');
  assert.equal(agyAdapter.parse({ toolCall: { name: 'write_to_file', args: { TargetFile: '/repo/b.mjs' } } }).path, '/repo/b.mjs');

  const saved = process.env.TR_META_HARNESS_RUN;
  delete process.env.TR_META_HARNESS_RUN;
  try {
    const finishRes = await agyAdapter.run({ stdin: { toolCall: { name: 'finish', args: {} } }, decideWith: () => ({ decision: 'allow' }) });
    assert.equal(JSON.parse(finishRes.stdout).decision, 'allow');
    const domRes = await agyAdapter.run({ stdin: { toolCall: { name: 'browser_get_dom', args: {} } }, decideWith: () => ({ decision: 'allow' }) });
    assert.equal(JSON.parse(domRes.stdout).decision, 'allow');
    const execJsRes = await agyAdapter.run({ stdin: { toolCall: { name: 'execute_browser_javascript', args: {} } }, decideWith: () => ({ decision: 'allow' }) });
    assert.equal(JSON.parse(execJsRes.stdout).decision, 'ask');
    const clickRes = await agyAdapter.run({ stdin: { toolCall: { name: 'browser_click_element', args: {} } }, decideWith: () => ({ decision: 'allow' }) });
    assert.equal(JSON.parse(clickRes.stdout).decision, 'ask');
    const inboxRes = await agyAdapter.run({ stdin: { toolCall: { name: 'manage_inbox', args: {} } }, decideWith: () => ({ decision: 'allow' }) });
    assert.equal(JSON.parse(inboxRes.stdout).decision, 'ask');
    const subagentRes = await agyAdapter.run({ stdin: { toolCall: { name: 'browser_subagent', args: {} } }, decideWith: () => ({ decision: 'allow' }) });
    assert.equal(JSON.parse(subagentRes.stdout).decision, 'ask');
  } finally {
    if (saved === undefined) delete process.env.TR_META_HARNESS_RUN; else process.env.TR_META_HARNESS_RUN = saved;
  }

  const normalized = normalizeFrame('agy', { kind: 'step-end', text: 'run_command', toolName: 'run_command', output: 'Bearer secret-token-1234567890' });
  assert.equal(normalized.output, undefined);

  let inspectedTarget = null;
  const quota = await inspectQuotas({
    node: 'portfolio-site',
    policy: { enabled: true, disabledHarnesses: ['claude', 'codex'], agy: { plan: 'google-personal' } },
    fleet: () => ({
      ok: true,
      nodes: [{ hostname: 'cloud.mesh.ultrachat.app', ip: '100.64.0.1', online: true, freeMemGB: 6.2, totalMemGB: 7.7, memoryUtilizationPercent: 19 }],
    }),
    meshNodes: () => [{ id: '1', hostname: 'cloud.mesh.ultrachat.app', os_hostname: 'portfolio-site', ip: '100.64.0.1', ips: ['100.64.0.1'] }],
    inspectNodeFn: async target => {
      inspectedTarget = target;
      return { agents: [{ id: 'agy', name: 'Antigravity', installed: true, version: '1.6.4', authenticated: 'unknown' }] };
    },
    openRouterKey: '',
    openRouterManagementKey: '',
  });
  assert.equal(quota.quotas.system.hostname, 'cloud.mesh.ultrachat.app');
  assert.equal(quota.quotas.system.node, 'portfolio-site');
  assert.equal(inspectedTarget, 'cloud.mesh.ultrachat.app');

  await assert.rejects(() => inspectQuotas({
    node: 'nonexistent-mesh-alias',
    policy: { enabled: true, disabledHarnesses: ['claude', 'codex'], agy: { plan: 'google-personal' } },
    fleet: () => ({
      ok: true,
      nodes: [{ hostname: 'cloud.mesh.ultrachat.app', ip: '100.64.0.1', online: true, freeMemGB: 6.2 }],
    }),
    meshNodes: () => [{ id: '1', hostname: 'cloud.mesh.ultrachat.app', os_hostname: 'portfolio-site', ip: '100.64.0.1' }],
    inspectNodeFn: async target => ({ agents: [], target }),
    openRouterKey: '',
    openRouterManagementKey: '',
  }), /No telemetry from mesh node nonexistent-mesh-alias/);

  // harnessAuthChangedAt returns 0 on default process.env in test mode, and reads antigravity-cli token mtimes in a custom env
  assert.equal(harnessAuthChangedAt('agy'), 0);
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-agy-auth-'));
  try {
    const tokenFile = path.join(tmpHome, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
    fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
    fs.writeFileSync(tokenFile, 'stub');
    assert.ok(harnessAuthChangedAt('agy', { HOME: tmpHome }) > 0);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }

  // parseAgentResult captures agy tool step evidence including boolean/empty-string error fallbacks, structured_output, and failed result.response diagnostics
  const parsedAgy = parseAgentResult('agy', {
    exitCode: 0,
    stdout: [
      JSON.stringify({ event: 'step_update', step_update: { state: 'DONE', step_type: 'tool', tool_name: 'run_command', error: '', tool_info: { error: 'command exited 1' } } }),
      JSON.stringify({ event: 'step_update', step_update: { state: 'DONE', step_type: 'agent_response', text_delta: 'Delta fallback' } }),
      JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '', structured_output: { ok: true, count: 2 } } }),
    ].join('\n'),
  });
  assert.equal(parsedAgy.ok, true);
  assert.deepEqual(parsedAgy.structured, { ok: true, count: 2 });
  assert.equal(parsedAgy.response, '{"ok":true,"count":2}');
  assert.equal(parsedAgy.toolResults[0].status, 'failed');
  assert.equal(parsedAgy.commandExecutionVerified, false);

  const failedRespAgy = parseAgentResult('agy', {
    exitCode: 1,
    stdout: [
      JSON.stringify({ event: 'result', result: { status: 'FAILED', response: 'RESOURCE_EXHAUSTED: 429 rate limit' } }),
      JSON.stringify({ event: 'telemetry', ok: true }),
    ].join('\n'),
  });
  assert.equal(failedRespAgy.ok, false);
  assert.equal(failedRespAgy.failureKind, 'quota');
  assert.match(failedRespAgy.error, /RESOURCE_EXHAUSTED/);

  // Trailing non-result frame after FAILED result frame in createResumeDriver still fails cleanly, and --json-schema=... is stripped
  const trailingLaunches = [];
  const trailingDriver = createResumeDriver({
    harness: 'agy',
    binary: 'agy',
    args: ['--dangerously-skip-permissions', '--json-schema={"old":true}', '--output-format', 'stream-json', '-p'],
    cwd: process.cwd(),
    spawnFn: fakeSpawn([
      { event: 'step_update', step_update: { conversation_id: 'conv-tr', step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'partial' } },
      { event: 'result', result: { conversation_id: 'conv-tr', status: 'FAILED', response: 'Not logged in (401)' } },
      { event: 'telemetry', done: true },
    ], 0, trailingLaunches),
  });
  await trailingDriver.start('Check trailing frame');
  const trailingRes = await trailingDriver.done;
  assert.equal(trailingRes.ok, false);
  assert.equal(trailingRes.failureKind, 'auth');
  assert.equal(trailingLaunches[0].some(a => a.startsWith('--json-schema')), false);

  // runSession redacts secrets in toolResults and in !progress .events.jsonl fallback (text, error, request)
  const jobId = `redact-test-${Date.now()}`;
  const redactSession = await runSession({
    request: {
      jobId,
      agent: 'agy',
      cwd: process.cwd(),
      prompt: 'Check redaction',
      maxTurns: 2,
    },
    adapter: { id: 'agy', name: 'Antigravity', binary: 'agy', input: 'argument' },
    binary: 'agy',
    args: ['--dangerously-skip-permissions', '--output-format', 'stream-json', '-p'],
    env: { PATH: process.env.PATH },
    prompt: 'Check redaction',
    driverFactory: opts => createResumeDriver({
      ...opts,
      spawnFn: fakeSpawn([
        { event: 'init', conversation_id: 'conv-red' },
        { event: 'step_update', step_update: { conversation_id: 'conv-red', step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'run_command', output: 'Authorization: Bearer supersecret_token_987654321' } },
        { event: 'result', result: { conversation_id: 'conv-red', status: 'FAILED', error: 'api_key=sk-liveSecretKey1234567890 failed' } },
      ], 1),
    }),
  });
  assert.equal(redactSession.ok, false);
  assert.doesNotMatch(JSON.stringify(redactSession.toolResults), /supersecret_token_987654321/);
  assert.match(redactSession.toolResults[0].output, /Bearer \[redacted\]/);
  const eventsPath = jobPaths(jobId).events;
  t.after(() => fs.rmSync(eventsPath, { force: true }));
  assert.ok(fs.existsSync(eventsPath), `expected events log at ${eventsPath}`);
  const rawEvents = fs.readFileSync(eventsPath, 'utf8');
  assert.doesNotMatch(rawEvents, /supersecret_token_987654321/);
  assert.doesNotMatch(rawEvents, /sk-liveSecretKey1234567890/);

  // normalizeFrame strips execution and redacts secrets in error for the production progress path
  const norm = normalizeFrame('agy', {
    kind: 'finish',
    text: 'Authorization: Bearer secret_in_text_123456789',
    error: 'api_key=sk-liveNormalizeSecret987654321 failed',
    execution: { stdout: 'raw stdout', stderr: 'raw stderr' },
    output: 'raw output',
  });
  assert.equal(norm.execution, undefined);
  assert.equal(norm.output, undefined);
  assert.doesNotMatch(norm.text, /secret_in_text_123456789/);
  assert.doesNotMatch(norm.error, /sk-liveNormalizeSecret987654321/);
});
