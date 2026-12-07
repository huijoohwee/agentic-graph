import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { resolve, relative } from 'node:path'

const SHA_PATTERN = /^[0-9a-f]{40}$/
const sha256 = value => createHash('sha256').update(value).digest('hex')

export function captureBrowserWorktreeCandidate(directory) {
  const root = realpathSync(directory)
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024 })
  assert.equal(realpathSync(git('rev-parse', '--show-toplevel').toString().trim()), root, 'Candidate must be a repository root')
  const metadata = () => ({
    head: git('rev-parse', 'HEAD').toString().trim(),
    headTree: git('rev-parse', 'HEAD^{tree}').toString().trim(),
    branch: git('branch', '--show-current').toString().trim(),
    index: git('ls-files', '--stage', '-z').toString(),
    flags: git('ls-files', '-v', '-z').toString(),
    untracked: git('ls-files', '--others', '--exclude-standard', '-z').toString(),
    status: git('status', '--porcelain=v1', '--untracked-files=all', '-z').toString(),
  })
  const before = metadata()
  assert.match(before.head, SHA_PATTERN)
  assert.match(before.headTree, SHA_PATTERN)
  for (const flag of before.flags.split('\0').filter(Boolean)) {
    assert.equal(flag[0], 'H', 'Candidate cannot hide paths with index flags or contain unresolved entries')
  }
  const tracked = before.index.split('\0').filter(Boolean).map(entry => {
    const match = entry.match(/^(100644|100755|120000) [a-f0-9]{40} 0\t(.+)$/s)
    assert.ok(match, 'Candidate requires resolved files; submodules are not supported')
    return match[2]
  })
  const untracked = before.untracked.split('\0').filter(Boolean)
  const paths = new Set([...tracked, ...untracked])
  const hash = createHash('sha256')
  hash.update(JSON.stringify(['agentic-graph/browser-worktree-candidate/v1', before]) + '\n')
  for (const name of [...paths].sort()) {
    const path = resolve(root, name), rel = relative(root, path)
    assert.ok(rel && !rel.startsWith('..') && !rel.startsWith('/'), 'Candidate path escapes its root')
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) { hash.update(JSON.stringify([name, 'missing']) + '\n'); continue }
    if (info.isSymbolicLink()) {
      const target = readlinkSync(path)
      const resolvedTarget = relative(root, resolve(path, '..', target))
      assert.ok(resolvedTarget && !resolvedTarget.startsWith('..') && !resolvedTarget.startsWith('/'), 'Candidate symlink escapes its root')
      const actualTarget = relative(root, realpathSync(path))
      assert.ok(actualTarget && !actualTarget.startsWith('..') && !actualTarget.startsWith('/'), 'Candidate symlink resolves outside its root')
      assert.ok(paths.has(actualTarget), 'Candidate symlink target must be a captured file')
      hash.update(JSON.stringify([name, 'symlink', target, actualTarget]) + '\n')
    } else {
      assert.ok(info.isFile(), 'Candidate contains an unsupported file type')
      const resolvedPath = relative(root, realpathSync(path))
      assert.ok(resolvedPath && !resolvedPath.startsWith('..') && !resolvedPath.startsWith('/'), 'Candidate file resolves outside its root')
      hash.update(JSON.stringify([name, info.mode & 0o111 ? '100755' : '100644', sha256(readFileSync(path))]) + '\n')
    }
  }
  assert.deepEqual(metadata(), before, 'Candidate metadata changed during capture')
  return Object.freeze({
    schema: 'agentic-graph/browser-worktree-candidate/v1', root, head: before.head, headTree: before.headTree,
    branch: before.branch, sourceDigest: hash.digest('hex'), indexDigest: sha256(before.index),
    dirty: Boolean(before.status), trackedPathCount: tracked.length, untrackedPathCount: untracked.length,
  })
}

export function assertBrowserWorktreeCandidateUnchanged(expected) {
  const actual = captureBrowserWorktreeCandidate(expected.root)
  assert.deepEqual(actual, expected, 'Browser proof source candidate changed')
  return actual
}

export function assertMissionBrowserVerifierBaseline(candidateRoot, toolingRoot, revision) {
  assert.match(revision, SHA_PATTERN)
  const git = (...args) => execFileSync('git', ['-C', toolingRoot, ...args], { maxBuffer: 64 * 1024 * 1024 })
  const verifier = 'canvas/scripts/verify_agent_mission_browser_smoke.mjs'
  const paths = git('ls-tree', '-r', '--name-only', '-z', revision, '--', verifier, 'canvas/scripts/lib').toString().split('\0').filter(Boolean)
  assert.ok(paths.includes(verifier) && paths.length > 1, 'Committed mission verifier and helpers are required')
  for (const name of paths) {
    const expected = git('show', `${revision}:${name}`)
    assert.ok(readFileSync(resolve(candidateRoot, name)).equals(expected), `Candidate verifier differs from committed baseline: ${name}`)
    // The new fingerprint helper belongs to the separately bound proof tooling, not the browser assertions.
    if (name !== 'canvas/scripts/lib/exact-browser-smoke-source.mjs') {
      assert.ok(readFileSync(resolve(toolingRoot, name)).equals(expected), `Proof verifier differs from committed baseline: ${name}`)
    }
  }
  return Object.freeze({ revision, pathCount: paths.length })
}

function environmentKey(prefix, suffix) {
  return `${prefix}_${suffix}`
}

export function publishExactBrowserSmokeSource(prefix, environment = process.env) {
  environment[environmentKey(prefix, 'EXPECTED_HEAD')] = execFileSync(
    'git',
    ['rev-parse', 'HEAD'],
    { encoding: 'utf8' },
  ).trim()
  environment[environmentKey(prefix, 'EXPECTED_BRANCH')] = execFileSync(
    'git',
    ['branch', '--show-current'],
    { encoding: 'utf8' },
  ).trim()
  environment[environmentKey(prefix, 'EXPECTED_MAIN')] = execFileSync(
    'git',
    ['rev-parse', 'refs/remotes/origin/main'],
    { encoding: 'utf8' },
  ).trim()
}

export function readExactBrowserSmokeSource(prefix, environment = process.env) {
  const sourceRevision = String(environment[environmentKey(prefix, 'EXPECTED_HEAD')] || '').trim()
  const sourceBranch = String(environment[environmentKey(prefix, 'EXPECTED_BRANCH')] || '').trim()
  const mainRevision = String(environment[environmentKey(prefix, 'EXPECTED_MAIN')] || '').trim()
  assert.match(sourceRevision, SHA_PATTERN, 'smoke requires the runner-owned exact source revision')
  assert.match(mainRevision, SHA_PATTERN, 'smoke requires the exact origin/main revision')
  if (sourceBranch) {
    assert.match(sourceBranch, /^agent\/[^/]+\/[^/]+$/, 'smoke task branch must be runner-owned')
  } else {
    assert.equal(sourceRevision, mainRevision, 'detached smoke must run from exact origin/main')
  }
  return Object.freeze({
    sourceRevision,
    sourceBranch: sourceBranch || null,
    sourceState: sourceBranch ? 'task-branch' : 'detached-main',
    mainRevision,
  })
}
