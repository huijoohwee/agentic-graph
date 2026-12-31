import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  findActiveScopeConflicts,
  readContract,
  resolveCiCommandTimeoutMs,
  selectAffectedCommands,
  validateContract,
  validateExpansionScripts,
  validatePullRequestMetadata,
  validateReviewBodyInput, validateTaskBranch,
} from '../collaboration-contract.mjs'
import { readChangedPaths, readGitText } from '../run-affected-ci.mjs'
import { findProtectedPushes, parsePrePushEntries } from '../check-pre-push-refs.mjs'
import {
  classifyPrePushGate,
  withoutGitLocalEnvironment,
} from '../run-pre-push-gate.mjs'
import {
  buildLocalCollaborationBrowserEnv,
  buildLocalCollaborationPersistenceArgs,
  buildLocalCollaborationWorkerArgs,
  buildLocalCollaborationWorkerEnv,
  resolveLocalCollaborationStackConfig,
} from '../lib/collaboration-local-stack.js'
const rootScripts = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts
const canvasCheck = ['npm', 'run', 'check', '--workspace=@agentic-graph/canvas'], cardGuard = ['node', 'scripts/check-design-system-ktv.mjs']
const runtimeCommands = [
  ['npm', 'run', 'runtime:test:core'], ['npm', 'run', 'storage:relay:test'],
  ['npm', 'run', 'repository-pack:check'], ['npm', 'run', 'sme-care-agent:canvas-demo:check'],
  ['npm', '-C', 'canvas', 'run', 'test:ci:unit', '--', 'smeCareAgent.canvasEvidence.runtimeReady'],
  ['node', './scripts/check-runtime-ready.mjs'],
]
const uniqueCommands = commands => [...new Map(commands.map(command => [JSON.stringify(command), command])).values()]
test('repository lifecycle delegates to the pinned agentic-os harness', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  for (const [name, command] of Object.entries({
    'agentic-os:setup': 'agentic-os setup',
    'agentic-os:doctor': 'agentic-os doctor',
    lane: 'agentic-os start',
    land: 'agentic-os land',
    status: 'agentic-os status',
    reap: 'agentic-os reap',
    'sync:canonical': 'agentic-os canonical-sync',
  })) assert.equal(pkg.scripts?.[name], command)
  for (const name of ['device:complete', 'device:end', 'device:park', 'worktree:lifecycle:check',
    'worktree:lifecycle:classify', 'worktree:lifecycle:cleanup']) assert.equal(pkg.scripts?.[name], undefined)
})
test('collaboration browser gate edits through the canonical active editor owner', () => {
  const smoke = fs.readFileSync(new URL('../../canvas/scripts/verify-multi-user-collaboration-e2e.ts', import.meta.url), 'utf8')
  const queryParams = fs.readFileSync(new URL('../../canvas/src/lib/routing/queryParams.ts', import.meta.url), 'utf8')
  const connectStart = smoke.indexOf('async function connectAuthenticatedRoom')
  const connectEnd = smoke.indexOf('async function waitForActiveDocumentReady', connectStart)
  const connectRuntime = smoke.slice(connectStart, connectEnd)
  const connectionTry = connectRuntime.indexOf('try {')
  const panelOpen = connectRuntime.indexOf('await openCollaborationPanel(page)')
  const buttonReady = connectRuntime.indexOf("await connectButton.waitFor({ state: 'visible'")
  const connectionCatch = connectRuntime.indexOf('} catch (error)')
  const mainStart = smoke.indexOf('async function main()')
  const mainEnd = smoke.indexOf('\nmain()', mainStart)
  const mainRuntime = smoke.slice(mainStart, mainEnd)
  const mainConnection = mainRuntime.indexOf('connectAuthenticatedRoom(ownerPage)')
  const mainBeforeConnection = mainRuntime.slice(0, mainConnection)
  assert.match(queryParams, /QUERY_PARAM_RUNTIME_IDENTITY_PROOF = 'kgRuntimeIdentityProof'/)
  assert.match(smoke, /QUERY_PARAM_RUNTIME_IDENTITY_PROOF/)
  assert.match(smoke, /url\.searchParams\.set\(QUERY_PARAM_RUNTIME_IDENTITY_PROOF, '1'\)/)
  assert.match(smoke, /\.kg-markdown-editor-pane \.view-lines/)
  assert.match(smoke, /editorSurfaceCount !== 1/)
  assert.match(smoke, /readRegisteredTextModelSnapshots/)
  assert.match(smoke, /replaceRegisteredTextModelValue/)
  assert.doesNotMatch(smoke, /useGraphStore\.setState/)
  assert.match(smoke, /readLocalEditorWorkspaceSurfaceSnapshot/)
  assert.match(smoke, /snapshot => snapshot\.activeEditorText\.includes\(MARKER\)/)
  assert.match(smoke, /snapshot => snapshot\.markdownDocumentText\.includes\(MARKER\)/)
  assert.match(smoke, /ownerSettledSnapshot\.markdownDocumentText !== guestSettledSnapshot\.markdownDocumentText/)
  assert.match(smoke, /assertRoomStatus\(WORKER_URL, ownerConnectedSnapshot\.markdownDocumentName\)/)
  assert.match(smoke, /for \(let attempt = 0; attempt < 20; attempt \+= 1\)/)
  assert.match(smoke, /collaboration panel did not acknowledge the bounded open request/)
  assert.match(smoke, /markdownWorkspaceIndexingInFlight/)
  assert.match(smoke, /async function waitForRuntimeIdentityProofConvergence/)
  assert.match(smoke, /isPassingRuntimeIdentityProof\(ownerProof\)[\s\S]*isPassingRuntimeIdentityProof\(guestProof\)[\s\S]*ownerProof\.verificationDigest === guestProof\.verificationDigest/)
  assert.match(smoke, /catalogHydrationAttempts <= 2/)
  assert.doesNotMatch(smoke, /waitForRuntimeIdentityPass/)
  assert.ok(connectionTry >= 0)
  assert.ok(connectionTry < panelOpen)
  assert.ok(panelOpen < buttonReady)
  assert.ok(buttonReady < connectionCatch)
  assert.ok(mainStart >= 0)
  assert.ok(mainEnd > mainStart)
  assert.ok(mainConnection >= 0)
  assert.doesNotMatch(mainBeforeConnection, /openCollaborationPanel/)
  assert.match(smoke, /await waitForActiveDocumentReady\(page\)[\s\S]*await closeFloatingPanelIfOpen\(page\)[\s\S]*await connectButton\.click/)
  assert.match(smoke, /AG_COLLABORATION_E2E_RESULT_PATH/)
  assert.match(smoke, /renameSync\(temporaryPath, RESULT_PATH\)/)
  assert.doesNotMatch(smoke, /\.click\(\{[^}]*force:\s*true/)
  assert.doesNotMatch(smoke, /graphState\.setActiveMarkdownDocument/)
  assert.match(smoke, /restoreLocalDocumentSnapshot\(localDocumentSnapshot\)/)
})
test('local collaboration browser identities remain stable across repeated gate runs', () => {
  const config = resolveLocalCollaborationStackConfig({ repoRoot: '/tmp/agentic-graph-test', env: {} })
  const browserEnv = buildLocalCollaborationBrowserEnv(config, {})
  const workerEnv = buildLocalCollaborationWorkerEnv(config, {})
  const workerArgs = buildLocalCollaborationWorkerArgs(config, 8877)
  const persistenceArgs = buildLocalCollaborationPersistenceArgs(config)
  assert.equal(config.ownerAppUrl, 'http://127.0.0.1:5175/')
  assert.equal(config.guestAppUrl, 'http://127.0.0.1:5174/')
  assert.notEqual(config.ownerAppUrl, 'http://127.0.0.1:5173/')
  assert.notEqual(config.ownerAppUrl, config.guestAppUrl)
  const storageWorker = config.services.find(service => service.id === 'storage-worker')
  const docsMcp = config.services.find(service => service.id === 'agentic-docs-mcp')
  assert.equal(config.agenticDocsMcpUrl, 'http://127.0.0.1:8791/agentic-os/control-plane/mcp')
  assert.equal(config.agenticDocsMcpBaseUrl, 'http://127.0.0.1:8791/agentic-graph')
  assert.equal(docsMcp?.readyUrl, 'http://127.0.0.1:8791/health')
  assert.equal(storageWorker?.readyUrl, 'http://127.0.0.1:8787/api/storage/relay/capabilities')
  assert.equal(
    storageWorker?.readyOptions?.headers?.authorization,
    `Bearer ${config.ownerSessionToken}`,
  )
  assert.equal(storageWorker?.readyOptions?.headers?.origin, 'http://127.0.0.1:5175')
  assert.equal(storageWorker?.readyOptions?.schema, 'agentic-graph-storage-relay-capabilities/v1')
  assert.deepEqual(storageWorker?.runtimeArgs, ['--local-upstream', '127.0.0.1'])
  assert.deepEqual(storageWorker?.runtimeVars, {
    AGENTIC_OS_STORAGE_REMOTE_RELAY_WORKSPACE_ID: config.workspaceId,
  })
  assert.equal(config.ownerClientDeviceId, 'dev:collaboration-owner-local')
  assert.equal(config.guestClientDeviceId, 'dev:collaboration-guest-local')
  assert.equal(browserEnv.AG_COLLABORATION_E2E_OWNER_DEVICE_ID, config.ownerClientDeviceId)
  assert.equal(browserEnv.AG_COLLABORATION_E2E_GUEST_DEVICE_ID, config.guestClientDeviceId)
  assert.equal(browserEnv.AG_COLLABORATION_E2E_DOC_PATH, config.documentPath)
  assert.equal(config.mutableSourcePath, '/tmp/agentic-graph-test/docs/workspace-seeds/agentic-graph-ar-vr-xr-runtime-readiness-demo.md')
  assert.equal(config.env.VITE_WORKSPACE_MUTABLE_SOURCE_ABS_PATH, config.mutableSourcePath)
  assert.equal(workerEnv.AGENTIC_OS_STORAGE_REMOTE_RELAY_WORKSPACE_ID, config.workspaceId)
  assert.equal(workerEnv.AGENTIC_OS_STORAGE_LOCAL_RUNTIME, 'true')
  assert.deepEqual(workerArgs.slice(-4), [
    '--var',
    `AGENTIC_OS_STORAGE_REMOTE_RELAY_WORKSPACE_ID:${config.workspaceId}`,
    '--var',
    'AGENTIC_OS_STORAGE_LOCAL_RUNTIME:true',
  ])
  assert.deepEqual(persistenceArgs, [
    '--persist-to',
    '/tmp/agentic-graph-test/cloudflare/workers/agentic-graph-storage/.wrangler/state',
  ])
  assert.equal(workerArgs.includes(config.storagePersistencePath), true)
  assert.notEqual(config.ownerClientDeviceId, config.guestClientDeviceId)
})
test('local collaboration stack accepts run-scoped ports and persistence outside the repository', () => {
  const config = resolveLocalCollaborationStackConfig({
    repoRoot: '/tmp/agentic-graph-test',
    env: {
      AG_COLLABORATION_E2E_OWNER_URL: 'http://127.0.0.1:15174/',
      AG_COLLABORATION_E2E_GUEST_URL: 'http://127.0.0.1:15175/',
      AG_COLLABORATION_E2E_WORKER_URL: 'http://127.0.0.1:15176',
      AG_COLLABORATION_E2E_AGENTIC_DOCS_MCP_URL: 'http://127.0.0.1:15177/agentic-os/control-plane/mcp',
      AG_COLLABORATION_E2E_PERSISTENCE_PATH: '/tmp/agentic-gates/run-1/wrangler',
    },
  })
  assert.equal(config.storagePersistencePath, '/tmp/agentic-gates/run-1/wrangler')
  assert.deepEqual(config.services.map(service => service.local?.port), [15177, 15174, 15175, 15176])
  assert.match(config.services[0].startupCommand, /--port 15177$/)
  assert.match(config.services[1].startupCommand, /--port 15174 --strictPort/)
  assert.match(config.services[2].startupCommand, /--port 15175 --strictPort/)
  assert.match(config.services[3].startupCommand, /--port 15176$/)
  assert.deepEqual(buildLocalCollaborationPersistenceArgs(config), [
    '--persist-to',
    '/tmp/agentic-gates/run-1/wrangler',
  ])
})
test('collaboration smoke preparation builds linked packages before readiness checks', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  const readiness = fs.readFileSync(new URL('../check-collaboration-readiness.mjs', import.meta.url), 'utf8')
  const viteConfig = fs.readFileSync(new URL('../../canvas/vite.config.ts', import.meta.url), 'utf8')
  const preparationIndex = readiness.indexOf("args: ['run', 'smoke:prepare']")
  const docsGuardIndex = readiness.indexOf("name: 'docs guard'")
  assert.equal(pkg.scripts?.['smoke:prepare'], 'npm -C canvas run prepare:linked-packages')
  assert.ok(preparationIndex >= 0)
  assert.ok(preparationIndex < docsGuardIndex)
  assert.match(readiness, /resolveCanonicalSourceRoots/)
  assert.match(readiness, /AG_COLLABORATION_E2E_AGENTIC_DOCS_ROOT/)
  assert.match(readiness, /AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_ROOT/)
  assert.match(readiness, /VITE_WORKSPACE_INITIALIZATION_AGENTIC_CANVAS_OS_DOCS_ABS_ROOT/)
  assert.match(viteConfig, /optimizeDeps:[\s\S]*include:[\s\S]*'yjs'/)
})
test('release smoke prepares shared modules and defers only the x402 wallet gate', () => {
  const smoke = fs.readFileSync(new URL('../../.github/workflows/smoke-test.sh', import.meta.url), 'utf8')
  const preparationIndex = smoke.indexOf('npm run smoke:prepare')
  const readinessIndex = smoke.indexOf('npm run agent-ready:check')
  assert.ok(preparationIndex >= 0)
  assert.ok(preparationIndex < readinessIndex)
  assert.match(smoke, /AGENTIC_OS_AGENT_READY_INCLUDE_X402=false/)
  assert.match(smoke, /require\('\.\/config\/surface-registry\.json'\)/)
  assert.match(smoke, /registry\.publicOrigin/)
  assert.match(smoke, /surface registry publicOrigin must be an HTTPS origin/)
  assert.match(smoke, /AGENTIC_OS_AGENT_READY_BASE_URL:-\$configured_public_origin/)
  assert.doesNotMatch(smoke, /pages\.dev/)
  assert.match(smoke, /for attempt in 1 2 3 4 5/)
  assert.match(smoke, /sleep 15/)
})
test('canonical contract is valid and selects deduplicated affected checks', async () => {
  const contract = await readContract()
  const plan = selectAffectedCommands([
    'canvas/src/app/main.ts',
    'ecs/world.js',
    'mcp/server.js',
    'package.json',
    'README.md',
  ], contract)
  assert.deepEqual(plan.scopes, ['data_view_browser_adapter', 'evidence_analysis', 'agent_mission_control', 'dependencies', 'canvas', 'storage_parent_child_browser', 'runtime', 'xrpl_paid_resource', 'release_tests', 'presentation_export', 'documentation'])
  assert.deepEqual(plan.unmatchedPaths, [])
  assert.deepEqual(plan.commands, [
    ...contract.ci_scopes.data_view_browser_adapter.commands,
    ...contract.ci_scopes.evidence_analysis.commands,
    ...contract.ci_command_expansions.find(item => item.command.join(' ') === 'npm run agent-mission:check').steps, ['node', '--test', 'canvas/scripts/lib/mission-authored-state-readiness.test.mjs'],
    canvasCheck,
    ...runtimeCommands, cardGuard,
    ['npm', '--prefix', 'canvas', 'run', 'test:storage-parent-child-browser-smoke'],
    ['node', 'canvas/scripts/run_storage_auth_browser_smoke.mjs'],
    ['npm', 'run', 'payment:x402:xrpl:source-check'], ...contract.ci_scopes.release_tests.commands, ...contract.ci_scopes.presentation_export.commands,
  ])
})
test('XRPL paid-resource owners require source proof without live payment or unrelated expansion', async () => {
  const contract = await readContract()
  const sourceCommand = 'npm run payment:x402:xrpl:source-check'
  const ownerPaths = [
    'cloudflare/d1/migrations/0018_agentic_commerce_paid_resources.sql',
    'scripts/smoke-xrpl-x402-paid-resource.mjs', 'scripts/check-xrpl-x402-pages-candidate.mjs',
    'scripts/configure-xrpl-x402-paid-resource.mjs', 'scripts/check-xrpl-x402-paid-resource.mjs',
    'docs/documents/agentic-graph-xrpl-x402-paid-resource-prd-tad-adr-mvp-gtm.md',
    'grph-shared/src/payments/agenticCommercePaidResourceSsot.ts', 'grph-shared/src/payments/xrplClassicAddress.ts',
    'cloudflare/workers/agentic-graph-payment/agenticCommercePaidResourceSettlement.ts',
    'cloudflare/workers/agentic-graph-payment/agenticCommerceX402Xrpl.ts',
    'cloudflare/workers/agentic-graph-payment/__tests__/agentic-commerce-x402-xrpl-adversarial.test.ts',
    'cloudflare/pages/agentic-graph-agent-ready-commerce.mjs', 'scripts/pages-mirror-agent-ready.mjs',
    'scripts/__tests__/xrpl-x402-paid-resource-discovery.test.mjs',
    'cloudflare/workers/agentic-graph-payment/wrangler.toml', 'package.json', 'package-lock.json',
  ]
  for (const ownerPath of ownerPaths) {
    const plan = selectAffectedCommands([ownerPath], contract)
    assert.deepEqual(plan.unmatchedPaths, [], ownerPath)
    assert.ok(plan.commands.some(command => command.join(' ') === sourceCommand), ownerPath)
  }
  const commands = selectAffectedCommands([...ownerPaths, ownerPaths[0]], contract).commands.map(command => command.join(' '))
  assert.equal(commands.filter(command => command === sourceCommand).length, 1)
  assert.ok(!commands.some(command => /payment:x402:xrpl:(?:smoke|configure|check)$/.test(command)))
  for (const unrelated of ['README.md', 'cloudflare/workers/agentic-graph-payment/strytreeApi.ts']) {
    assert.ok(!selectAffectedCommands([unrelated], contract).commands.some(command => command.join(' ') === sourceCommand), unrelated)
  }
})
test('exact generated Worker CI is whole-diff, deletion-safe, and contract-validated', async () => {
  const contract = await readContract()
  const entries = contract.ci_exact_path_scopes.travel_commerce.entries
  const runtime = runtimeCommands
  const full = uniqueCommands([...runtime, ...rootScripts['check:agentic-travel-commerce-platform'].split(' && ').map(command => command.split(' '))])
  const exactPlan = commands => ({ commands, scopes: ['runtime', 'travel_commerce'], unmatchedPaths: [] })
  assert.equal(entries.length, 7)
  for (const entry of entries) {
    assert.deepEqual(selectAffectedCommands([entry.path], contract), exactPlan([...runtime, ...entry.commands]), entry.path)
  }
  assert.deepEqual(selectAffectedCommands(entries.map(entry => entry.path), contract).commands, [...runtime, ...entries.flatMap(entry => entry.commands)])
  const mcp = entries[1]
  const operator = entries[5]
  assert.deepEqual(selectAffectedCommands([operator.path, mcp.path, mcp.path.replaceAll('/', '\\')], contract).commands, [...runtime, ...mcp.commands, ...operator.commands])
  for (const paths of [[mcp.path, 'cloudflare/workers/agentic-graph-mcp/wrangler.toml'], [`${mcp.path}.bak`], ['cloudflare/workers/agentic-graph-storage/src/index.ts']]) {
    assert.deepEqual(selectAffectedCommands(paths, contract), exactPlan(full), paths.join(','))
  }
  assert.deepEqual(selectAffectedCommands([], contract), { commands: [], scopes: [], unmatchedPaths: [] })
  const mapped = entries[0].path; const broader = 'cloudflare/workers/agentic-graph-travel-commerce/src/index.ts'; const inventory = (...paths) => `${paths.join('\0')}\0`
  for (const environment of [{ GITHUB_BASE_REF: 'main' }, { GITHUB_EVENT_BEFORE: 'a'.repeat(40) }, { GITHUB_ACTIONS: 'true' }, {}]) {
    const calls = []
    const changed = readChangedPaths({ environment, gitText: args => { calls.push(args); return args[0] === 'diff' ? inventory(mapped, broader) : '' } })
    const diffCall = calls.find(args => args[0] === 'diff')
    assert.equal(diffCall.some(part => part.startsWith('--diff-filter=')), false)
    assert.ok(diffCall.includes('--no-renames') && diffCall.includes('-z'))
    if (calls.some(args => args[0] === 'ls-files')) assert.ok(calls.find(args => args[0] === 'ls-files').includes('-z'))
    assert.deepEqual(changed, [broader, mapped].sort())
    assert.deepEqual(selectAffectedCommands(changed, contract).commands, full)
  }
  const renamed = readChangedPaths({ environment: { GITHUB_BASE_REF: 'main' }, gitText: () => inventory(broader, mapped) }); assert.deepEqual(selectAffectedCommands(renamed, contract).commands, full)
  const deleted = readChangedPaths({ environment: { GITHUB_BASE_REF: 'main' }, gitText: () => inventory(mapped) }); assert.deepEqual(selectAffectedCommands(deleted, contract).commands, [...runtime, ...entries[0].commands])
  const inventoryRun = (environment, response = inventory(mapped)) => { const calls = []; const changed = readChangedPaths({ environment, gitText: args => { calls.push(args); return typeof response === 'function' ? response(args) : response } }); return { calls, changed } }
  const dispatch = inventoryRun({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', AGENTIC_OS_PR_BASE_REF: 'main' }, args => args.at(-1) === 'origin/main...HEAD' ? inventory(mapped) : inventory(mapped, broader)); assert.deepEqual(dispatch.calls, [['diff', '--no-renames', '--name-only', '-z', 'origin/main...HEAD']]); assert.deepEqual(dispatch.changed, [mapped]); assert.deepEqual(selectAffectedCommands(dispatch.changed, contract).commands, [...runtime, ...entries[0].commands])
  const pullRequest = inventoryRun({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'release/current', AGENTIC_OS_PR_BASE_REF: 'release/current', GITHUB_EVENT_BEFORE: 'a'.repeat(40) }); assert.deepEqual(pullRequest.calls, [['diff', '--no-renames', '--name-only', '-z', 'origin/release/current...HEAD']])
  let conflictingBaseGitCalls = 0; assert.throws(() => readChangedPaths({ environment: { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'main', AGENTIC_OS_PR_BASE_REF: 'release/current' }, gitText: () => { conflictingBaseGitCalls += 1; return inventory(mapped) } }), /base ref conflicts/); assert.equal(conflictingBaseGitCalls, 0)
  assert.deepEqual(inventoryRun({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', AGENTIC_OS_PR_BASE_REF: 'main' }).calls, [['diff', '--no-renames', '--name-only', '-z', 'HEAD^...HEAD']])
  assert.deepEqual(inventoryRun({ AGENTIC_OS_PR_BASE_REF: 'main' }, args => args[0] === 'diff' ? inventory(mapped) : '').calls, [['diff', '--no-renames', '--name-only', '-z', 'origin/main...HEAD'], ['diff', '--no-renames', '--name-only', '-z', 'HEAD'], ['ls-files', '-z', '--others', '--exclude-standard']])
  for (const unusual of [` ${mapped}`, `${mapped} `, '   ']) {
    const changed = readChangedPaths({ environment: { GITHUB_BASE_REF: 'main' }, gitText: () => inventory(unusual) })
    assert.deepEqual(changed, [unusual])
    assert.notDeepEqual(selectAffectedCommands(changed, contract).commands, [...runtime, ...entries[0].commands])
  }
  for (const unsafe of [mapped.replaceAll('/', '\\'), `${mapped}\nrenamed`]) assert.throws(() => readChangedPaths({ environment: { GITHUB_BASE_REF: 'main' }, gitText: () => inventory(unsafe) }), /noncanonical path/)
  assert.throws(() => readChangedPaths({ environment: { GITHUB_BASE_REF: 'main' }, gitText: () => mapped }), /not NUL-terminated/)
  assert.throws(() => readChangedPaths({ environment: { GITHUB_BASE_REF: 'main' }, gitText: () => { throw new Error('inventory failed') } }), /inventory failed/)
  assert.throws(() => readGitText(['diff'], { spawnGit: () => ({ status: 128, stdout: '' }) }), /git diff exited with 128/)
  assert.equal(readGitText(['diff'], { spawnGit: () => ({ status: 0, stdout: ' path with spaces \0' }) }), ' path with spaces \0')
  const invalids = [
    [value => { value.ci_exact_path_scopes.unknown = structuredClone(value.ci_exact_path_scopes.travel_commerce) }, /must name a declared CI scope/],
    [value => { value.ci_exact_path_scopes.travel_commerce.entries.push(structuredClone(value.ci_exact_path_scopes.travel_commerce.entries[0])) }, /path is duplicated/],
    [value => { value.ci_exact_path_scopes.travel_commerce.entries[0].path = 'README.md' }, /must belong to CI scope/],
    [value => { value.ci_exact_path_scopes.travel_commerce.entries[0].path = 'cloudflare/workers/../worker-configuration.d.ts' }, /canonical repository-relative file path/],
    [value => { value.ci_exact_path_scopes.travel_commerce.entries[0].commands = [] }, /non-empty command array/],
  ]
  for (const [mutate, pattern] of invalids) { const value = structuredClone(contract); mutate(value); assert.throws(() => validateContract(value), pattern) }
  const integration = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts['ci:integration']
  const affectedIndex = integration.indexOf('npm run ci:affected')
  assert.ok(affectedIndex > 0)
  for (const command of ['worktree:check', 'collaboration:contract:check', 'responsibility-flow:check', 'test:responsibility-flow', 'conflict:source']) {
    const index = integration.indexOf(`npm run ${command}`)
    assert.ok(index >= 0 && index < affectedIndex, command)
  }
})
test('affected XR review expands the composite gate and runs the shared check once', async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  const contract = await readContract()
  const plan = selectAffectedCommands([
    'package.json',
    'canvas/src/features/xr-v2/XrV2Renderer.ts',
  ], contract)
  assert.equal(
    pkg.scripts?.['xr-v2:review-ready'],
    'npm run xr-v2:source-runner:test && npm run video-editor:source-runner:test && npm run xr-v2:review-candidate',
  )
  assert.equal(
    pkg.scripts?.['xr-v2:review-candidate'],
    'npm run check && npm run xr-v2:unit && npm run video-editor:unit && npm run video-editor:compatibility && npm run video-editor:source-ready && npm run xr-v2:source-ready && npm -C canvas run test:smoke:xr-v2:browser',
  )
  assert.deepEqual(plan.scopes, ['data_view_browser_adapter', 'agent_mission_control', 'dependencies', 'canvas', 'storage_parent_child_browser', 'xr_v2_video_editor', 'xr_mp4_export', 'xrpl_paid_resource', 'release_tests'])
  assert.deepEqual(plan.unmatchedPaths, [])
  assert.equal(plan.commands.filter(command => command.join(' ') === canvasCheck.join(' ')).length, 1)
  assert.ok(!plan.commands.some(command => command.join(' ') === 'npm run xr-v2:review-ready'))
  assert.deepEqual(plan.commands, [
    ...contract.ci_scopes.data_view_browser_adapter.commands,
    ...contract.ci_command_expansions.find(item => item.command.join(' ') === 'npm run agent-mission:check').steps, ['node', '--test', 'canvas/scripts/lib/mission-authored-state-readiness.test.mjs'],
    canvasCheck,
    ...runtimeCommands, cardGuard,
    ['npm', '--prefix', 'canvas', 'run', 'test:storage-parent-child-browser-smoke'],
    ['node', 'canvas/scripts/run_storage_auth_browser_smoke.mjs'],
    ['npm', 'run', 'xr-v2:source-runner:test'],
    ['npm', 'run', 'video-editor:source-runner:test'],
    ['npm', 'run', 'xr-v2:unit'],
    ['npm', 'run', 'video-editor:unit'],
    ['npm', 'run', 'video-editor:compatibility'],
    ['npm', 'run', 'video-editor:source-ready'],
    ['npm', 'run', 'xr-v2:source-ready'],
    ['npm', '-C', 'canvas', 'run', 'test:smoke:xr-v2:browser'],
    ['node', 'canvas/scripts/run_xr_scene_mp4_browser_smoke.mjs'],
    ['npm', 'run', 'payment:x402:xrpl:source-check'], ...contract.ci_scopes.release_tests.commands,
  ])
  assert.equal(resolveCiCommandTimeoutMs(['npm', 'run', 'check'], contract), 300000)
  assert.equal(resolveCiCommandTimeoutMs(['node', 'canvas/scripts/run_agent_mission_browser_smoke.mjs'], contract), 900000)
  assert.equal(
    resolveCiCommandTimeoutMs(['npm', 'run', 'check:agentic-travel-commerce-platform'], contract),
    900000,
  )
  assert.equal(resolveCiCommandTimeoutMs(['npm', 'run', 'travel-commerce:test'], contract), 900000)
  assert.equal(resolveCiCommandTimeoutMs(['npm', 'run', 'travel-commerce:services:test'], contract), 300000)
  assert.equal(
    resolveCiCommandTimeoutMs(['npm', '-C', 'canvas', 'run', 'test:smoke:xr-v2:browser'], contract),
    900000,
  )
})
test('CI command expansions reject duplicate, self-referential, and cyclic definitions', async () => {
  const contract = await readContract()
  const expansion = contract.ci_command_expansions[0]
  const duplicate = structuredClone(contract)
  duplicate.ci_command_expansions.push(structuredClone(expansion))
  assert.throws(
    () => validateContract(duplicate),
    /ci_command_expansions\[\d+\]\.command is duplicated/,
  )
  const selfReferential = structuredClone(contract)
  selfReferential.ci_command_expansions[0].steps = [structuredClone(expansion.command)]
  assert.throws(
    () => validateContract(selfReferential),
    /ci_command_expansions\[0\]\.steps cannot include its own command/,
  )
  const cyclic = structuredClone(contract)
  const checkCommand = ['npm', 'run', 'check']
  cyclic.ci_command_expansions = [
    { command: structuredClone(expansion.command), steps: [checkCommand] },
    { command: checkCommand, steps: [structuredClone(expansion.command)] },
  ]
  assert.throws(
    () => validateContract(cyclic),
    /ci_command_expansions must not contain a cycle/,
  )
})
test('CI command timeout overrides reject duplicate, undeclared, and invalid definitions', async () => {
  const contract = await readContract()
  const override = contract.ci_command_timeout_overrides[0]
  const duplicate = structuredClone(contract)
  duplicate.ci_command_timeout_overrides.push(structuredClone(override))
  assert.throws(
    () => validateContract(duplicate),
    new RegExp(`ci_command_timeout_overrides\\[${contract.ci_command_timeout_overrides.length}\\]\\.command is duplicated`),
  )
  const undeclared = structuredClone(contract)
  undeclared.ci_command_timeout_overrides[0].command = ['npm', 'run', 'does-not-exist']
  assert.throws(
    () => validateContract(undeclared),
    /ci_command_timeout_overrides\[0\]\.command must be declared by a CI scope or fallback/,
  )
  const invalidTimeout = structuredClone(contract)
  invalidTimeout.ci_command_timeout_overrides[0].timeout_ms = 999
  assert.throws(
    () => validateContract(invalidTimeout),
    /ci_command_timeout_overrides\[0\]\.timeout_ms must be an integer of at least 1000/,
  )
})
test('Agentic ECS source always selects the runtime gate', async () => {
  const contract = await readContract()
  const plan = selectAffectedCommands(['ecs/worldTick.js'], contract)
  assert.deepEqual(plan.scopes, ['runtime'])
  assert.deepEqual(plan.unmatchedPaths, [])
  assert.deepEqual(plan.commands, runtimeCommands)
})
test('surface policy owners always select the focused readiness gate', async () => {
  const contract = await readContract()
  const ownerPaths = [
    'config/surface-registry.json',
    'config/license-registry.json',
    'schemas/surface-registry.v1.schema.json',
    'scripts/surface/publication-gate.mjs',
    'data/surface/ledger/README.md',
    'docs/discoverability-ip-protection-runtime.md',
  ]
  for (const ownerPath of ownerPaths) {
    const plan = selectAffectedCommands([ownerPath], contract)
    assert.ok(plan.scopes.includes('surface_policy'), ownerPath)
    assert.deepEqual(plan.unmatchedPaths, [], ownerPath)
    assert.ok(
      plan.commands.some(command => command.join(' ') === 'npm run surface:verify'),
      ownerPath,
    )
  }
})
test('Rich Media preview timing owners always select schema and browser contract gates', async () => {
  const contract = await readContract()
  const timingOwnerPaths = [
    'canvas/schemas/rich-media-catalog-preview-timing.v1.schema.json',
    'canvas/scripts/lib/rich-media-catalog-preview-timing-schema.mjs',
    'canvas/scripts/validate_rich_media_catalog_preview_timing.mjs',
    'canvas/scripts/__tests__/rich-media-catalog-preview-timing-schema.test.mjs',
    'canvas/scripts/run_rich_media_browser_smoke.mjs',
    'canvas/scripts/verify_rich_media_browser_smoke.py',
    'canvas/src/features/testing/RichMediaBrowserSmokePage.tsx',
    'canvas/src/features/testing/richMediaBrowserSmokeFixtures.json',
    'canvas/src/__tests__/richMediaBrowserSmokeContract.test.ts',
  ]
  for (const ownerPath of timingOwnerPaths) {
    const plan = selectAffectedCommands([ownerPath], contract)
    assert.ok(plan.scopes.includes('rich_media_preview_timing'), ownerPath)
    assert.deepEqual(plan.unmatchedPaths, [], ownerPath)
    assert.ok(plan.commands.some(command => command.join(' ') === (
      'npm --prefix canvas run test:smoke:rich-media:timing-schema'
    )), ownerPath)
    assert.ok(plan.commands.some(command => command.join(' ') === (
      'npm --prefix canvas run test:ci:unit -- richMedia.browserSmokeContract'
    )), ownerPath)
  }
})
test('ready pull request metadata follows slash hash at grammar', async () => {
  const contract = await readContract()
  const metadata = validatePullRequestMetadata(`<!-- CURSOR_AGENT_PR_BODY_BEGIN -->
---
action: /fix
scope: "#canvas.render"
actor: "@codex-task"
base_sha: "0123456789abcdef0123456789abcdef01234567"
---
`, contract)
  assert.equal(metadata.scope, '#canvas.render')
})
test('draft pull requests may omit incomplete metadata', async () => {
  const contract = await readContract()
  assert.equal(validatePullRequestMetadata('', contract, { allowIncomplete: true }), null)
  assert.equal(validatePullRequestMetadata(`---
action: /change
scope: "#replace.with-semantic-scope"
actor: "@replace-with-owner"
base_sha: "replace-with-40-character-origin-main-sha"
---
`, contract, { allowIncomplete: true }), null)
  assert.throws(() => validatePullRequestMetadata('', contract), /must declare collaboration frontmatter/)
})
test('task branches encode one device and semantic scope', async () => {
  const contract = await readContract()
  assert.equal(validateTaskBranch('agent/macbook/canvas-render', contract, '#canvas.render'), 'agent/macbook/canvas-render')
  assert.equal(
    validateTaskBranch('agent/katrinas-macbook-pro.local/canvas-render', contract, '#canvas.render'),
    'agent/katrinas-macbook-pro.local/canvas-render',
  )
  assert.equal(
    validateTaskBranch('agent/build_host/canvas-render', contract, '#canvas.render'),
    'agent/build_host/canvas-render',
  )
  assert.throws(() => validateTaskBranch('feature/canvas-render', contract), /branch must satisfy/)
  assert.throws(() => validateTaskBranch('agent/macbook/canvas/render', contract), /branch must satisfy/)
  assert.throws(() => validateTaskBranch('agent/.local/canvas-render', contract), /branch must satisfy/)
  assert.throws(() => validateTaskBranch('agent/macbook/runtime-contract', contract, '#canvas.render'), /branch scope must be/)
})
test('active pull requests cannot claim the same semantic scope', async () => {
  const contract = await readContract()
  const body = (scope, actor) => `---
action: /change
scope: "${scope}"
actor: "${actor}"
base_sha: "0123456789abcdef0123456789abcdef01234567"
---
`
  const pullRequests = [
    { number: 11, body: body('#canvas.render', '@macbook-codex'), head: { ref: 'agent/macbook/canvas-render' } },
    { number: 12, body: body('#canvas.render', '@desktop-codex'), head: { ref: 'agent/desktop/canvas-render' } },
    { number: 13, body: body('#runtime.contract', '@laptop-codex'), head: { ref: 'agent/laptop/runtime-contract' } },
  ]
  assert.deepEqual(findActiveScopeConflicts(pullRequests, 11, contract), [{
    actor: '@desktop-codex',
    branch: 'agent/desktop/canvas-render',
    number: 12,
    scope: '#canvas.render',
    url: '',
  }])
  assert.deepEqual(findActiveScopeConflicts(pullRequests, 13, contract), [])
})
test('pre-push protection is derived from canonical refs', async () => {
  const contract = await readContract()
  const input = [
    'refs/heads/agent/macbook/canvas-render a refs/heads/agent/macbook/canvas-render b',
    'refs/heads/main c refs/heads/main d',
  ].join('\n')
  assert.deepEqual(findProtectedPushes(input, contract.coordination.protected_push_refs), ['refs/heads/main'])
  const entries = parsePrePushEntries(input)
  assert.equal(entries.length, 2)
  assert.equal(classifyPrePushGate({
    entries: [entries[0]],
    headRevision: 'a',
    headRef: 'refs/heads/agent/macbook/canvas-render',
  }), 'checkout')
  assert.equal(classifyPrePushGate({
    entries: [entries[0]],
    headRevision: 'different',
    headRef: 'refs/heads/agent/macbook/canvas-render',
  }), 'object')
})
test('pre-push integration children cannot inherit repository-local Git routing', () => {
  const original = {
    GIT_DIR: '/repo/.git/worktrees/task',
    GIT_WORK_TREE: '/repo/task',
    GIT_INDEX_FILE: '/repo/.git/worktrees/task/index',
    PATH: '/usr/bin',
  }
  const sanitized = withoutGitLocalEnvironment(
    original,
    'GIT_DIR\nGIT_WORK_TREE\nGIT_INDEX_FILE',
  )
  assert.deepEqual(sanitized, { PATH: '/usr/bin' })
  assert.deepEqual(original, {
    GIT_DIR: '/repo/.git/worktrees/task',
    GIT_WORK_TREE: '/repo/task',
    GIT_INDEX_FILE: '/repo/.git/worktrees/task/index',
    PATH: '/usr/bin',
  })
})
test('storage recovery owners select genuine browser proof', async () => {
  const contract = await readContract()
  for (const path of ['canvas/src/lib/storage/agentic-graph-storage-parent-child-conflict.ts',
    'package.json', 'package-lock.json', 'canvas/package.json', 'canvas/package-lock.json',
    'canvas/src/lib/storage/indexedDbCollectionStore.ts', 'canvas/src/features/source-files/sourceFilesInboundStorageApply.ts',
    'canvas/scripts/verify_storage_parent_child_browser_smoke.mjs', 'canvas/scripts/run_storage_parent_child_browser_smoke.mjs']) {
    const plan = selectAffectedCommands([path], contract)
    assert.ok(plan.commands.some(command => command.join(' ') === 'npm --prefix canvas run test:storage-parent-child-browser-smoke'), path)
  }
  assert.ok(!selectAffectedCommands(['README.md'], contract).commands.some(command => command.includes('test:storage-parent-child-browser-smoke')))
})
test('verified CI expansions preserve script coverage and reject drift, hooks and shell syntax', async () => {
  const contract = await readContract()
  assert.equal(validateExpansionScripts(contract, rootScripts), contract)
  for (const name of ['check', 'runtime:check', 'runtime:test', 'check:agentic-travel-commerce-platform']) {
    assert.throws(() => validateExpansionScripts(contract, { ...rootScripts, [name]: rootScripts[name] + ' && npm run surprise' }), /CI expansion drift/)
    assert.throws(() => validateExpansionScripts(contract, { ...rootScripts, ['pre' + name]: 'node setup.js' }), /lifecycle hooks/)
  }
  const unsafe = structuredClone(contract)
  unsafe.ci_command_expansions.find(value => value.verify_script).steps[0].push('$(unsafe)')
  assert.throws(() => validateExpansionScripts(unsafe, rootScripts), /literal arguments/)
  const plan = selectAffectedCommands(['canvas/src/app/main.ts', 'cloudflare/workers/agentic-graph-storage/storageOAuthFlow.ts'], contract)
  for (const command of [canvasCheck, ['npm', 'run', 'storage:relay:test']])
    assert.equal(plan.commands.filter(value => JSON.stringify(value) === JSON.stringify(command)).length, 1)
  for (const command of rootScripts['check:agentic-travel-commerce-platform'].split(' && '))
    assert.ok(plan.commands.some(value => value.join(' ') === command), command)
})
test('native publication adapter rejects stale successor scope before publishing', async () => {
  const contract = await readContract(); const input = {schema: 'agentic-os/review-body-input/v1', ref: 'agent/macbook/ci-economy',
    body: '---\naction: /fix\nscope: "#ci-economy"\nactor: "@codex-task"\nbase_sha: "0123456789abcdef0123456789abcdef01234567"\n---\n'}
  assert.deepEqual(validateReviewBodyInput(input, contract), {valid: true, scope: '#ci-economy'})
  assert.throws(() => validateReviewBodyInput({...input, ref: 'agent/macbook/ci-successor'}, contract), /scope/)
  assert.throws(() => validateReviewBodyInput({...input, body: ''}, contract), /frontmatter/)
  assert.throws(() => validateReviewBodyInput({...input, execute: true}, contract), /invalid native review input/)
})
