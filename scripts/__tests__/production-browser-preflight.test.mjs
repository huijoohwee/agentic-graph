import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { canonicalJson, createRepositoryProfile } from 'agentic-os'
import YAML from 'yaml'
import { historyArtifactName, assertPriorBrowserRun, priorRunRequiresJobHistory } from '../production-browser-history.mjs'
import { browserArtifactDigest, inspectBrowserInput, verifyStaticAssetRevalidation } from '../production-browser-preflight.mjs'
import { productionMirrorArtifactEntries } from '../production-mirror-artifact-entries.mjs'
import './production-prompt-catalog.test.mjs'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { openWorkspaceFolder, readVisibleWorkspaceSeedInventory } from '../production-workspace-inventory.mjs'

test('production inventory expands actual directory disclosures without selecting a folder', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const bundle = await build({ bundle: true, write: false, minify: true, platform: 'browser',
    tsconfig: root + 'canvas/tsconfig.json', define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { TreeScope, TreeRow, TreeDisclosure, TreeFileButton } from 'agentic-design-system/react/tree';
      import { MarkdownFileTreeRowButton } from './canvas/src/features/markdown-workspace/MarkdownFileTreeRowButton';
      const select = () => { document.body.dataset.unexpectedSelection = 'true' };
      // The same row markup MarkdownFileTree renders for the Source Files explorer.
      const tree = [['docs', [['workspace-seeds', ['alpha.md', 'beta.md', ['nested', ['unrelated.md']]]]]]];
      const flatten = (nodes, parent, depth) => nodes.flatMap(node => {
        const [name, children] = Array.isArray(node) ? node : [node];
        const key = parent + '/' + name;
        return [{ key, depth }, ...flatten(children || [], key, depth + 1)];
      });
      function Entry({ node, parent }) {
        const [expanded, setExpanded] = useState(false);
        const [name, children] = Array.isArray(node) ? node : [node];
        const path = parent + '/' + name, label = (children ? 'Folder ' : 'File ') + name;
        return <li>
          <TreeRow rowKey={path} label={label} onSelectAncestor={select}>
            {children ? <TreeDisclosure name={name} expanded={expanded} onToggle={() => setExpanded(value => !value)} />
              : <TreeFileButton name={name} selected={false} onSelect={select} />}
            <MarkdownFileTreeRowButton ariaLabel={label} isActive={false} onClick={select} onContextMenu={select}>{name}</MarkdownFileTreeRowButton>
          </TreeRow>
          {children && expanded && <section aria-label={'Contents of folder ' + name}>
            <ul className="agentic-tree">{children.map(child => <Entry key={child} node={child} parent={path} />)}</ul>
          </section>}
        </li>;
      }
      createRoot(document.querySelector('main')).render(<TreeScope rows={flatten(tree, '', 0)}>
        <ul className="agentic-tree">{tree.map(node => <Entry key={node} node={node} parent="" />)}</ul>
      </TreeScope>);
    ` } })
  assert.ok(bundle.outputFiles[0].contents.length < 500_000)
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    await page.setContent('<!doctype html><html><body><main></main></body></html>')
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await openWorkspaceFolder(page, 'docs', 1500)
    const seeds = await openWorkspaceFolder(page, 'workspace-seeds', 1500)
    await openWorkspaceFolder(page, 'workspace-seeds', 1500)
    await openWorkspaceFolder(page, 'nested', 1500)
    assert.deepEqual(await readVisibleWorkspaceSeedInventory(seeds), ['alpha.md', 'beta.md'])
    assert.equal(await page.locator('body').getAttribute('data-unexpected-selection'), null)
    assert.equal(await page.getByRole('button', { name: 'Collapse folder workspace-seeds', exact: true }).getAttribute('aria-expanded'), 'true')
    await page.locator('section[aria-label="File beta.md"]').evaluate(row => { row.hidden = true })
    assert.deepEqual(await readVisibleWorkspaceSeedInventory(seeds), ['alpha.md'], 'hidden rows cannot satisfy inventory proof')
    await page.locator('section[aria-label="File alpha.md"]').evaluate(row => row.parentElement.append(row.cloneNode(true)))
    assert.deepEqual(await readVisibleWorkspaceSeedInventory(seeds), ['alpha.md', 'alpha.md'], 'duplicate rows must remain visible to exact inventory comparison')
  } finally { await browser.close() }
})

test('browser history refuses failed, interrupted, active, self, and unprotected attempts', () => {
  const run = { id: 41, head_sha: 'a'.repeat(40), path: '.github/workflows/release.yml', event: 'workflow_dispatch',
    head_branch: 'main', status: 'completed', conclusion: 'success' }
  assert.doesNotThrow(() => assertPriorBrowserRun(run, '42'))
  for (const change of [{ conclusion: 'failure' }, { conclusion: 'cancelled' }, { conclusion: null },
    { status: 'in_progress' }, { id: 42 }, { head_sha: 'invalid' }, { head_branch: 'candidate' },
    { event: 'pull_request' }, { path: '.github/workflows/untrusted.yml' }]) {
    assert.throws(() => assertPriorBrowserRun({ ...run, ...change }, '42'))
  }
})

test('history keys bind source, docs and execution configuration with canonical ordering', () => {
  const binding = { sourceTree: 'a'.repeat(40), docsTree: 'b'.repeat(40), check: 'isolated-browser-v1', runtime: { node: '22', platform: 'linux' } }
  const name = historyArtifactName(binding)
  assert.equal(name, historyArtifactName({ runtime: { platform: 'linux', node: '22' }, check: binding.check, docsTree: binding.docsTree, sourceTree: binding.sourceTree }))
  assert.notEqual(name, historyArtifactName({ ...binding, docsTree: 'c'.repeat(40) }))
  assert.notEqual(name, historyArtifactName({ ...binding, sourceTree: 'd'.repeat(40) }))
  assert.notEqual(name, historyArtifactName({ ...binding, runtime: { ...binding.runtime, node: '24' } }))
})

test('passed browser history survives authorization, rollback identity, Dev, preflight, or mirror publication stops, never mutation or failed browser verification', () => {
  const run = { id: 41, run_attempt: 1, head_sha: 'a'.repeat(40), path: '.github/workflows/release.yml',
    event: 'workflow_dispatch', head_branch: 'main', status: 'completed', conclusion: 'failure' }
  const job = (name, conclusion, steps = []) => ({ name, conclusion, steps, run_id: run.id,
    run_attempt: run.run_attempt, head_sha: run.head_sha, status: 'completed' })
  const publication = 'Publish exact mirror through protected Git PR'
  const skipped = ['Deploy exact mirror via Wrangler and record Pages attempt', 'Capture authoritative candidate deployment',
    'Record exact Pages deployment receipt', 'Upload and activate exact-candidate travel mesh versions',
    'Reconcile canonical docs into D1', 'Publish exact canonical documents through the storage owner',
    'Restore exact prior travel mesh versions',
    'Roll back Pages to exact last-known-good deployment', 'Restore and reconcile last-known-good D1 state']
  const authorization = 'Record exact human authorization and claim release controller'
  const rollbackIdentity = 'Revalidate last-known-good rollback identity'
  const devPromotion = 'Promote isolated Pages Dev and verify shared data views'
  const preflight = 'Preflight protected travel mesh without mutation'
  const attemptGuard = 'Require an exact successful deployment attempt'
  const step = (name, conclusion) => ({ name, status: 'completed', conclusion })
  const stopCases = [
    { name: 'authorization', authorization: 'failure', rollbackIdentity: 'skipped', devPromotion: 'skipped', preflight: 'skipped', publication: 'skipped' },
    { name: 'rollback identity', authorization: 'success', rollbackIdentity: 'failure', devPromotion: 'skipped', preflight: 'skipped', publication: 'skipped' },
    { name: 'Dev promotion', authorization: 'success', rollbackIdentity: 'success', devPromotion: 'failure', preflight: 'skipped', publication: 'skipped' },
    { name: 'read-only preflight', authorization: 'success', rollbackIdentity: 'success', devPromotion: 'success', preflight: 'failure', publication: 'skipped' },
    { name: 'mirror publication', authorization: 'success', rollbackIdentity: 'success', devPromotion: 'success', preflight: 'success', publication: 'failure' },
  ]
  for (const stop of stopCases) {
    const makeJobs = () => [job('Verify Release Candidate', 'success'),
      job('Human-Authorized Deploy, Verify, And Publish Mirror', 'failure', [
        step(authorization, stop.authorization), step(rollbackIdentity, stop.rollbackIdentity),
        step(devPromotion, stop.devPromotion), step(preflight, stop.preflight), step(publication, stop.publication),
        ...skipped.map(name => step(name, 'skipped')), step(attemptGuard, 'failure'),
      ])]
    const jobs = makeJobs()
    assert.doesNotThrow(() => assertPriorBrowserRun(run, '42', jobs))
    const mutateStep = (name, change) => value => Object.assign(value[1].steps.find(item => item.name === name), change)
    const expected = { [authorization]: stop.authorization, [rollbackIdentity]: stop.rollbackIdentity,
      [devPromotion]: stop.devPromotion, [preflight]: stop.preflight, [publication]: stop.publication }
    const invalidConclusions = (name, conclusion) => ['success', 'skipped', 'failure', 'cancelled', null]
      .filter(value => value !== conclusion).map(value => mutateStep(name, { conclusion: value }))
    for (const mutate of [
      value => { value[0].conclusion = 'failure' },
      value => { value[0].head_sha = 'b'.repeat(40) },
      value => { value[1].run_id = 40 },
      value => { value[1].run_attempt = 2 },
      value => { value[1].status = 'in_progress' },
      value => { value.push(value[0]) },
      value => { value[1].steps.push(step('Unknown failure', 'failure')) },
      ...[authorization, rollbackIdentity, devPromotion, preflight, publication, attemptGuard, ...skipped].flatMap(name => [
        value => { value[1].steps = value[1].steps.filter(item => item.name !== name) },
        value => { value[1].steps.push(structuredClone(value[1].steps.find(item => item.name === name))) },
        mutateStep(name, { status: 'in_progress' }),
      ]),
      ...Object.entries(expected).flatMap(([name, conclusion]) => invalidConclusions(name, conclusion)),
      ...['success', 'skipped', 'cancelled', null].map(conclusion => mutateStep(attemptGuard, { conclusion })),
      ...skipped.flatMap(name => ['success', 'failure', 'cancelled', null].map(conclusion => mutateStep(name, { conclusion }))),
    ]) {
      const changed = makeJobs(); mutate(changed)
      assert.throws(() => assertPriorBrowserRun(run, '42', changed), stop.name)
    }
    assert.throws(() => assertPriorBrowserRun({ ...run, conclusion: 'cancelled' }, '42', makeJobs()))
  }
})

test('browser history accepts only cancellation before a protected deploy begins', () => {
  const run = { id: 41, run_attempt: 4, head_sha: 'a'.repeat(40), path: '.github/workflows/release.yml',
    event: 'workflow_dispatch', head_branch: 'main', status: 'completed', conclusion: 'cancelled' }
  const job = (name, conclusion, steps = []) => ({ name, conclusion, steps, run_id: run.id,
    run_attempt: run.run_attempt, head_sha: run.head_sha, status: 'completed' })
  const jobs = [
    job('Verify Release Candidate', 'success'),
    job('Human-Authorized Deploy, Verify, And Publish Mirror', 'cancelled'),
  ]
  assert.doesNotThrow(() => assertPriorBrowserRun(run, '42', jobs))
  assert.throws(() => assertPriorBrowserRun(run, '42', [
    jobs[0], job('Human-Authorized Deploy, Verify, And Publish Mirror', 'cancelled', [{ name: 'Set up job' }]),
  ]))
  assert.throws(() => assertPriorBrowserRun(run, '42', [
    job('Verify Release Candidate', 'failure'), jobs[1],
  ]))
  assert.throws(() => assertPriorBrowserRun(run, '42', [
    jobs[0], job('Human-Authorized Deploy, Verify, And Publish Mirror', 'failure'),
  ]))
})

test('passed browser history survives only a bounded neutral post-browser verification failure', () => {
  const run = { id: 41, run_attempt: 1, head_sha: 'a'.repeat(40), path: '.github/workflows/release.yml',
    event: 'workflow_dispatch', head_branch: 'main', status: 'completed', conclusion: 'failure' }
  const job = (name, conclusion, steps = []) => ({ name, conclusion, steps, run_id: run.id,
    run_attempt: run.run_attempt, head_sha: run.head_sha, status: 'completed' })
  const step = (name, conclusion) => ({ name, status: 'completed', conclusion })
  const gate = 'Run isolated browser gate before production authorization'
  const ledger = 'Retain browser ledger and bounded diagnostics'
  const neutralFailures = ['Bind immutable production candidate', 'Create neutral release lifecycle receipts',
    'Upload production authorization evidence', 'Persist pre-authorization lifecycle receipts',
    'Stage complete verified release artifact', 'Upload verified release artifact']
  const makeJobs = failure => {
    let failed = false
    const verifySteps = [
      step('Restore protected browser attempt history', 'success'),
      step('Prepare isolated browser candidate', 'success'),
      step('Retain browser attempt before execution', 'success'),
      step(gate, 'success'),
      step(ledger, 'success'),
      ...neutralFailures.map(name => {
        if (name === failure) { failed = true; return step(name, 'failure') }
        return step(name, failed ? 'skipped' : 'success')
      }),
      step('Post Checkout exact protected main commit', 'success'),
      step('Complete job', 'success'),
    ]
    return [job('Verify Release Candidate', 'failure', verifySteps),
      job('Human-Authorized Deploy, Verify, And Publish Mirror', 'skipped')]
  }
  for (const failure of neutralFailures) {
    assert.doesNotThrow(() => assertPriorBrowserRun(run, '42', makeJobs(failure)), failure)
  }
  const jobs = makeJobs('Create neutral release lifecycle receipts')
  const verifyStep = (value, name) => value[0].steps.find(item => item.name === name)
  const invalid = [
    value => { value[0].conclusion = 'success' },
    value => { value[1].conclusion = 'failure' },
    value => { value[1].conclusion = 'cancelled' },
    value => { value[1].steps.push(step('Set up job', 'success')) },
    value => { value[0].steps = value[0].steps.filter(item => item.name !== gate) },
    value => { value[0].steps.push(structuredClone(verifyStep(value, gate))) },
    value => { verifyStep(value, gate).conclusion = 'failure' },
    value => { verifyStep(value, ledger).conclusion = 'skipped' },
    value => { verifyStep(value, 'Restore protected browser attempt history').conclusion = 'failure' },
    value => { verifyStep(value, 'Create neutral release lifecycle receipts').name = 'Unknown neutral failure' },
    value => { value[0].steps.push(step('Upload verified release artifact', 'failure')) },
    value => { verifyStep(value, 'Upload production authorization evidence').conclusion = 'success' },
    value => { verifyStep(value, 'Post Checkout exact protected main commit').conclusion = 'failure' },
  ]
  for (const mutate of invalid) {
    const changed = structuredClone(jobs)
    mutate(changed)
    assert.throws(() => assertPriorBrowserRun(run, '42', changed))
  }
})

test('restore fetches exact job history for failed or cancelled prior runs', () => {
  const base = { status: 'completed', conclusion: 'failure' }
  assert.equal(priorRunRequiresJobHistory(base), true)
  assert.equal(priorRunRequiresJobHistory({ ...base, conclusion: 'cancelled' }), true)
  assert.equal(priorRunRequiresJobHistory({ ...base, conclusion: 'success' }), false)
})

test('artifact identity detects changed browser bytes and rejects symlink substitutions', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-artifact-check-'))
  try {
    for (const entry of [...productionMirrorArtifactEntries, 'content/singabldr/index.html', 'content/singabldr/manifest.webmanifest', 'content/singabldr/sw.js']) {
      const target = path.join(root, entry)
      await fs.mkdir(path.dirname(target), { recursive: true })
      if (path.extname(entry)) await fs.writeFile(target, `fixture:${entry}`)
      else await fs.mkdir(target, { recursive: true })
    }
    const script = path.join(root, 'content/agentic-graph/main.js')
    await fs.writeFile(script, 'console.log("first")')
    const before = await browserArtifactDigest(root)
    await fs.writeFile(script, 'console.log("corrected")')
    assert.notEqual(await browserArtifactDigest(root), before)
    // A real site holds thousands of files, past the size limit for governance records.
    const assets = path.join(root, 'content/agentic-graph/assets')
    await fs.mkdir(assets, { recursive: true })
    await Promise.all(Array.from({ length: 4000 }, (_, index) => fs.writeFile(path.join(assets, `chunk-${index}.js`), '')))
    assert.match(await browserArtifactDigest(root), /^[0-9a-f]{64}$/)
    await fs.unlink(script); await fs.symlink('/etc/hosts', script)
    await assert.rejects(browserArtifactDigest(root), /symlinks/)
  } finally { await fs.rm(root, { recursive: true, force: true }) }
})

test('preflight refuses an unbound or relative candidate before reading its artifacts', async () => {
  await assert.rejects(inspectBrowserInput({ schema: 'wrong', artifactRoot: '/tmp', docsRoot: '/tmp' }))
  await assert.rejects(inspectBrowserInput({ schema: 'agentic-graph/browser-preflight-input/v1', artifactRoot: 'relative', docsRoot: '/tmp' }), /absolute/)
})

test('preflight rejects the production 304-to-503 regression before browser execution', async () => {
  const url = 'https://airvio.co/agentic-graph/assets/candidate/main.js'
  const calls = []
  const dispatch = async request => {
    calls.push({ method: request.method, validator: request.headers.get('if-none-match') })
    return request.headers.has('if-none-match')
      ? new Response(null, { status: 304, headers: { etag: '"candidate"' } })
      : new Response('export default 1', { headers: { etag: '"candidate"', 'content-type': 'application/javascript' } })
  }
  await verifyStaticAssetRevalidation(dispatch, url)
  assert.deepEqual(calls, [{ method: 'GET', validator: null }, { method: 'GET', validator: '"candidate"' }, { method: 'HEAD', validator: '"candidate"' }])
  await assert.rejects(verifyStaticAssetRevalidation(async request => request.headers.has('if-none-match')
    ? new Response('unavailable', { status: 503 }) : dispatch(request), url), /must preserve 304/)
})

test('a fresh runner authenticates native setup before the real gate can execute a check', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-native-setup-'))
  const root = path.join(parent, 'repo')
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const save = (file, value) => fs.writeFile(file, canonicalJson(value) + '\n')
  try {
    await fs.mkdir(root)
    git('init', '-q', '--initial-branch=main')
    git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid')
    const profile = createRepositoryProfile({ repository: 'github.com/example/browser-fixture',
      canonical: { localRef: 'refs/heads/main', remoteRef: 'refs/remotes/origin/main' },
      adapters: { repository: { id: 'git', version: '1' }, provider: null }, capabilities: [], requiredChecks: [] })
    await save(path.join(root, '.agentic-os.json'), profile)
    await save(path.join(root, '.agentic-os-flight.json'), { schema: 'agentic-os/flight-requirements/v3',
      maxAgeSeconds: 900, operations: ['publication', 'production-activation'], requirements: [], checks: [{
        id: 'browser-fixture', owner: 'fixture', kind: 'browser', operations: ['production-activation'],
        script: 'check.mjs', args: [], environment: ['PROBE_OUTPUT'], timeoutMs: 2000 }] })
    await fs.writeFile(path.join(root, 'check.mjs'), "import {writeFileSync} from 'node:fs'; writeFileSync(process.env.PROBE_OUTPUT, 'executed');\n")
    await fs.writeFile(path.join(root, '.gitignore'), 'node_modules/\n')
    git('add', '.'); git('commit', '-qm', 'fixture')
    const sha = git('rev-parse', 'HEAD')
    // Synthetic protected refs belong only to this disposable fixture, never a release checkout.
    git('update-ref', 'refs/remotes/origin/main', sha)
    const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('agentic-os'))), '..')
    const installation = path.join(root, 'node_modules/agentic-os')
    await fs.cp(packageRoot, installation, { recursive: true })
    const cli = path.join(installation, 'bin/agentic-os.mjs'), context = path.join(parent, 'context.json')
    await save(context, { schema: 'agentic-os/flight-check-context/v1', sourceRevision: sha,
      artifactDigest: 'a'.repeat(64), configurationDigest: 'b'.repeat(64) })
    const args = [cli, 'flight', 'gate', '--operation=production-activation', `--context=${context}`]
    const options = { cwd: root, encoding: 'utf8', timeout: 30000, env: { ...process.env, PROBE_OUTPUT: path.join(parent, 'observed') } }
    const missing = spawnSync(process.execPath, args, options)
    assert.equal(missing.status, 1); assert.match(missing.stderr, /blocked-repository-trust-missing/)
    execFileSync(process.execPath, [cli, 'setup'], options)
    const checked = spawnSync(process.execPath, args, options)
    assert.equal(checked.status, 0, checked.stdout + checked.stderr)
    const report = JSON.parse(checked.stdout)
    assert.equal(report.checks[0].outcome, 'passed'); assert.equal(report.authorizesEffects, false)
    assert.equal(await fs.readFile(options.env.PROBE_OUTPUT, 'utf8'), 'executed')
  } finally { await fs.rm(parent, { recursive: true, force: true }) }
})

test('release retains an attempt before running the gate and cannot authorize a failed gate', async () => {
  const workflow = YAML.parse(await fs.readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8'))
  const steps = workflow.jobs.verify.steps, names = steps.map(step => step.name)
  const order = ['Install dependencies', 'Initialize native release gate trust',
    'Restore protected browser attempt history', 'Reverify exact candidate',
    'Build and sync verified candidate', 'Prepare isolated browser candidate',
    'Retain browser attempt before execution', 'Run isolated browser gate before production authorization',
    'Retain browser ledger and bounded diagnostics', 'Bind immutable production candidate']
  const indices = order.map(name => { const index = names.indexOf(name); assert.ok(index >= 0, name); return index })
  assert.deepEqual(indices, [...indices].sort((a, b) => a - b))
  const setup = steps.find(step => step.name === 'Initialize native release gate trust')
  assert.match(setup.run, /git fetch origin main/)
  assert.match(setup.run, /git switch main/)
  assert.match(setup.run, /npm run agentic-os:setup/)
  assert.equal(setup['continue-on-error'], undefined)
  const gate = steps.find(step => step.id === 'browser_gate')
  assert.equal(gate['continue-on-error'], undefined)
  assert.equal(gate.if, undefined)
  assert.match(gate.run, /flight gate --operation=production-activation/)
  assert.equal(workflow.jobs.deploy.needs, 'verify')
  const live = workflow.jobs.deploy.steps.find(step => step.id === 'fidelity')
  assert.doesNotMatch(live.run, /for |sleep |continue-on-error/)
  assert.match(live.run, /2>.*production-fidelity-diagnostics/)
})
