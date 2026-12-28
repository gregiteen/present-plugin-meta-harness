/**
 * Google Antigravity (agy) PreToolUse & lifecycle hook adapter.
 * Official doc: https://antigravity.google/docs/hooks?tab=cli
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { hasGate, mergeGate, readJsonFile, readJsonQuietly, writeJsonFile } from './hook-files.mjs';

const ACK_COMMAND = 'total-recall tr-preflight --ack --task "<task>" --action read,edit,test';

const HOOK_NAME = 'total-recall-preflight';

export const agyAdapter = {
  id: 'agy',
  aliases: ['antigravity'],
  level: 'enforced',
  warnings: {
    delivery: 'documented',
    via: 'reason',
    source: 'agy-customizations/docs/hooks.md, bundled with the CLI',
  },
  source: {
    url: 'https://antigravity.google/docs/hooks?tab=cli',
    retrieved: '2026-11-04',
    note: 'Antigravity CLI hooks in ~/.gemini/config/hooks.json or .agents/hooks.json'
  },
  readablePaths: [
    /\/\.gemini\/antigravity\/brain\/[^/]+\/\.system_generated\/tasks\/[^/]+\.log$/,
    /\/\.gemini\/antigravity\/brain\/[^/]+\/\.system_generated\/steps\/[^/]+\/output\.txt$/
  ],
  limits: [
    'Hooks receive camelCase toolCall fields: toolCall.name and toolCall.args',
    'PreToolUse blocks execution with decision: "deny" and exit code 0 (non-zero exit fails open in user/workspace hooks)'
  ],

  parse(input = {}) {
    const event = input.event || input.hookEventName || 'PreToolUse';
    const toolCall = input.toolCall || {};
    const name = toolCall.name || input.toolName || input.tool_name || '';
    const args = toolCall.args || input.toolArgs || input.tool_input || {};
    const cwd = input.cwd || input.workspacePaths?.[0] || process.cwd();

    let tool = 'other';
    let command;
    let filePath;
    const targetPath = () => args.Path || args.TargetFile || args.AbsolutePath || args.DirectoryPath ||
      args.SearchPath || args.SearchDirectory || args.NotebookPath || args.file_path || args.path || '';

    if (name === 'run_command' || name === 'send_command_input' || name === 'notebook_execution' || name === 'Bash') {
      tool = 'shell';
      command = args.CommandLine || args.command || args.Input || '';
      if (name === 'notebook_execution') filePath = targetPath();
    } else if (/^(read_file|view_file|view_file_outline|view_code_item|find_by_name|grep_search|list_dir|list_resources|read_resource|Read|Glob|Grep)$/.test(name)) {
      tool = 'read';
      filePath = targetPath();
    } else if (/^(write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content|sed_file|notebook_edit|delete_knowledge|save_knowledge|generate_image|Edit|Write)$/.test(name)) {
      tool = 'write';
      filePath = targetPath();
    } else if (/^(search_web|read_url_content|WebFetch|WebSearch)$/.test(name)) {
      tool = 'web';
    } else if (/^(update_focus|update_steps)$/.test(name)) {
      tool = 'ui';
    } else if (/^(finish|wait|wait_5_seconds|command_status|list_permissions|ask_permission|ask_custom_permission|ask_question|show_message|manage_task|list_plugin_accounts|search_marketplace|schedule)$/.test(name)) {
      tool = 'meta';
    } else if (/^(invoke_subagent|define_subagent|send_message|manage_subagents|swarm|run_workflow)$/.test(name)) {
      tool = 'agent';
    } else if (/^(webview_browser|read_browser_page|list_browser_pages|capture_browser_screenshot|capture_browser_console_logs|browser_get_dom|browser_get_network_request|browser_list_network_requests|browser_scroll|browser_scroll_dom)$/.test(name)) {
      tool = 'browser';
    } else if (/^(manage_inbox|browser_subagent|open_browser_url|click_browser_pixel|execute_browser_javascript)$/.test(name) || name.startsWith('browser_')) {
      // Mutating inbox/browser actions (including browser_subagent delegation) stay 'other' so preflight receipt checks and interactive 'ask' remain enforced.
      tool = 'other';
    } else if (name === 'call_mcp_tool') {
      tool = 'mcp';
    }

    return {
      event,
      tool,
      command,
      path: filePath,
      cwd,
      raw: input
    };
  },

  emit(decision, event, cwd = process.cwd()) {
    if (decision?.decision === 'allow') {
      // `allow` means automatic approval here, and the gate must not approve commands or edits.
      // `ask` leaves the user's normal prompt and "Always Allow" choices in charge. A run Meta
      // Harness started has already chosen its permission mode, and reads need no approval.
      const answer = process.env.TR_META_HARNESS_RUN || decision.readOnly ? 'allow' : 'ask';
      const payload = decision.warning ? { decision: answer, reason: decision.warning } : { decision: answer };
      return { stdout: `${JSON.stringify(payload)}\n`, exitCode: 0 };
    }

    const reason = decision?.reason || `TR-PREFLIGHT gate: action denied. Run: ${decision?.fix || ACK_COMMAND}`;
    // Per agy-customizations/docs/hooks.md, user/workspace PreToolUse hooks must exit 0 with
    // strict protojson {"decision":"deny","reason":"..."} (non-zero exit codes fail open, and
    // unknown keys like `fix` fail strict protojson deserialization).
    const payload = {
      decision: 'deny',
      reason
    };
    return { stdout: `${JSON.stringify(payload)}\n`, exitCode: 0 };
  },

  async run({ stdin, decideWith }) {
    const parsed = this.parse(stdin);
    const decision = decideWith({
      tool: parsed.tool,
      command: parsed.command,
      path: parsed.path,
      cwd: parsed.cwd
    });
    return this.emit({ ...decision, readOnly: ['read', 'search', 'web', 'meta', 'ui', 'agent', 'browser'].includes(parsed.tool) }, parsed.event, parsed.cwd);
  },

  install({ home = os.homedir(), dryRun = false, remove = false, off = false } = {}) {
    const hooksPath = path.join(home, '.gemini', 'config', 'hooks.json');
    const config = readJsonFile(hooksPath, {});
    // Top-level keys are hook names. Earlier installs wrote a hook called "hooks" with entries
    // Antigravity skips.
    const stale = mergeGate(config.hooks?.PreToolUse, 'agy', { remove: true });
    const removed = stale.removed;
    if (config.hooks) {
      config.hooks.PreToolUse = stale.groups;
      if (!config.hooks.PreToolUse.length) delete config.hooks.PreToolUse;
      if (!Object.keys(config.hooks).length) delete config.hooks;
    }
    const current = config[HOOK_NAME]?.PreToolUse;
    const { groups, added, removed: gone } = mergeGate(current, 'agy', { remove: remove || off });
    removed.push(...gone);
    const lifecycle = [
      ['SessionStart', 'total-recall preflight session-start --harness agy'],
    ];
    const nextHook = groups.length ? { ...(config[HOOK_NAME] || {}), PreToolUse: groups } : {};
    delete nextHook.PreInvocation;
    for (const [event, cmd] of lifecycle) {
      const existing = Array.isArray(config[HOOK_NAME]?.[event]) ? config[HOOK_NAME][event] : [];
      const kept = existing.filter((h) => !String(h?.command || '').includes('total-recall preflight '));
      if (remove || off) {
        if (kept.length !== existing.length) removed.push(cmd);
        if (kept.length) nextHook[event] = kept;
      } else {
        if (!existing.some((h) => h?.command === cmd)) added.push(cmd);
        nextHook[event] = [...kept, { type: 'command', command: cmd, timeout: 10 }];
      }
    }
    if (Object.keys(nextHook).length) config[HOOK_NAME] = nextHook;
    else delete config[HOOK_NAME];
    if (!dryRun && (added.length || removed.length)) writeJsonFile(hooksPath, config);
    return { settings: hooksPath, added, removed };
  },

  verify({ home = os.homedir() } = {}) {
    const installed = hasGate(readJsonQuietly(path.join(home, '.gemini', 'config', 'hooks.json'))[HOOK_NAME]?.PreToolUse, 'agy');
    const out = this.emit({ decision: 'deny', reason: 'receipt missing', fix: ACK_COMMAND }, 'PreToolUse', '/nonexistent-directory-without-receipt');
    return {
      installed,
      exercised: out.exitCode === 0 && out.stdout.includes('"decision":"deny"') && !out.stdout.includes('"fix"'),
      level: this.level,
      native: out.stdout.trim()
    };
  }
};

export default agyAdapter;
