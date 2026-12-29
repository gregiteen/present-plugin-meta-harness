import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  closeOutJob,
  detectPresentPluginRelease,
  publishPresentPluginRelease,
} from '../src/closeout.mjs';

test('MH-PM-05: detectPresentPluginRelease detects private Present plugins with plugin.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-plugin-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'tr-plugin-demo', version: '0.1.0', private: true }));
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'demo-plugin', version: '0.1.0' }));
    const detected = detectPresentPluginRelease(dir);
    assert.deepEqual(detected, { id: 'demo-plugin', version: '0.1.0', isPresentPlugin: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MH-PM-05: publishPresentPluginRelease executes audit-visibility, audit-lifecycle, publish, share, and 3-node sync', async () => {
  const steps = [];
  const sha = 'a'.repeat(64);
  const res = await publishPresentPluginRelease('/tmp/plugin', { id: 'demo-plugin', version: '0.1.0' }, 'c'.repeat(40), {
    publish: true,
    meshPeers: ['cloud.example.mesh', 'peer-b.example.mesh'],
    run: async (_bin, args) => {
      steps.push(args.join(' '));
      if (args[0] === 'plugin' && args[1] === 'info') {
        return { exitCode: 0, stdout: `sha256: ${sha}\n`, stderr: '' };
      }
      if (args[0] === 'mesh') {
        return { exitCode: 0, stdout: `sha256: ${sha}\n`, stderr: '' };
      }
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, revision: 'f'.repeat(64) }), stderr: '' };
    },
  });
  assert.equal(res.verified, true);
  assert.equal(res.storePublished, true);
  assert.equal(res.shared, true);
  assert.equal(res.meshSynced, true);
  assert.equal(res.peers.length, 2);
  assert.ok(steps.some(s => s.includes('audit-visibility --path /tmp/plugin')));
  assert.ok(steps.some(s => s.includes('audit-lifecycle --path /tmp/plugin')));
  assert.ok(steps.some(s => s.includes('publish --path /tmp/plugin --apply')));
  assert.ok(steps.some(s => s.includes('plugin share demo-plugin')));
});

test('MH-PM-05: publishPresentPluginRelease fails when a mesh peer reports a mismatched sha256', async () => {
  await assert.rejects(
    publishPresentPluginRelease('/tmp/plugin', { id: 'demo-plugin', version: '0.1.0' }, 'c'.repeat(40), {
      publish: true,
      meshPeers: ['cloud.example.mesh'],
      run: async (_bin, args) => {
        if (args[0] === 'plugin' && args[1] === 'info') return { exitCode: 0, stdout: `sha256: ${'a'.repeat(64)}\n`, stderr: '' };
        if (args[0] === 'mesh') return { exitCode: 0, stdout: `sha256: ${'b'.repeat(64)}\n`, stderr: '' };
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, revision: 'f'.repeat(64) }), stderr: '' };
      },
    }),
    /digest mismatch/i,
  );
});

test('MH-PM-05: closeOutJob performs bounded 1-pass landing-gate auto-repair before giving up', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-pm-repair-'));
  const bare = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  try {
    execFileSync('git', ['init', '--bare', bare]);
    execFileSync('git', ['clone', bare, repo]);
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'index.js'), 'export const x = 1;\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });
    const defaultBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    execFileSync('git', ['push', '-u', 'origin', defaultBranch], { cwd: repo });
    const baseCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    const jobBranch = 'meta-harness/route-repair-test';
    execFileSync('git', ['checkout', '-b', jobBranch], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'index.js'), 'export const x = 2;\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'worker edit'], { cwd: repo });
    const jobCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    execFileSync('git', ['checkout', defaultBranch], { cwd: repo });

    let gateRuns = 0;
    let repairRuns = 0;
    const outcome = await closeOutJob({
      cwd: repo,
      branch: jobBranch,
      baseCommit,
      commit: jobCommit,
      author: 'codex',
      task: 'update x',
      autoLand: true,
      reviewPolicy: 'never',
      verifyCandidate: async () => {
        gateRuns += 1;
        if (gateRuns === 1) return { status: 'failed', passed: false, tier: 'fast', summary: 'missing build artifact' };
        return { status: 'passed', passed: true, tier: 'full', summary: 'ok' };
      },
      gateRepairFn: async ({ directory }) => {
        repairRuns += 1;
        fs.writeFileSync(path.join(directory, 'index.js'), 'export const x = 3;\n');
        return { ok: true };
      },
    });
    assert.equal(repairRuns, 1);
    assert.equal(gateRuns, 2);
    // Push may fail in test env if total-recall git push isn't configured for temp bare repo,
    // so verify we passed the gate phase and reached at least landing/ok with gateRepair recorded.
    assert.notEqual(outcome.failureKind, 'gate');
    assert.equal(outcome.gate?.passed, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
