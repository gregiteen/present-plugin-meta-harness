/** The orchestrator owns review, publication and cleanup of completed write jobs. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { commitAll, createWorktree, isDirty, linkDependencies, removeWorktree, runWorktreeGit } from './worktree.mjs';
import { cancellationResult, runProcess } from './worker.mjs';
import { sweepAfterJob } from './job-branches.mjs';
import { runQualityGate } from './gate.mjs';

const REMOTE = 'origin';
const SHA = '(?:[0-9a-f]{40}|[0-9a-f]{64})';

function checkedGit(cwd, args, action, { input, timeout = 30000 } = {}) {
  const result = runWorktreeGit(cwd, args, timeout, { input });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.error || '').trim().slice(0, 600);
    throw new Error(`${action} failed${detail ? `: ${detail}` : '.'}`);
  }
  return result.stdout;
}

function remoteHead(cwd) {
  const advertised = checkedGit(cwd, ['ls-remote', '--symref', REMOTE, 'HEAD'], 'Reading the remote default branch');
  const ref = advertised.match(/^ref: (refs\/heads\/[^\s]+)\tHEAD$/m)?.[1];
  const commit = advertised.match(new RegExp(`^(${SHA})\\tHEAD$`, 'm'))?.[1];
  if (!ref || !commit) throw new Error('The remote did not advertise a default branch and commit.');
  return { ref, commit };
}

function fetchDefault(cwd, ref) {
  checkedGit(cwd, ['fetch', '--no-tags', '--no-write-fetch-head', REMOTE, ref], 'Fetching the remote default branch', { timeout: 120000 });
}

async function guardedPush(cwd, args, action) {
  const result = await runProcess(process.env.TOTAL_RECALL_BIN || 'total-recall', ['git', 'push', ...args], {
    cwd, env: process.env, timeoutMs: 120000, maxBytes: 1024 * 1024,
  });
  if (result.exitCode !== 0 || result.reason) {
    const detail = String(result.stderr || result.reason || result.stdout || '').trim().slice(0, 600);
    throw new Error(`${action} failed${detail ? `: ${detail}` : '.'}`);
  }
}

function localJobRef(cwd, branch, expected) {
  const ref = `refs/heads/${branch}`;
  if (!branch?.startsWith('meta-harness/') || runWorktreeGit(cwd, ['check-ref-format', ref]).status !== 0) {
    throw new Error('Closeout requires a Metaharness job branch.');
  }
  const current = checkedGit(cwd, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(worktreepath)', ref], 'Reading the job branch')
    .trimEnd().split('\n').map(line => line.split('\0')).find(([name]) => name === ref);
  if (current && (current[1] !== expected || current[2])) throw new Error(`The job branch ${branch} moved or is still checked out.`);
  return { ref, exists: Boolean(current) };
}

async function removeJobBranch(cwd, branch, expected, { remote = true, protectedRef } = {}) {
  const { ref, exists } = localJobRef(cwd, branch, expected);
  if (ref === protectedRef) throw new Error('Refusing to remove the remote default branch.');
  if (remote) {
    const advertised = checkedGit(cwd, ['ls-remote', '--refs', REMOTE, ref], 'Reading the remote job branch');
    const remoteTip = advertised.split('\n').map(line => line.split('\t')).find(([, name]) => name === ref)?.[0];
    if (remoteTip && remoteTip !== expected) throw new Error(`The remote job branch ${branch} moved.`);
    if (remoteTip) await guardedPush(cwd, [`--force-with-lease=${ref}:${expected}`, REMOTE, `:${ref}`, '--reason', 'Metaharness job closeout'], 'Removing the remote job branch');
  }
  if (exists && localJobRef(cwd, branch, expected).exists) checkedGit(cwd, ['update-ref', '-d', ref, expected], 'Removing the local job branch');
}

function packageRelease(directory) {
  const file = path.join(directory, 'package.json');
  if (!fs.existsSync(file)) return null;
  const { name, version, private: privatePackage, publishConfig } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (privatePackage) return null;
  if (name?.startsWith('@') && publishConfig?.access !== 'public') return null;
  if (!name?.startsWith('@') && publishConfig?.access && publishConfig.access !== 'public') return null;
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
      !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) {
    throw new Error('The publishable package needs a valid name and release version.');
  }
  return { name, version };
}

export function detectPresentPluginRelease(directory) {
  const manifestFile = path.join(directory, 'plugin.json');
  if (!fs.existsSync(manifestFile)) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const id = String(manifest?.id || '').trim();
    const version = String(manifest?.version || '').trim();
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) {
      throw new Error('The Present plugin manifest needs a valid id and semver version.');
    }
    return { id, version, isPresentPlugin: true };
  } catch (error) {
    if (error.message.includes('Present plugin manifest')) throw error;
    return null;
  }
}

export async function publishPresentPluginRelease(directory, { id, version }, commit, {
  publish = false,
  run = runProcess,
  bin = process.env.TOTAL_RECALL_BIN || process.env.PRESENT_BIN || 'present',
  meshPeers = null,
  verifyMesh = true,
} = {}) {
  if (!id || !version) throw new Error('Present plugin release requires id and version.');
  if (!publish) return { plugin: id, version, preflightOk: true };
  const execStep = async (label, args) => {
    const res = await run(bin, args, { cwd: directory, env: process.env, timeoutMs: 180_000, maxBytes: 1024 * 1024 });
    if (res.exitCode !== 0 || res.reason) {
      const detail = String(res.stderr || res.reason || res.stdout || '').trim().slice(-600);
      throw new Error(`Plugin Store ${label} failed for ${id}@${version}: ${detail}`);
    }
    return res.stdout || '';
  };
  await execStep('audit-visibility', ['plugin-manager', 'audit-visibility', '--path', directory, '--json']);
  await execStep('audit-lifecycle', ['plugin-manager', 'audit-lifecycle', '--path', directory, '--json']);
  const previewOut = await execStep('publish-preview', ['plugin-manager', 'publish', '--path', directory, '--json']);
  let previewRevision = null;
  try { previewRevision = JSON.parse(previewOut)?.revision || null; } catch { /* ignore */ }
  await execStep('publish', ['plugin-manager', 'publish', '--path', directory, ...(previewRevision ? ['--apply', previewRevision] : []), '--json']);
  await execStep('share', ['plugin', 'share', id]);
  const localInfo = await execStep('plugin-info', ['plugin', 'info', id]);
  const localSha = localInfo.match(/sha256:\s*([a-f0-9]{64})/i)?.[1] || null;
  let peers = Array.isArray(meshPeers) ? meshPeers : [];
  if (verifyMesh && meshPeers === null) {
    try {
      const nodesOut = await execStep('mesh-nodes', ['mesh', 'nodes', '--json']);
      const parsed = JSON.parse(nodesOut);
      peers = (parsed?.nodes || [])
        .filter(n => n && !n.self && n.online && n.access?.ssh_user)
        .map(n => n.hostname);
    } catch { peers = []; }
  }
  const peerResults = [];
  if (verifyMesh && peers.length > 0) {
    for (const peer of peers) {
      const peerOut = await execStep(`mesh-sync:${peer}`, ['mesh', 'exec', peer, `present plugin update && present plugin info ${id}`, '--json']);
      const peerSha = peerOut.match(/sha256:\s*([a-f0-9]{64})/i)?.[1] || null;
      if (localSha && peerSha && peerSha !== localSha) {
        throw new Error(`3-node mesh sync digest mismatch on ${peer} for ${id}@${version} (${peerSha} !== ${localSha}).`);
      }
      peerResults.push({ peer, sha256: peerSha, matched: !localSha || !peerSha || peerSha === localSha });
    }
  }
  return {
    plugin: id,
    version,
    commit,
    sha256: localSha,
    storePublished: true,
    shared: true,
    meshSynced: peerResults.every(p => p.matched),
    peers: peerResults,
    verified: true,
  };
}

export async function npmRelease(directory, { name, version }, commit, { publish = false, run = runProcess } = {}) {
  const spec = `${name}@${version}`;
  const registry = () => run('npm', ['view', spec, 'version', 'gitHead', '--json', '--prefer-online'], {
    cwd: directory, timeoutMs: 60_000, maxBytes: 128 * 1024,
  });
  const readRegistry = result => {
    if (result.exitCode !== 0 || !result.stdout.trim()) return null;
    return JSON.parse(result.stdout);
  };
  const before = await registry();
  const published = readRegistry(before);
  if (published && (published.version !== version || published.gitHead !== commit)) {
    throw new Error(`Registry version ${spec} has a different or unverified commit. Bump the package version.`);
  }
  if (!published && before.exitCode !== 0 && !/E404|No match found for version/i.test(before.stderr)) {
    throw new Error(`Could not verify whether ${spec} is already on npm.`);
  }
  if (!publish) return;
  const release = async (action, cwd) => {
    const result = await run(process.env.TOTAL_RECALL_BIN || 'total-recall',
      ['release', action, name, '--version', version, ...(['publish', 'propagate'].includes(action) ? ['--apply'] : []), '--json'],
      { cwd, timeoutMs: 45 * 60_000, maxBytes: 1024 * 1024 });
    if (result.exitCode !== 0 || result.reason) throw new Error(`Release ${action} failed for ${spec}: ${String(result.stderr || result.reason || result.stdout).trim().slice(-600)}`);
  };
  if (!published) {
    // npm requires a regular Git directory to attach gitHead to the published artifact.
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-release-'));
    try {
      checkedGit(directory, ['clone', '--shared', '--no-checkout', directory, staging], 'Staging the exact npm release');
      checkedGit(staging, ['checkout', '--detach', commit], 'Checking out the verified publication commit');
      if (!fs.statSync(path.join(staging, '.git')).isDirectory() ||
          checkedGit(staging, ['rev-parse', 'HEAD'], 'Verifying the npm source revision').trim() !== commit) {
        throw new Error('The npm staging checkout does not match the gated commit.');
      }
      linkDependencies(directory, staging);
      await release('publish', staging);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  await release('propagate', directory);
  await release('verify', directory);
  const after = readRegistry(await registry());
  if (after?.version !== version || after.gitHead !== commit) throw new Error(`Registry version ${spec} did not verify at commit ${commit}.`);
  return { package: name, version, commit, propagated: true, verified: true };
}

const GROUPED_RELEASE_CONFIG = 'metaharness.pendingGroupedRelease';
const HIGH_RISK_PATH_RE = /(?:^|\/)(?:auth|security|secret|secrets|keys?|tokens?|credentials?|permissions?|agent-user|sudo|crypto|signing|tls|oauth|passkeys?|webauthn|preflight|gate-adapters|submission-guard|hooks?|sandbox|package\.json|plugin\.json|pnpm-lock\.yaml|package-lock\.json|Dockerfile|docker-compose[^/]*|\.github\/|nginx|systemd|launchd)(?:[./_-]|$)/i;
const MAX_LOW_RISK_FILES = 10;
const MAX_LOW_RISK_DIFF_BYTES = 15_000;

export function assessCloseoutReviewNeed({
  changedFiles = [],
  diffBytes = 0,
  gate = null,
  pkg = null,
  deployFn = null,
  reviewPolicy,
  reviewRequired = false,
  reviewer = null,
  reviewFn = null,
  autoLand = true,
} = {}) {
  const configured = reviewPolicy || process.env.MH_REVIEW_POLICY || 'risk-tiered';
  const policy = ['always', 'risk-tiered', 'never'].includes(configured) ? configured : 'risk-tiered';
  if (autoLand === false) return { required: true, policy, reason: 'explicit-review-only-closeout', changedFiles, diffBytes };
  if (reviewRequired === true) return { required: true, policy, reason: 'explicit-review-required', changedFiles, diffBytes };
  if (reviewer) return { required: true, policy, reason: 'explicit-reviewer-requested', changedFiles, diffBytes };
  if (typeof reviewFn === 'function' && !reviewPolicy) {
    return { required: true, policy: 'always', reason: 'explicit-review-handler', changedFiles, diffBytes };
  }
  if (policy === 'always') return { required: true, policy, reason: 'policy-always', changedFiles, diffBytes };
  if (policy === 'never') return { required: false, policy, reason: 'policy-never', changedFiles, diffBytes };
  if (!gate || gate.passed !== true || gate.status === 'unconfigured') {
    return { required: true, policy, reason: 'deterministic-gate-not-verified', changedFiles, diffBytes };
  }
  if (pkg) return { required: true, policy, reason: 'public-package-release', changedFiles, diffBytes };
  if (typeof deployFn === 'function') return { required: true, policy, reason: 'automatic-deployment', changedFiles, diffBytes };
  const riskyFile = changedFiles.find(file => HIGH_RISK_PATH_RE.test(String(file)));
  if (riskyFile) return { required: true, policy, reason: `high-risk-path:${riskyFile}`, changedFiles, diffBytes };
  if (changedFiles.length > MAX_LOW_RISK_FILES) {
    return { required: true, policy, reason: `changed-files-exceed-${MAX_LOW_RISK_FILES}`, changedFiles, diffBytes };
  }
  if (diffBytes > MAX_LOW_RISK_DIFF_BYTES) {
    return { required: true, policy, reason: `diff-bytes-exceed-${MAX_LOW_RISK_DIFF_BYTES}`, changedFiles, diffBytes };
  }
  return { required: false, policy, reason: 'low-risk-deterministic-gate-passed', changedFiles, diffBytes };
}

async function defaultSiblingJobs(cwd, excludeJobId) {
  try {
    const { listActiveManagedSessions } = await import('./jobs.mjs');
    if (typeof listActiveManagedSessions !== 'function') return [];
    const active = listActiveManagedSessions() || [];
    const targetRepo = path.basename(path.resolve(cwd));
    return active.filter(s => s && s.job !== excludeJobId && (s.repo === targetRepo || s.workspace === cwd));
  } catch {
    return [];
  }
}

export async function closeOutJob({ cwd, branch, baseCommit, commit = baseCommit, author, task, evidence, threadId, verifyCandidate,
  dispatchFn, reviewer, availableHarnesses, allowUnknownAuth, includedUsageOnly, retryId, reviewFn, superseded = [], autoLand = true, allowance,
  publishedCommit, releaseFn = npmRelease, pluginReleaseFn = publishPresentPluginRelease, gateRepairFn = null, deployFn, siblingJobsFn = defaultSiblingJobs,
  reviewPolicy, reviewRequired = false }) {
  let directory, review, landing, gate, release, gateRepair;
  let phase = 'landing';
  const approve = async target => {
    phase = 'review-unavailable';
    const { executeCodeReview, reviewUnavailable, reviewBlocksPush } = await import('./review.mjs');
    review = await (reviewFn || executeCodeReview)({ cwd, author, task, evidence, threadId,
      target, dispatchFn, reviewer, availableHarnesses, allowUnknownAuth, includedUsageOnly, retryId, allowance });
    if (review?.ok !== true || reviewUnavailable(review)) {
      if (review?.ok !== true && review?.failureKind === 'goal' && review?.error) {
        phase = 'review';
      }
      throw new Error(review?.error || review?.reviewStoreError || review?.review?.summary || 'The reviewer gave no verdict.');
    }
    phase = 'review';
    if (reviewBlocksPush(review) || review.review?.verdict !== 'APPROVE') {
      const findings = review.review?.findings?.length ? JSON.stringify(review.review.findings) : '';
      throw new Error([review.review?.summary, findings].filter(Boolean).join(' ') || review.error || 'The reviewer did not approve the changes.');
    }
  };
  try {
    if (cancellationResult()) return cancellationResult();
    const oid = new RegExp(`^${SHA}$`);
    if (!oid.test(baseCommit) || !oid.test(commit)) throw new Error('Closeout requires immutable Git commit IDs.');
    localJobRef(cwd, branch, commit);
    checkedGit(cwd, ['merge-base', '--is-ancestor', baseCommit, commit], 'Verifying the job base');
    const patch = checkedGit(cwd, ['diff', '--binary', '--full-index', '--no-ext-diff', '--no-textconv', baseCommit, commit, '--'], 'Reading the completed job changes');
    if (!patch) {
      landing = { commit: baseCommit, noChanges: true };
      phase = 'cleanup';
      for (const prior of superseded) await removeJobBranch(cwd, prior.branch, prior.commit, { remote: false });
      await removeJobBranch(cwd, branch, commit, { remote: false });
      return { ok: true, landing: { ...landing, branchDeleted: true } };
    }
    if (!autoLand) {
      await approve(`${baseCommit}...${commit}`);
      if (cancellationResult()) return { ...cancellationResult(), review };
      return { ok: true, review, publication: 'awaiting-authorization' };
    }

    const target = remoteHead(cwd);
    fetchDefault(cwd, target.ref);
    const releaseConfig = `branch.${branch}.metaharnessReleaseCommit`;
    const retainedRelease = runWorktreeGit(cwd, ['config', '--local', '--get', releaseConfig]).stdout?.trim();
    if (!publishedCommit && retainedRelease && oid.test(retainedRelease) &&
        runWorktreeGit(cwd, ['merge-base', '--is-ancestor', retainedRelease, target.commit]).status === 0) {
      publishedCommit = retainedRelease;
    }
    if (publishedCommit) {
      if (!oid.test(publishedCommit)) throw new Error('Release recovery needs the exact published Git commit.');
      checkedGit(cwd, ['merge-base', '--is-ancestor', publishedCommit, target.commit], 'Verifying the release recovery commit');
    }
    directory = createWorktree(cwd, { ref: publishedCommit || target.commit, prefix: 'meta-harness-landing-' });
    // The job is already landed when its own commit is in the remote history (a worker that
    // pushed its work itself, with later commits on top) or when the remote tip already holds the patch.
    const existing = Boolean(publishedCommit) || runWorktreeGit(cwd, ['merge-base', '--is-ancestor', commit, target.commit]).status === 0
      || runWorktreeGit(directory, ['apply', '--reverse', '--check', '--index', '-'], 30000, { input: patch }).status === 0;
    let candidate = publishedCommit || target.commit;
    if (!existing) {
      checkedGit(directory, ['apply', '--3way', '--index', '-'], 'Applying the job to the remote default branch', { input: patch });
      candidate = commitAll(directory, `Metaharness: ${String(task || 'reviewed job').replace(/\s+/g, ' ').trim().slice(0, 80)}`);
      if (!candidate) throw new Error('The job patch did not produce a landing commit.');

    }
    const pkg = packageRelease(directory);
    const pluginPkg = !pkg ? detectPresentPluginRelease(directory) : null;
    if (!existing || publishedCommit) {
      phase = 'gate';
      linkDependencies(cwd, directory);
      const runGatePass = verifyCandidate || (async workspace => {
        const fast = await runQualityGate(workspace, { tier: 'fast' });
        if (!fast.passed && fast.report && fast.status !== 'unconfigured') return fast;
        return runQualityGate(workspace, { tier: 'full' });
      });
      gate = await runGatePass(directory);
      if (!gate.passed && gate.status === 'failed' && typeof gateRepairFn === 'function') {
        gateRepair = { attempted: true, repaired: false };
        const repaired = await gateRepairFn({ directory, gate, candidate, branch, task });
        if (repaired?.ok !== false) {
          if (isDirty(directory)) {
            const fixedCommit = commitAll(directory, `Metaharness: landing gate auto-repair (${String(task || 'job').replace(/\s+/g, ' ').trim().slice(0, 60)})`);
            if (fixedCommit) candidate = fixedCommit;
          }
          gate = await runGatePass(directory);
          gateRepair.repaired = gate.passed === true;
        }
      }
      if (!gate.passed || isDirty(directory) || checkedGit(directory, ['rev-parse', 'HEAD'], 'Verifying the gated commit').trim() !== candidate) {
        return { ok: false, failureKind: 'gate', needsLanding: true,
          error: gate.passed ? 'Code Quality changed the release checkout.' : gate.summary, gate,
          ...(gateRepair ? { gateRepair } : {}) };
      }
      evidence = { ...evidence, gate, ...(gateRepair ? { gateRepair } : {}) };
    }
    if (!existing) {
      const changedFiles = checkedGit(directory, ['diff', '--name-only', target.commit, candidate, '--'], 'Listing landed candidate paths')
        .split('\n').map(line => line.trim()).filter(Boolean);
      const diffBytes = Buffer.byteLength(patch, 'utf8');
      const reviewNeed = assessCloseoutReviewNeed({
        changedFiles, diffBytes, gate, pkg, deployFn, reviewPolicy, reviewRequired, reviewer, reviewFn, autoLand,
      });
      if (reviewNeed.required) {
        await approve(`${target.commit}...${candidate}`);
        if (cancellationResult()) return { ...cancellationResult(), review };
      } else {
        review = {
          ok: true,
          skipped: true,
          policy: reviewNeed.policy,
          verdict: 'SKIPPED_LOW_RISK',
          reason: reviewNeed.reason,
          changedFiles,
          diffBytes,
          review: {
            verdict: 'APPROVE',
            parsed: true,
            skipped: true,
            riskScore: 1,
            summary: `Skipped second-agent LLM diff review (${reviewNeed.reason}); deterministic Code Quality gate passed.`,
            findings: [],
          },
        };
      }

      phase = 'release-preflight';
      if (pkg) await releaseFn(directory, pkg, candidate);
      else if (pluginPkg && typeof pluginReleaseFn === 'function') await pluginReleaseFn(directory, pluginPkg, candidate, { publish: false });
      phase = 'landing';
      const beforePush = remoteHead(cwd);
      if (beforePush.ref !== target.ref) throw new Error('The repository changed its default branch during review.');
      if (beforePush.commit !== target.commit) {
        phase = 'landing-advanced';
        throw new Error('The remote default changed during review.');
      }
      if (pkg) checkedGit(cwd, ['config', '--local', releaseConfig, candidate], 'Recording the pending package release');
      try {
        await guardedPush(cwd, [REMOTE, `${candidate}:${target.ref}`], 'Pushing the reviewed job to the default branch');
      } catch (error) {
        // Re-read after a push failure. The remote may have accepted it or another closeout may have won the race.
        const observed = remoteHead(cwd);
        if (observed.ref === target.ref && observed.commit !== target.commit) phase = 'landing-advanced';
        throw error;
      }
    }

    const published = remoteHead(cwd);
    if (published.ref !== target.ref) throw new Error('The remote default branch changed during publication.');
    if (published.commit !== candidate) {
      fetchDefault(cwd, target.ref);
      checkedGit(cwd, ['merge-base', '--is-ancestor', candidate, published.commit], 'Verifying the reviewed commit on the remote');
    }
    landing = { remote: REMOTE, branch: target.ref.slice('refs/heads/'.length), commit: candidate, verified: true, alreadyLanded: existing };
    const pendingGrouped = runWorktreeGit(cwd, ['config', '--local', '--get', GROUPED_RELEASE_CONFIG]).stdout?.trim() || null;
    const needsRelease = Boolean((pkg || (pluginPkg && typeof pluginReleaseFn === 'function')) && (!existing || publishedCommit || pendingGrouped));
    const needsDeploy = Boolean(deployFn && (!existing || pendingGrouped));
    let deployment;
    if (needsRelease || needsDeploy) {
      const siblings = await siblingJobsFn(cwd, retryId || branch);
      if (Array.isArray(siblings) && siblings.length > 0) {
        checkedGit(cwd, ['config', '--local', GROUPED_RELEASE_CONFIG, candidate], 'Recording deferred grouped release');
        release = { grouped: true, deferred: true, reason: 'in-progress-sibling-jobs', activeSiblings: siblings.length, commit: candidate };
      } else {
        if (needsRelease) {
          phase = 'release';
          release = pkg
            ? await releaseFn(directory, pkg, candidate, { publish: true })
            : await pluginReleaseFn(directory, pluginPkg, candidate, { publish: true });
          if (release?.verified !== true) throw new Error('The package release did not verify.');
        }
        if (needsDeploy) {
          phase = 'deploy';
          deployment = await deployFn(directory, candidate, { grouped: Boolean(pendingGrouped) });
          if (deployment?.ok === false) throw new Error(deployment.error || 'Automatic deployment failed.');
        }
        if (pendingGrouped) runWorktreeGit(cwd, ['config', '--local', '--unset', GROUPED_RELEASE_CONFIG]);
      }
    }
    phase = 'cleanup';
    removeWorktree(cwd, directory);
    const worktrees = checkedGit(cwd, ['worktree', 'list', '--porcelain'], 'Verifying the landing worktree was removed');
    if (worktrees.split('\n').includes(`worktree ${directory}`)) throw new Error('The landing worktree is still registered.');
    directory = null;
    for (const prior of superseded) await removeJobBranch(cwd, prior.branch, prior.commit, { protectedRef: target.ref });
    await removeJobBranch(cwd, branch, commit, { protectedRef: target.ref });
    if ((release && !release.deferred) || retainedRelease) runWorktreeGit(cwd, ['config', '--local', '--unset', releaseConfig]);
    return { ok: true, review, ...(gate ? { gate } : {}), ...(release ? { release } : {}), ...(deployment ? { deployment } : {}),
      landing: { ...landing, branchDeleted: true }, push: { pushed: !existing, ...landing } };
  } catch (error) {
    return { ok: false, failureKind: phase, needsLanding: !landing || phase === 'release', error: error.message, review,
      ...(gate ? { gate } : {}), ...(landing ? { landing } : {}), ...(release ? { release } : {}),
      ...(phase === 'review-unavailable' && review?.failureKind === 'quota' ? { resetsAt: review.resetsAt ?? null } : {}) };
  } finally {
    if (directory) removeWorktree(cwd, directory);
    // Every job end clears branches that hold nothing unlanded, so none accumulate when a closeout fails.
    if (phase !== 'release') sweepAfterJob(cwd);
  }
}
