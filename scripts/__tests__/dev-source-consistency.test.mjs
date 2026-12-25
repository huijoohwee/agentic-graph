import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { readContract, repoRoot } from '../collaboration-contract.mjs'
import { checkDevSourceConsistency, evaluateDevSourceConsistency, readDeclaredPinnedRef, resolveDevSourceMode } from '../dev-source-consistency.mjs'

const SHA_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const SHA_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const SHA_PIN = 'dddddddddddddddddddddddddddddddddddddddd'
const CANONICAL_ROOT = '/workspace/agentic-graph'

const sourceStates = ({ application = {}, docs = {} } = {}) => [
  {
    id: 'agentic-graph',
    root: CANONICAL_ROOT,
    canonicalRoot: CANONICAL_ROOT,
    canonicalOwnerPath: CANONICAL_ROOT,
    branch: 'main',
    headSha: SHA_A,
    canonicalSha: SHA_A,
    status: '',
    worktreeCount: 1,
    ...application,
  },
  {
    id: 'agentic-canvas-os-docs',
    root: '/workspace/agentic-os',
    canonicalRoot: '/workspace/agentic-os',
    canonicalOwnerPath: '/workspace/agentic-os',
    branch: 'main',
    headSha: SHA_A,
    canonicalSha: SHA_A,
    status: '',
    worktreeCount: 1,
    ...docs,
  },
]

test('canonical Dev source accepts clean application and docs checkouts at fetched origin main SHAs', async () => {
  const contract = await readContract()
  const result = evaluateDevSourceConsistency(sourceStates(), contract, 'canonical')

  assert.equal(result.canonical, true)
  assert.match(result.message, /agentic-graph=origin\/main@aaaaaaaaaaaa/)
  assert.match(result.message, /agentic-canvas-os-docs=origin\/main@aaaaaaaaaaaa/)
})

test('canonical Dev source accepts the declared docs pin when it is an ancestor of fetched origin main', async () => {
  const contract = await readContract()
  const result = evaluateDevSourceConsistency(sourceStates({
    docs: { headSha: SHA_PIN, pinnedRef: SHA_PIN, pinnedRefIsAncestor: true },
  }), contract, 'canonical')

  assert.equal(result.canonical, true)
  assert.match(result.message, /agentic-graph=origin\/main@aaaaaaaaaaaa/)
  assert.match(result.message, /agentic-canvas-os-docs=pin@dddddddddddd \(ancestor of origin\/main@aaaaaaaaaaaa\)/)
})

test('canonical Dev source rejects a declared docs pin that is not an ancestor of fetched origin main', async () => {
  const contract = await readContract()
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    docs: { headSha: SHA_PIN, pinnedRef: SHA_PIN, pinnedRefIsAncestor: false },
  }), contract, 'canonical'), /agentic-canvas-os-docs canonical Dev source mismatch/)
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    docs: { headSha: SHA_B, pinnedRef: SHA_PIN, pinnedRefIsAncestor: true },
  }), contract, 'canonical'), /agentic-canvas-os-docs canonical Dev source mismatch/)
})

test('the application source is never relaxed to a pin', async () => {
  const contract = await readContract()
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    application: { headSha: SHA_PIN, pinnedRef: SHA_PIN, pinnedRefIsAncestor: true },
  }), contract, 'canonical'), /agentic-graph canonical Dev source mismatch/)
})

test('declared pins are read conservatively from the contract-named frontmatter file', async () => {
  const source = { id: 'agentic-canvas-os-docs', pinned_ref_allowed: true, pinned_ref_frontmatter: 'docs/runtime-readiness-contract.md' }
  const document = ref => `---\ndocs_dependency:\n  ref: "${ref}"\n---\nbody\n`
  assert.equal(await readDeclaredPinnedRef(source, { readFile: async () => document(SHA_PIN) }), SHA_PIN)
  assert.equal(await readDeclaredPinnedRef(source, { readFile: async () => document('not-a-sha') }), null)
  assert.equal(await readDeclaredPinnedRef(source, { readFile: async () => 'no frontmatter' }), null)
  assert.equal(await readDeclaredPinnedRef(source, { readFile: async () => { throw new Error('missing') } }), null)
  assert.equal(await readDeclaredPinnedRef({ ...source, pinned_ref_allowed: false }, { readFile: async () => document(SHA_PIN) }), null)
})

test('canonical Dev source rejects stale or dirty checkouts before any port can serve them', async () => {
  const contract = await readContract()
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    application: { canonicalSha: SHA_B },
  }), contract, 'canonical'), /Run npm run dev:latest to fast-forward clean canonical checkouts safely/)
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    docs: { status: ' M docs\/FACTS.md' },
  }), contract, 'canonical'), /agentic-os canonical runtime checkout has runtime-blocking residue/)
})

test('canonical Dev admits unrelated untracked drafts in Graph and the OS checkout', async () => {
  const contract = await readContract()
  const states = sourceStates({
    application: { status: '?? docs/drafts/work in progress.md\0' },
    docs: { status: '?? notes/draft.md\0' },
  })
  assert.equal(evaluateDevSourceConsistency(states, contract, 'canonical').canonical, true)
})

test('a draft alongside runtime edits cannot make a canonical checkout eligible', async () => {
  const contract = await readContract()
  const cases = [
    ['application', ' M docs/tracked.md'],
    ['application', 'A  notes/staged.md'],
    ['application', '?? canvas/src/module -> draft.ts'],
    ['application', '?? grph-shared/src/new-module.ts'],
    ['application', '?? notes/subfolder/vite.config.ts'],
    ['docs', '?? catalog/dictionaries/new.json'],
  ]
  for (const [source, change] of cases) {
    const states = sourceStates({ [source]: { status: '?? docs/unrelated.md\0' + change + '\0' } })
    assert.throws(() => evaluateDevSourceConsistency(states, contract, 'canonical'), error =>
      error.message.includes('runtime-blocking residue') && error.message.includes(change.slice(3)))
  }
})

test('canonical Dev rejects a linked main owner outside the primary repository path', async () => {
  const contract = await readContract()
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    application: {
      root: '/workspace/.worktrees/agentic-graph/canonical-main-release',
      canonicalOwnerPath: '/workspace/.worktrees/agentic-graph/canonical-main-release',
    },
  }), contract, 'canonical'), error => {
    assert.match(error.message, /^blocked-canonical-path:/)
    assert.match(error.message, /canonical agentic-graph Dev must run from \/workspace\/agentic-graph/)
    return true
  })
})

test('canonical Dev rejects a checkout when no registered main owner exists', async () => {
  const contract = await readContract()
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    application: { canonicalOwnerPath: null },
  }), contract, 'canonical'), error => {
    assert.match(error.message, /^blocked-canonical-path:/)
    assert.match(error.message, /registered main owner is unavailable/)
    return true
  })
})

test('all source modes accept multiple registered worktrees with isolated branches', async () => {
  const contract = await readContract()
  const canonical = evaluateDevSourceConsistency(sourceStates({
    application: { worktreeCount: 2 },
  }), contract, 'canonical')
  assert.equal(canonical.canonical, true)
  const task = evaluateDevSourceConsistency(sourceStates({
    application: {
      root: '/workspace/.worktrees/agentic-graph/dev-source-consistency',
      canonicalOwnerPath: '/workspace/.worktrees/agentic-graph/canonical-main-release',
      branch: 'agent/macbook/dev-source-consistency',
      headSha: SHA_B,
      worktreeCount: 2,
    },
  }), contract, 'task')
  assert.equal(task.canonical, false)
  assert.match(task.message, /task preview only; not canonical Dev or release proof/)
})

test('task mode allows application divergence but keeps Agentic Canvas OS docs canonical', async () => {
  const contract = await readContract()
  const result = evaluateDevSourceConsistency(sourceStates({
    application: {
      branch: 'agent/macbook/dev-source-consistency',
      headSha: SHA_B,
      status: ' M package.json',
    },
  }), contract, 'task')

  assert.equal(result.canonical, false)
  assert.match(result.message, /agentic-graph=task:agent\/macbook\/dev-source-consistency@bbbbbbbbbbbb/)
  assert.match(result.message, /agentic-canvas-os-docs=origin\/main@aaaaaaaaaaaa/)
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    application: { branch: 'feature/dev-source-consistency' },
  }), contract, 'task'), /branch must satisfy/)
  assert.throws(() => evaluateDevSourceConsistency(sourceStates({
    application: { branch: 'agent/macbook/dev-source-consistency' },
    docs: { canonicalSha: SHA_B },
  }), contract, 'task'), /agentic-canvas-os-docs canonical Dev source mismatch/)
})

test('Dev mode defaults to task only for contract-valid application task branches', async () => {
  const contract = await readContract()
  const taskSources = sourceStates({
    application: {
      branch: 'agent/macbook/dev-source-consistency',
      headSha: SHA_B,
      status: ' M package.json',
    },
  })

  assert.equal(resolveDevSourceMode(taskSources, contract, {}), 'task')
  assert.equal(resolveDevSourceMode(sourceStates({
    application: { status: ' M package.json' },
  }), contract, {}), 'canonical')
  assert.equal(resolveDevSourceMode(taskSources, contract, { AG_DEV_SOURCE_MODE: 'canonical' }), 'canonical')
})

test('source collection fetches and identifies both repositories from the shared contract', async () => {
  const calls = []
  const git = (args, cwd) => {
    calls.push({ args, cwd })
    if (args[0] === 'rev-parse' && args.includes('--git-common-dir')) {
      return path.join(repoRoot, '.git')
    }
    if (args[0] === 'branch') return cwd === repoRoot ? 'main' : 'main'
    if (args[1] === 'HEAD') return SHA_A
    if (args[1]?.startsWith('refs/remotes/')) return SHA_A
    if (args[0] === 'status') return ''
    if (args[0] === 'worktree') return `worktree ${cwd}\nHEAD ${SHA_A}\nbranch refs/heads/main`
    return ''
  }
  const checkedPaths = []
  const result = await checkDevSourceConsistency({
    environment: {},
    verifyInstalled: async () => {},
    git,
    pathCheck: async targetPath => checkedPaths.push(targetPath),
  })

  const docsRoot = path.resolve(repoRoot, '../agentic-os')
  assert.equal(result.canonical, true)
  assert.deepEqual(checkedPaths, [repoRoot, path.join(docsRoot, 'catalog/dictionaries')])
  assert.deepEqual(calls.filter(call => call.args[0] === 'fetch'), [
    { args: ['fetch', '--quiet', 'origin', 'main'], cwd: repoRoot },
    { args: ['fetch', '--quiet', 'origin', 'main'], cwd: docsRoot },
  ])
  assert.deepEqual(calls.filter(call => call.args[0] === 'status').map(call => call.args), [
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
  ])
  assert.equal(calls.filter(call => call.args[0] === 'worktree').length, 2)
  assert.equal(calls.filter(call => call.args.includes('--git-common-dir')).length, 1)
})

test('unknown source modes fail closed', async () => {
  const contract = await readContract()
  assert.throws(() => evaluateDevSourceConsistency(sourceStates(), contract, 'loose'), /must be canonical or task/)
})

test('installed Design System must match the integrity-bound archive', async () => {
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const { createHash } = await import('node:crypto')
  const { execFileSync } = await import('node:child_process')
  const { verifyInstalledDesignSystem } = await import('../dev-source-consistency.mjs')
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'graph-pin-test-'))
  try {
    await fs.mkdir(path.join(root, 'source/package'), { recursive: true })
    await fs.writeFile(path.join(root, 'source/package/example.js'), 'correct')
    execFileSync('tar', ['-czf', path.join(root, 'package.tgz'), '-C', path.join(root, 'source'), 'package'])
    const bytes = await fs.readFile(path.join(root, 'package.tgz'))
    const digest = createHash('sha512').update(bytes).digest()
    const hex = digest.toString('hex')
    const cache = path.join(root, 'cache', '_cacache/content-v2/sha512', hex.slice(0, 2), hex.slice(2, 4))
    await fs.mkdir(cache, { recursive: true })
    await fs.writeFile(path.join(cache, hex.slice(4)), bytes)
    await fs.writeFile(path.join(root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/agentic-design-system': { integrity: `sha512-${digest.toString('base64')}`, resolved: `git+ssh://github.com/example#${'a'.repeat(40)}` } } }))
    await fs.mkdir(path.join(root, 'canvas'))
    const manifest = JSON.stringify({ dependencies: { 'agentic-design-system': `github:example#${'a'.repeat(40)}` } })
    await fs.writeFile(path.join(root, 'package.json'), manifest)
    await fs.writeFile(path.join(root, 'canvas/package.json'), manifest)
    const installed = path.join(root, 'node_modules/agentic-design-system')
    await fs.mkdir(installed, { recursive: true })
    await fs.writeFile(path.join(installed, 'example.js'), 'correct')
    await verifyInstalledDesignSystem(root, path.join(root, 'cache'))
    await fs.writeFile(path.join(installed, 'example.js'), 'stale')
    await assert.rejects(verifyInstalledDesignSystem(root, path.join(root, 'cache')), /example\.js/)
    await fs.unlink(path.join(installed, 'example.js'))
    await assert.rejects(verifyInstalledDesignSystem(root, path.join(root, 'cache')), /example\.js/)
  } finally { await fs.rm(root, { recursive: true, force: true }) }
})
