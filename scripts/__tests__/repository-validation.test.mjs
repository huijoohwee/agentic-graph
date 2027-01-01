import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readChangedPaths, readExecutionPartition, partitionAffectedCommands, validateExecutionPartitions, sourcePlanReuse } from '../run-affected-ci.mjs'
import { readContract, resolveCiCommandTimeoutMs, selectAffectedCommands, validateContract } from '../collaboration-contract.mjs'
import { selectValidationChecks, validateValidationPolicy } from '../../node_modules/agentic-os/bin/agentic-os-validation-policy.mjs'

test('nonempty partitions retain independent immutable reuse decisions', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'graph-partition-reuse-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const environment = { AGENTIC_OS_CI_SOURCE_EVIDENCE_DIR: directory,
    GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' }
  const partitions = { standard: [['node', 'standard']], 'extended-123456789abc': [['node', 'browser']],
    'extended-abcdef123456': [] }
  let captures = 0, comparisons = 0, inputDigest = 'a'.repeat(64)
  const verified = { reused: true, inputDigest, runUrl: 'https://example.test/exact-run' }, record = join(directory, 'ci-evidence-reuse.json')
  writeFileSync(record, JSON.stringify(verified))
  const decisions = () => readdirSync(directory).filter(file => file.startsWith('ci-source-reuse-'))
  const options = { environment, log: () => {}, captureInputs: async () => { captures++; return 'exact-inputs' },
    evidence: (args, env) => {
      comparisons++
      assert.equal(args[0], 'capture', 'the test step never asks the provider')
      assert.equal(env.AGENTIC_OS_CI_OWNER_INPUTS, 'exact-inputs')
      writeFileSync(args.find(arg => arg.startsWith('--output=')).slice(9), '{}', { flag: 'wx' })
      return { inputDigest }
    } }
  for (const partition of ['standard', 'extended-123456789abc', 'all'])
    assert.equal((await sourcePlanReuse(partition, partitions, options)).reused, true)
  assert.equal(await sourcePlanReuse('extended-abcdef123456', partitions, options), null)
  assert.equal(captures, 3)
  assert.equal(comparisons, 3)
  assert.equal(decisions().length, 3, 'later partitions must not collide with the first receipt')
  const snapshots = decisions().map(file => [file, readFileSync(join(directory, file), 'utf8')])
  assert.equal(await sourcePlanReuse('standard', partitions, options), null, 'a genuine repeated write falls back to fresh checks')
  for (const [file, bytes] of snapshots) assert.equal(readFileSync(join(directory, file), 'utf8'), bytes)
  const other = name => sourcePlanReuse(name, { [name]: [['node', name]] }, options)
  inputDigest = 'b'.repeat(64)
  const changed = await other('extended-000000000001')
  assert.equal(changed.reused, false, 'inputs that moved after the lookup run fresh checks')
  assert.equal(changed.reason, 'inputs-changed-after-verification')
  inputDigest = undefined
  assert.equal((await other('extended-000000000002')).reused, false, 'an unreadable input never counts as a match')
  writeFileSync(record, JSON.stringify({ reused: false, reason: 'blocked-ci-evidence:evidence-binding:input.sources' }))
  const refused = await other('extended-000000000003')
  assert.equal(refused.reused, false)
  assert.equal(refused.reason, 'blocked-ci-evidence:evidence-binding:input.sources', 'the lookup reason stays visible')
  rmSync(record)
  assert.equal(await other('extended-000000000004'), null, 'no verified record runs fresh checks')
})

test('empty plans and non-main events make no provider or input-capture calls', async () => {
  const environment = { AGENTIC_OS_CI_SOURCE_EVIDENCE_DIR: '/unused',
    GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' }
  let calls = 0
  const forbidden = () => { calls++; return null }
  for (const partitions of [{ standard: [] }, { standard: [], 'extended-123456789abc': [['node', 'other']] }])
    assert.equal(await sourcePlanReuse('standard', partitions, { environment, evidence: forbidden, captureInputs: forbidden }), null)
  for (const override of [{ GITHUB_ACTIONS: 'false' }, { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/heads/task' }, { AGENTIC_OS_CI_SOURCE_EVIDENCE_DIR: '' }])
    assert.equal(await sourcePlanReuse('standard', { standard: [['node', 'check']] }, {
      environment: { ...environment, ...override }, evidence: forbidden, captureInputs: forbidden,
    }), null)
  assert.equal(calls, 0, 'ineligible selection must not capture inputs or contact the provider')
})

test('local affected inventory joins committed, working and untracked paths', () => {
  const paths = readChangedPaths({ environment: {}, gitText: args => {
    if (args.at(-1) === 'origin/main...HEAD') return 'canvas/src/committed.ts\0'
    if (args.at(-1) === 'HEAD') return 'canvas/src/working.ts\0'
    return 'scripts/new.mjs\0'
  } })
  assert.deepEqual(paths, ['canvas/src/committed.ts', 'canvas/src/working.ts', 'scripts/new.mjs'])
})

test('verified event base replaces moving refs and previous-commit guesses', () => {
  const base = 'a'.repeat(40), calls = []
  const paths = readChangedPaths({ baseRevision: base, environment: {
    GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main', GITHUB_EVENT_BEFORE: 'b'.repeat(40),
  }, gitText: args => { calls.push(args); return 'committed.ts\0deleted.ts\0' } })
  assert.deepEqual(calls, [['diff', '--no-renames', '--name-only', '-z', `${base}...HEAD`]])
  assert.deepEqual(paths, ['committed.ts', 'deleted.ts'])
  for (const invalid of ['main', '0'.repeat(40), '--all']) {
    assert.throws(() => readChangedPaths({ baseRevision: invalid, environment: {}, gitText: () => {
      assert.fail('invalid base must fail before Git')
    } }), /invalid validation base/)
  }
})

test('default and protected affected validation share one owner command map', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)))
  const policy = JSON.parse(readFileSync(new URL('../../.agentic-os-validation.json', import.meta.url)))
  assert.equal(pkg.scripts.test, 'npm run ci:affected')
  assert.equal(pkg.scripts['test:all'], 'npm run test:ci --workspace=@agentic-graph/canvas')
  assert.equal(pkg.scripts['ci:affected'], 'node node_modules/agentic-os/bin/agentic-os-validation.mjs run')
  assert.equal(pkg.scripts['ci:affected:source'], 'node ./scripts/run-affected-ci.mjs')
  assert.ok(pkg.scripts['ci:integration'].endsWith('npm run ci:affected'))
  validateValidationPolicy(policy)
  const partitions = partitionAffectedCommands([], await readContract())
  validateExecutionPartitions(partitions, policy)
  assert.deepEqual(policy.fallback, Object.keys(partitions).map(name => `graph-${name}-plan`))
  assert.equal(policy.checks.length, Object.keys(partitions).length)
  for (const [index, partition] of Object.keys(partitions).entries()) {
    const check = policy.checks[index]
    assert.deepEqual(check.command, ['npm', 'run', 'ci:affected:source', '--', `--partition=${partition}`])
    assert.equal(check.reuse, 'local-plan')
    assert.deepEqual(check.inputs, ['*'], 'reuse binds the entire source-selected plan')
    assert.equal(check.timeoutMs, 900000)
  }
  for (const paths of [['canvas/src/scene.ts'], ['unmatched-input'], ['.github/workflows/integration.yml']]) {
    assert.deepEqual(selectValidationChecks(policy, paths).checks.map(check => check.id), policy.fallback)
  }
  for (const check of policy.checks.slice(1)) {
    assert.deepEqual(selectValidationChecks(policy, ['canvas/src/scene.ts'], { only: [check.id] })
      .checks.map(check => check.id), [policy.checks[0].id, check.id],
    'extended validation cannot omit its standard prerequisite')
  }
})

test('Graph adapter and Base dependency changes select the portable grid suite once', async () => {
  const contract = await readContract()
  const suite = 'canvas/src/__tests__/dataViewBrowserAdapter.test.tsx'
  const runSuite = ['env', 'TSX_TSCONFIG_PATH=canvas/tsconfig.json', 'node', '--import', 'tsx', '--test', suite]
  const adapterCommands = paths => {
    const { commands } = selectAffectedCommands(paths, contract)
    return partitionAffectedCommands(commands, contract).standard.filter(command => command.includes(suite))
  }
  const inputs = [
    'package.json', 'package-lock.json', 'canvas/package.json', 'grph-shared/package.json',
    'canvas/src/features/markdown/ui/dataViewBrowserAdapter.tsx', 'canvas/scripts/build-data-view-adapter.mjs', suite,
  ]
  for (const input of inputs) assert.deepEqual(adapterCommands([input]), [runSuite], input)
  assert.deepEqual(adapterCommands(inputs), [runSuite])
  assert.deepEqual(adapterCommands(['README.md', 'canvas/src/app/main.ts']), [])
})

test('execution groups preserve every affected check once and retain contract timeout ownership', async () => {
  const contract = await readContract()
  for (const paths of [
    ['canvas/src/app/main.ts', 'docs/workspace-seeds/agentic-graph-ar-vr-xr-runtime-readiness-demo.md'],
    ['scripts/run-affected-ci.mjs'], ['unknown-input'], [],
  ]) {
    const { commands } = selectAffectedCommands(paths, contract)
    const before = JSON.stringify(commands)
    const partitions = partitionAffectedCommands(commands, contract)
    for (const [name, group] of Object.entries(partitions)) {
      if (name !== 'standard') assert.ok(group.length <= 1, 'long command budgets must never share an aggregate check')
    }
    const actual = Object.values(partitions).flat().map(command => JSON.stringify(command))
    assert.equal(new Set(actual).size, commands.length)
    assert.deepEqual(actual.sort(), commands.map(command => JSON.stringify(command)).sort())
    assert.equal(JSON.stringify(commands), before)
    const nativePolicy = JSON.parse(readFileSync(new URL('../../.agentic-os-validation.json', import.meta.url)))
    assert.deepEqual(nativePolicy.checks.map(check => readExecutionPartition(check.command.slice(4))), Object.keys(partitions))
  }
  const browser = ['node', 'canvas/scripts/run_agent_mission_browser_smoke.mjs']
  const groups = partitionAffectedCommands([browser], contract)
  assert.deepEqual(groups.standard, [])
  assert.deepEqual(groups['extended-5bcce945a301'], [browser])
  assert.deepEqual(partitionAffectedCommands([browser], {
    ...contract, ci_command_timeout_overrides: [...contract.ci_command_timeout_overrides].reverse(),
  }), groups, 'selectors remain bound to exact commands when declarations are reordered')
  const ordinary = structuredClone(contract)
  ordinary.ci_command_timeout_overrides = []
  validateContract(ordinary)
  assert.deepEqual(partitionAffectedCommands([browser], ordinary), { standard: [browser] })
  assert.throws(() => partitionAffectedCommands([browser, browser], contract), /duplicate/)
})

test('declared command budgets fit both native stages and their enclosing checks', async () => {
  const contract = await readContract()
  const policy = JSON.parse(readFileSync(new URL('../../.agentic-os-validation.json', import.meta.url)))
  const commands = contract.ci_command_timeout_overrides.map(entry => entry.command)
  const groups = partitionAffectedCommands(commands, contract)
  assert(contract.ci_command_timeout_ms <= 900000, 'native stages allow at most 15 minutes')
  for (const [partition, group] of Object.entries(groups)) {
    const parent = policy.checks.find(check => readExecutionPartition(check.command.slice(4)) === partition)
    assert(parent, `missing native check for ${partition}`)
    for (const command of group) {
      const timeout = resolveCiCommandTimeoutMs(command, contract)
      assert(timeout <= Math.min(900000, parent.timeoutMs),
        `${command.join(' ')} exceeds its native execution budget`)
    }
  }
})

test('affected CLI defaults to all checks and rejects misspelled or repeated partitions', () => {
  assert.equal(readExecutionPartition([]), 'all')
  for (const value of ['standard', 'extended-5bcce945a301']) assert.equal(readExecutionPartition([`--partition=${value}`]), value)
  for (const args of [['--partition=none'], ['--partition=extended'], ['--partition=standard', '--partition=extended-5bcce945a301'], ['--skip-browser']]) {
    assert.throws(() => readExecutionPartition(args), /accepts only/)
  }
})

test('native partition drift fails before any affected check can be omitted', async () => {
  const contract = await readContract()
  const groups = partitionAffectedCommands([], contract)
  const policy = JSON.parse(readFileSync(new URL('../../.agentic-os-validation.json', import.meta.url)))
  for (const checks of [policy.checks.slice(0, -1), [...policy.checks, policy.checks[0]]]) {
    assert.throws(() => validateExecutionPartitions(groups, { ...policy, checks }), /exactly once/)
  }
  const extra = structuredClone(contract)
  extra.ci_command_timeout_overrides.push({ command: ['npm', 'run', 'spatial-workspace:browser'], timeout_ms: 600000 })
  validateContract(extra)
  assert.throws(() => validateExecutionPartitions(partitionAffectedCommands([], extra), policy), /exactly once/)
  const foreign = structuredClone(policy)
  foreign.checks[0].command = ['npm', 'run', 'unrelated', '--', '--partition=standard']
  assert.throws(() => validateExecutionPartitions(groups, foreign), /source owner/)
})

test('Launch Copilot test-only changes select their executable owner checks', async () => {
  const plan = selectAffectedCommands([
    'canvas/src/__tests__/launchCopilot.test.ts',
    'mcp/__tests__/launch-copilot-contract.test.mjs',
  ], await readContract())
  assert.deepEqual(plan.unmatchedPaths, [])
  assert.deepEqual(plan.commands, [
    ['env', 'TSX_TSCONFIG_PATH=canvas/tsconfig.json', 'node', '--import', 'tsx',
      '--import', './canvas/scripts/source-authority-test-bootstrap.mjs', '--test',
      'canvas/src/__tests__/launchCopilot.test.ts'],
    ['node', '--test', 'mcp/__tests__/launch-copilot-contract.test.mjs'],
  ])
})

test('Launch Copilot runtime changes retain the broader source checks', async () => {
  const contract = await readContract()
  const plan = selectAffectedCommands([
    'mcp/agent-graph/launch-copilot-contract.js',
    'mcp/__tests__/launch-copilot-contract.test.mjs',
  ], contract)
  assert.deepEqual(plan.unmatchedPaths, [])
  assert(plan.commands.some(command => command.join(' ') === 'npm run runtime:test:core'))
  const canvas = selectAffectedCommands(['canvas/src/features/agent-graph/launchCopilotWorkspace.ts'], contract)
  assert(canvas.commands.some(command => command.join(' ') === 'npm run check --workspace=@agentic-graph/canvas'))
})

test('scope-local mapping preserves unmatched fallback and rejects invalid boundaries', async () => {
  const contract = await readContract()
  const plan = selectAffectedCommands(['mcp/__tests__/launch-copilot-contract.test.mjs', 'unknown-input'], contract)
  assert.deepEqual(plan.unmatchedPaths, ['unknown-input'])
  assert(plan.commands.some(command => command.join(' ') === 'npm run runtime:test:core'))
  for (const value of [false, 'true', 1]) {
    const changed = structuredClone(contract)
    changed.ci_exact_path_scopes.runtime.scope_local = value
    assert.throws(() => validateContract(changed), /scope_local must be true/)
  }
})

test('selected CI control checks run first without adding or repeating catalog commands', async () => {
  const contract = await readContract()
  const paths = ['package.json', '.github/workflows/integration.yml', 'scripts/ci-evidence-inputs.mjs']
  const { commands } = selectAffectedCommands(paths, contract)
  const controlKeys = new Set(['collaboration', 'protected_ci_evidence'].flatMap(scope =>
    contract.ci_scopes[scope].commands.map(command => JSON.stringify(command))))
  const controls = commands.filter(command => controlKeys.has(JSON.stringify(command)))
  const groups = partitionAffectedCommands(commands, contract)
  assert.equal(controls.length, 3)
  assert.deepEqual(groups.standard.slice(0, controls.length), controls)
  const ordinary = structuredClone(contract)
  delete ordinary.ci_scopes
  const original = partitionAffectedCommands(commands, ordinary)
  assert.deepEqual(groups.standard.slice(controls.length),
    original.standard.filter(command => !controlKeys.has(JSON.stringify(command))))
  assert.deepEqual(Object.values(groups).flat().map(JSON.stringify).sort(),
    commands.map(JSON.stringify).sort())
  const product = commands.filter(command => !controlKeys.has(JSON.stringify(command)))
  assert.deepEqual(partitionAffectedCommands(product, contract), partitionAffectedCommands(product, ordinary))
})

test('measured slow checks are isolated without raising their command timeout', async () => {
  const contract = await readContract()
  const policy = JSON.parse(readFileSync(new URL('../../.agentic-os-validation.json', import.meta.url)))
  const isolated = contract.ci_command_timeout_overrides.filter(row => row.timeout_ms === contract.ci_command_timeout_ms)
  assert.equal(isolated.length, 4)
  assert.equal(resolveCiCommandTimeoutMs(['npm', 'run', 'spatial-workspace:full-app'], contract), 600000)
  const ordinary = { ...contract, ci_command_timeout_overrides: [] }
  const commands = isolated.map(row => row.command)
  const groups = partitionAffectedCommands(commands, contract)
  validateExecutionPartitions(groups, policy)
  for (const { command } of isolated) {
    assert.equal(resolveCiCommandTimeoutMs(command, contract), resolveCiCommandTimeoutMs(command, ordinary))
    const key = JSON.stringify(command)
    assert(!groups.standard.some(row => JSON.stringify(row) === key))
    assert.equal(Object.values(groups).flat().filter(row => JSON.stringify(row) === key).length, 1)
  }
})
