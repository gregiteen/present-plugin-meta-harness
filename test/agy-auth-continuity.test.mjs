import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOC_SOURCES, documentationStatus, refreshDocumentation } from '../src/documentation.mjs';
import { validateHarnessProvider } from '../src/harness-providers.mjs';
import { agentEnvironment, inspectAgents } from '../src/worker.mjs';
import { resolvePool } from '../src/pool.mjs';
import { readAgyUsage } from '../src/telemetry.mjs';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mh-cont-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('DOC_SOURCES.agy uses official llms.txt catalog with markdownAliases and 36h TTL', (t) => {
  const agy = DOC_SOURCES.find(s => s.id === 'agy');
  assert.equal(agy.index, 'https://antigravity.google/docs/llms.txt');
  assert.equal(agy.catalog, true);
  assert.equal(agy.markdownAliases, true);

  const dir = makeTempDir(t);
  const agyDir = path.join(dir, 'agy');
  fs.mkdirSync(agyDir, { recursive: true });
  const body = '# Antigravity CLI\nOfficial documentation index content for testing 36h TTL.';
  const hash = v => crypto.createHash('sha256').update(v).digest('hex');
  const sha = hash(body);
  const file = `${hash(agy.index)}-${sha}.txt`;
  fs.writeFileSync(path.join(agyDir, file), body, 'utf8');
  // 30 hours old: fresh under 36h TTL (would have been stale under 24h TTL)
  const checkedAt = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
  fs.writeFileSync(path.join(agyDir, 'index.json'), JSON.stringify({
    id: 'agy',
    complete: true,
    checkedAt,
    lastAttempt: checkedAt,
    pages: [{ url: agy.index, file, sha256: sha, bytes: Buffer.byteLength(body) }],
  }));
  const status = documentationStatus({ directory: dir, agent: 'agy' });
  assert.equal(status.ok, true);
  assert.equal(status.agents[0].fresh, true);
});

test('validateHarnessProvider validates authContract and rejects invalid modes', () => {
  const valid = validateHarnessProvider({
    id: 'agy',
    name: 'Antigravity',
    authContract: {
      mode: 'cli-oauth',
      probeArgs: ['login', '--status'],
      headlessLoginArgs: ['login', '--no-browser'],
      credentialKeys: [],
      authFilePaths: ['~/.gemini/antigravity-cli/antigravity-oauth-token'],
      keychainSensitiveOnSsh: true,
    },
  });
  assert.equal(valid.authContract.mode, 'cli-oauth');
  assert.equal(valid.authContract.keychainSensitiveOnSsh, true);

  assert.throws(() => validateHarnessProvider({
    id: 'agy',
    authContract: { mode: 'bogus-mode' },
  }), /authContract\.mode/);

  assert.throws(() => validateHarnessProvider({
    id: 'agy',
    authContract: { mode: 'cli-oauth', probeArgs: ['login', 123] },
  }), /authContract\.probeArgs/);

  assert.throws(() => validateHarnessProvider({
    id: 'agy',
    authContract: { mode: 'cli-oauth', keychainSensitiveOnSsh: 'yes' },
  }), /authContract\.keychainSensitiveOnSsh/);
});

test('agentEnvironment preserves AGENT_DIR, TR_SECRETS_BRAIN, and DBUS_SESSION_BUS_ADDRESS', () => {
  const out = agentEnvironment({
    PATH: '/usr/bin',
    HOME: '/home/u',
    AGENT_DIR: '/home/u/.agent',
    TR_SECRETS_BRAIN: '/home/u/.agent/skills/total-recall',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
    OPENAI_API_KEY: 'sk-should-be-stripped',
  });
  assert.equal(out.AGENT_DIR, '/home/u/.agent');
  assert.equal(out.TR_SECRETS_BRAIN, '/home/u/.agent/skills/total-recall');
  assert.equal(out.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus');
  assert.equal(out.OPENAI_API_KEY, undefined);
});

test('resolvePool does not mask agy authenticated:false when policy.agy is bound', async () => {
  const pool = await resolvePool({
    policy: { enabled: true, agy: { plan: 'ultra', boundAt: '2026-12-25T00:00:00Z' }, disabledHarnesses: [] },
    receipts: async () => [],
    inspect: async () => ({
      agents: [{ id: 'agy', name: 'Antigravity', installed: true, version: '1.6.4', versionVerified: true, authenticated: false }],
    }),
  });
  assert.equal(pool.ready.length, 0);
  assert.equal(pool.excluded.length, 1);
  assert.equal(pool.excluded[0].harness, 'agy');
  assert.match(pool.excluded[0].reason, /not signed in/i);

  const locked = await resolvePool({
    policy: { enabled: true, agy: { plan: 'ultra', boundAt: '2026-12-25T00:00:00Z' }, disabledHarnesses: [] },
    receipts: async () => [],
    inspect: async () => ({
      agents: [{ id: 'agy', name: 'Antigravity', installed: true, version: '1.6.4', versionVerified: true, authenticated: false, authReason: 'keyring_locked' }],
    }),
  });
  assert.equal(locked.ready.length, 0);
  assert.match(locked.excluded[0].reason, /keyring|keychain/i);
});

test('inspectAgents probes agy login --status instead of leaving unknown', async (t) => {
  const binDir = makeTempDir(t);
  const fakeAgy = path.join(binDir, 'agy');
  fs.writeFileSync(fakeAgy, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const calls = [];
  const probeEnvs = [];
  const res = await inspectAgents({
    ids: ['agy'],
    includeExecutionEvidence: false,
    env: { PATH: binDir, HOME: binDir },
    probe: async (_bin, args, opts) => {
      calls.push(args);
      probeEnvs.push(opts?.env || {});
      if (args.includes('--version')) return { exitCode: 0, stdout: '1.6.4\n', stderr: '' };
      if (args[0] === 'login' && args[1] === '--status') return { exitCode: 1, stdout: '', stderr: 'Error: not signed in' };
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  });
  const loginIdx = calls.findIndex(a => a[0] === 'login' && a[1] === '--status');
  assert.ok(loginIdx >= 0);
  assert.equal(probeEnvs[loginIdx].AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(res.agents[0].authenticated, false);
});

test('inspectAgents does not treat user_settings.pb alone as keyring_locked on macOS SSH', async (t) => {
  const binDir = makeTempDir(t);
  const fakeAgy = path.join(binDir, 'agy');
  fs.writeFileSync(fakeAgy, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const settingsDir = path.join(binDir, '.gemini', 'antigravity');
  fs.mkdirSync(settingsDir, { recursive: true });
  fs.writeFileSync(path.join(settingsDir, 'user_settings.pb'), 'settings');
  const res = await inspectAgents({
    ids: ['agy'],
    includeExecutionEvidence: false,
    env: { PATH: binDir, HOME: binDir, SSH_CONNECTION: '100.64.0.1 1234 100.64.0.2 22' },
    probe: async (_bin, args) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: '1.6.4\n', stderr: '' };
      if (args[0] === 'login' && args[1] === '--status') return { exitCode: 1, stdout: '', stderr: 'Not signed in' };
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(res.agents[0].authenticated, false);
  assert.equal(res.agents[0].authReason, undefined);
});

test('refreshDocumentation uses injectable now() for maxSourceMs budget isolation', async (t) => {
  const dir = makeTempDir(t);
  let clock = 1_700_000_000_000;
  const now = () => new Date(clock);
  const fetchImpl = async (url) => {
    clock += 500;
    const text = `# Doc\n[Next](https://antigravity.google/docs/next-${clock}.md)\n`;
    return {
      ok: true,
      status: 200,
      url,
      headers: new Headers({ 'content-type': 'text/plain' }),
      body: [new TextEncoder().encode(text)],
      text: async () => text,
    };
  };
  const report = await refreshDocumentation({
    directory: dir,
    agent: 'agy',
    fetchImpl,
    now,
    maxSourceMs: 400,
  });
  assert.equal(report.ok, false);
  assert.match(report.agents[0].error || '', /per-source budget/);
});

test('readAgyUsage sets AGY_CLI_DISABLE_AUTO_UPDATE in child env', () => {
  let capturedEnv;
  readAgyUsage({
    execFn: (_bin, _args, opts) => {
      capturedEnv = opts.env;
      return JSON.stringify({ groups: [] });
    },
    env: { PATH: '/usr/bin', GEMINI_API_KEY: 'should-be-stripped' },
  });
  assert.equal(capturedEnv.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(capturedEnv.GEMINI_API_KEY, undefined);
});
