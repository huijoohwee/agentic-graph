import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAgentToolkitRuntime, createAgentToolkitMemoryStore } from 'agentic-os/agents/toolkit'
import { createAgentResourceAdmission } from 'agentic-os/agents/toolkit-admission'
import { createAgentSwarmRuntime } from 'agentic-os/agents/swarm'
import { createAgentSwarmSqliteStore } from 'agentic-os/agents/sqlite-store'
import { startLocalAgentHost } from 'agentic-os/agents/local-host'
import { runLocalViteBrowserSmoke } from './lib/run-local-vite-browser-smoke.mjs'
import { hasMissionWorkspaceSelection } from './lib/verify-workspace-observation.mjs'
import { captureBrowserWorktreeCandidate, assertBrowserWorktreeCandidateUnchanged, assertMissionBrowserVerifierBaseline } from './lib/exact-browser-smoke-source.mjs'

const toolingRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
assert.ok(args.length === 0 || (args.length === 2 && args[0] === '--worktree-candidate' && args[1]), 'Expected no arguments or --worktree-candidate <repository-root>')
const localCandidate = args.length === 2
const repositoryRoot = localCandidate ? resolve(args[1]) : toolingRoot
const canvasRoot = resolve(repositoryRoot, 'canvas')
const git = (...args) => execFileSync('git', ['-C', repositoryRoot, ...args], { encoding: 'utf8' }).trim()
const digest = value => createHash('sha256').update(value).digest('hex')
const ref = id => ({ id, revision: 'fixture-v1', digest: digest(id) })
const costLog = { model: 'deterministic-browser-fixture', prompt_tokens: 0, completion_tokens: 0, cache_hits: 0, estimated_cost_usd: 0 }
const token = principal => 'Bearer ' + digest('private-browser-fixture-' + principal)
const requireStatus = (value, status) => assert.equal(value.status, status, JSON.stringify(value))

async function run() {
  if (!localCandidate) assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Browser proof requires a clean exact candidate')
  if (localCandidate) {
    const inCI = ['CI', 'GITHUB_ACTIONS'].some(key => !['', '0', 'false'].includes(String(process.env[key] || '').trim().toLowerCase()))
    assert.ok(!inCI, 'Local worktree proof cannot replace CI commit proof')
    assert.equal(digest(await readFile(join(repositoryRoot, 'package-lock.json'))), digest(await readFile(join(toolingRoot, 'package-lock.json'))), 'Candidate and proof tooling must share the exact dependency lock')
  }
  const sourceBefore = localCandidate ? captureBrowserWorktreeCandidate(repositoryRoot) : null
  const toolingBefore = localCandidate ? captureBrowserWorktreeCandidate(toolingRoot) : null
  if (localCandidate) for (const source of [sourceBefore, toolingBefore]) assert.match(source.branch, /^agent\/[^/]+\/[^/]+$/, 'Local proof requires an isolated task branch')
  const verifierBaseline = localCandidate ? assertMissionBrowserVerifierBaseline(repositoryRoot, toolingRoot, toolingBefore.head) : null
  const artifactRoot = localCandidate ? await mkdtemp(join(tmpdir(), 'agent-mission-worktree-proof-')) : null
  if (artifactRoot) process.env.AG_MISSION_ARTIFACT_DIR = join(artifactRoot, 'browser-observation')
  const head = git('rev-parse', 'HEAD'), isolateWorkspace = hasMissionWorkspaceSelection(repositoryRoot)
  process.env.AG_MISSION_NATIVE_EMPTY_WORKSPACE = isolateWorkspace ? '0' : '1'
  console.log('Mission workspace source:', isolateWorkspace ? 'isolated selected archive' : 'native unselected; asset cache enabled')
  const root = await mkdtemp(join(tmpdir(), 'agent-mission-smoke-'))
  let host, stateStore
  try {
    const planPath = 'docs/documents/agentic-graph-agentic-os-prd-tad-adr-mvp-gtm.md'
    if (localCandidate) assert.equal(digest(await readFile(join(repositoryRoot, planPath))), digest(execFileSync('git', ['-C', repositoryRoot, 'show', `${head}:${planPath}`])), 'Fixture source links require the unchanged base plan')
    const plan = { repository: 'github.com/huijoohwee/agentic-graph', path: planPath, revision: head,
      digest: digest(await readFile(join(repositoryRoot, planPath))), continuityId: 'PLAN-AGENTIC-GRAPH-AGENTIC-OS-PRD-TAD-ADR-MVP-GTM',
      revisions: Object.fromEntries(['prd', 'tad', 'adr', 'mvp', 'gtm'].map(role => [role, '1.1.1'])) }
    const store = createAgentToolkitMemoryStore(), at = Date.now()
    const bounds = { inputTokens: 0, outputTokens: 0, attempts: 1, elapsedMs: 1000 }
    const cap = { inputTokens: 0, outputTokens: 0, attempts: 64, elapsedMs: 64000 }
    const allocation = { id: 'browser-fixture', revision: 'v1', windowId: String(at), startsAt: at, endsAt: at + 3600000,
      project: cap, agent: cap, run: cap, bounds, providerCostMicros: 0 }
    const resources = createAgentResourceAdmission({ stateStore: store, resolveContext: async context => {
      assert.deepEqual(context.plan, plan); return { context, allocation }
    } })
    const profile = { dataset: ref('fixture-cases'), evaluator: ref('fixture-contract'),
      metric: { ...ref('contract-completeness'), direction: 'maximize' } }
    const toolkit = createAgentToolkitRuntime({ stateStore: store, resources, maxRequestsPerWindow: 1000,
      authorize: async () => ({ allowed: true, authorizationId: 'fixture-only' }),
      evaluate: async ({ subject }) => ({ status: 'reported', score: 1, metric: profile.metric,
        evidence: { id: 'checked-' + subject.digest, digest: digest(subject.digest) }, costLog }) })
    for (const [runId, principalId, version] of [['baseline-run', 'owner', 'one'], ['candidate-run', 'owner', 'two'], ['private-run', 'other', 'two']]) {
      const access = { principalId }, context = { projectId: 'listing-project', goalId: 'review-listing', taskId: runId, plan }
      const reservation = await resources.reserve({ context, principalId, runId, agentId: 'listing-agent', operationId: 'fixture', phase: 'execute' })
      await resources.settle(reservation, principalId, { inputTokens: 0, outputTokens: 0, attempts: 1, elapsedMs: 1 })
      requireStatus(await toolkit.start({ runId, cohortId: 'listing-fixture', target: { kind: 'agent', ...ref('listing-agent') },
        candidate: { ...ref('listing-policy'), revision: version, digest: digest(version) }, adapter: ref('fixture-adapter'),
        operation: 'prepare-listing', profile, context }, access), 'running')
      const spans = [
        { spanId: 'root', kind: 'agent', operation: 'prepare-listing' },
        { spanId: 'draft-1', parentSpanId: 'root', kind: 'tool', operation: 'draft', taskId: 'draft', attempt: 1 },
        { spanId: 'draft-2', parentSpanId: 'root', kind: 'tool', operation: 'draft', taskId: 'draft', attempt: 2,
          links: [{ spanId: 'draft-1', kind: 'handoff' }] },
        { spanId: 'review', parentSpanId: 'root', kind: 'agent', operation: 'review',
          links: [{ spanId: 'draft-2', kind: 'dependency' }] },
        ...Array.from({ length: 30 }, (_, i) => ({ spanId: 'check-' + i, parentSpanId: 'root', kind: 'tool', operation: 'check-' + i })),
      ]
      for (const span of spans) requireStatus(await toolkit.startSpan({ runId, component: ref('listing-agent'), ...span }, access), 'running')
      for (const span of [...spans.slice(1), spans[0]]) {
        const failed = span.spanId === 'draft-1'
        const result = await toolkit.finishSpan({ runId, spanId: span.spanId, status: failed ? 'failed' : 'completed',
          ...(failed ? { reasonCode: 'tool_failed' } : {}), ...(span.spanId === 'root' ? {} : { effectId: span.spanId, costLog }) }, access)
        assert.notEqual(result.status, 'blocked', JSON.stringify(result))
      }
      requireStatus(await toolkit.complete({ runId, status: 'completed', operationId: 'complete', costLog }, access), 'completed')
    }
    stateStore = await createAgentSwarmSqliteStore({ directory: join(root, 'state') })
    const swarm = createAgentSwarmRuntime({ stateStore, toolkit })
    host = await startLocalAgentHost({ runtime: swarm, stateStore, resolveContext: async () => null,
      authenticate: ({ headers }) => ['owner', 'other'].find(id => headers.authorization === token(id))
        ? { principalId: headers.authorization === token('owner') ? 'owner' : 'other' } : null })
    const config = join(root, 'host.json')
    await writeFile(config, JSON.stringify({ endpoint: host.endpoint, authorization: token('owner') }), { mode: 0o600 })
    for (const [key, suffix] of Object.entries({ VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT: 'docs',
      VITE_WORKSPACE_INITIALIZATION_AGENTIC_CANVAS_OS_DOCS_ABS_ROOT: 'canvas-docs',
      VITE_AGENTIC_OS_WORKSPACE_SEEDS_READ_ABS_ROOT: 'seeds', VITE_WORKSPACE_INITIALIZATION_CHAT_LOG_ABS_ROOT: 'chat' })) {
      process.env[key] = join(root, suffix); await mkdir(process.env[key])
    }
    // Use the installed source-owned catalog, never an independently authored test registry.
    await writeFile(join(process.env.VITE_WORKSPACE_INITIALIZATION_AGENTIC_CANVAS_OS_DOCS_ABS_ROOT, 'PROMPT-PRESETS.md'),
      await readFile(join(repositoryRoot, 'node_modules/agentic-os/runtime/agents/docs/PROMPT-PRESETS.md')))
    Object.assign(process.env, { VITE_BASE_PATH: '/', VITE_APEX_ROOT_ALIAS: '1', AGENTIC_OS_DURABLE_RUN_HOST_CONFIG: config, AG_MISSION_EXPECTED_HEAD: head,
      VITE_WORKSPACE_DOCS_MIRROR_STORAGE_FALLBACK_ENABLED: '0', VITE_WORKSPACE_SEED_SYNC_ENABLED: '0',
      VITE_AGENTIC_OS_GITHUB_WRITE_ENABLED: '0', VITE_AGENTIC_OS_GITHUB_WRITE_BASE_URL: '',
      VITE_AGENTIC_OS_STORAGE_BASE_URL: '', VITE_AGENTIC_OS_STORAGE_WORKSPACE_ID: '', VITE_AGENTIC_OS_STORAGE_CHAT_SESSION_TOKEN: '',
      AGENTIC_OS_SOURCE_REVISION: head })
    for (const key of ['VITE_AGENTIC_OS_OBSERVATION_PATH', 'VITE_AGENTIC_OS_SESSION_PATH', 'VITE_AGENTIC_OS_CSRF_HEADER']) delete process.env[key]
    process.chdir(canvasRoot)
    const smokePort = process.env.AG_MISSION_SMOKE_PORT || '4191'
    if (!/^[1-9]\d{1,4}$/.test(smokePort) || Number(smokePort) > 65535) throw new Error('Invalid agent mission smoke port')
    await runLocalViteBrowserSmoke({ logLabel: 'agent-mission-browser-smoke', devServerPort: smokePort, devServerPath: '/',
      baseUrlEnvName: 'AG_MISSION_SMOKE_BASE_URL', verifierCommand: process.execPath,
      verifierArgs: ['scripts/verify_agent_mission_browser_smoke.mjs'], verifierFailureLabel: 'Agent mission browser smoke',
      prepareBeforeStart: false, devServerStartMode: 'vite-runner', existingServerPolicy: 'forbid' })
    assert.equal(git('rev-parse', 'HEAD'), head)
    if (!isolateWorkspace) assert.equal(hasMissionWorkspaceSelection(repositoryRoot), false, 'Workspace selection changed during native browser proof')
    if (!localCandidate) assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Proof must preserve the source candidate')
  } finally {
    try { await host?.close() }
    finally {
      try { stateStore?.close() }
      finally { await rm(root, { recursive: true, force: true }) }
    }
  }
  if (localCandidate) {
    assertBrowserWorktreeCandidateUnchanged(sourceBefore)
    assertBrowserWorktreeCandidateUnchanged(toolingBefore)
    const observation = await readFile(join(process.env.AG_MISSION_ARTIFACT_DIR, 'evidence.json'))
    const evidence = JSON.parse(observation)
    assert.equal(evidence.status, 'passed')
    assert.equal(evidence.sourceRevision, sourceBefore.head)
    const receipt = { ...evidence, schema: 'agentic-graph/mission-worktree-proof/v1', mode: 'local-worktree-content',
      cleanCommitProof: false, releaseProof: false, sourceCandidate: sourceBefore, proofTooling: toolingBefore,
      verifierBaseline, dependencyContentProof: false, browserObservationDigest: digest(observation) }
    await writeFile(join(artifactRoot, 'evidence.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
    console.log('Local content-bound mission proof:', join(artifactRoot, 'evidence.json'))
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
