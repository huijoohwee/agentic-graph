import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { applySheetsSync, createSheetsArtifact, editorFiles, loadSheetsPin, officeFiles, onDemandFiles, planSheetsSync, resolveSheetsSource, verifySheetsRoute, SHEETS_CSP, sheetsHeaders, sheetsRedirects } from '../production-sheets.mjs'
import { buildAgenticGraphRedirects } from '../production-pages-routing.mjs'
import { buildAgentReadyHeaders } from '../pages-mirror-headers.mjs'
import { productionMirrorArtifactEntries } from '../production-mirror-artifact-entries.mjs'
const sha = b => createHash('sha256').update(b).digest('hex')
const names = ['app.mjs', 'core.mjs', 'formula.mjs', 'index.html', 'LICENSE', 'LICENSE.design-system', 'manifest.webmanifest', 'schema.mjs', 'shared-ui-profile.css', 'storage.mjs', 'styles.css', 'sw.js']
async function fixture(t, assetNames = names, { sizes = {}, ...claims } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sheets-release-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const sourceRoot = path.join(root, 'source'), mirrorRoot = path.join(root, 'mirror')
  await fs.mkdir(path.join(sourceRoot, 'sheets/dist'), { recursive: true })
  const bodies = new Map(assetNames.map(name => [name, Buffer.from(name)]))
  for (const [name, bytes] of Object.entries(sizes)) bodies.set(name, Buffer.alloc(bytes, name))
  bodies.set('index.html', Buffer.from('<html><head><link rel="manifest" href="./manifest.webmanifest"></head><body>Workbook</body></html>'))
  const files = [...bodies].map(([path, body]) => ({ path, bytes: body.length, sha256: sha(body) }))
  const inputs = [{ path: 'sheets/input.txt', bytes: 5, sha256: sha('input') }]
  const manifest = { schema: 'sheets/artifact/v1', contract: 'sheets/workbook/v1', sourceDigest: sha(JSON.stringify(inputs)), inputs,
    designSystem: { profileSha256: sha(bodies.get('shared-ui-profile.css')), licenseSha256: sha(bodies.get('LICENSE.design-system')) },
    files, artifactDigest: sha(JSON.stringify(files)), totalBytes: files.reduce((sum, row) => sum + row.bytes, 0) }
  Object.assign(manifest, typeof claims.claim === 'function' ? claims.claim(files) : {})
  bodies.set('artifact-manifest.json', Buffer.from(JSON.stringify(manifest)))
  for (const [name, body] of bodies) await fs.writeFile(path.join(sourceRoot, 'sheets/dist', name), body)
  await fs.writeFile(path.join(sourceRoot, 'sheets/input.txt'), 'input')
  const git = args => execFileSync('git', args, { cwd: sourceRoot, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  git(['init', '-q']); git(['add', '.']); git(['-c', 'user.name=Sheets Test', '-c', 'user.email=sheets@example.invalid', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'fixture'])
  const pin = { schema: 'agentic-graph/sheets-source/v1', repository: 'https://github.com/huijoohwee/agentic-sheets', revision: git(['rev-parse', 'HEAD']) }
  return { root, sourceRoot, mirrorRoot, pin, bodies }
}
test('immutable source, ownership, deterministic sync and tamper rejection', async t => {
  const f = await fixture(t), args = { ...f, graphRoot: f.sourceRoot }
  await assert.rejects(planSheetsSync({ ...args, pin: { ...f.pin, repository: 'https://github.com/huijoohwee/agentic-base' } }), /Invalid Sheets source pin/)
  const plan = await planSheetsSync(args)
  assert.equal(plan.artifact.route.sourceRepository, f.pin.repository)
  assert.equal(plan.toCopy.length, 14); await applySheetsSync(plan)
  assert.equal((await planSheetsSync(args)).hasDrift, false)
  await fs.writeFile(path.join(f.sourceRoot, 'sheets/dist/app.mjs'), 'dirty draft')
  assert.equal((await planSheetsSync(args)).hasDrift, false)
  await fs.writeFile(path.join(plan.targetRoot, 'user-data.json'), '{}')
  await assert.rejects(planSheetsSync(args), /Unowned/)
  await fs.rm(path.join(plan.targetRoot, 'user-data.json'))
  await fs.rm(path.join(plan.targetRoot, 'sheets-route.json'))
  await assert.rejects(planSheetsSync(args))
})
test('a panel release upgrades and rolls back the prior inventory without removing changed bytes', async t => {
  const old = await fixture(t)
  const current = await fixture(t, [...names, 'floating-panel.mjs'].sort((a, b) => a.localeCompare(b)))
  const args = source => ({ ...source, graphRoot: source.sourceRoot, mirrorRoot: old.mirrorRoot })
  await applySheetsSync(await planSheetsSync(args(old)))
  const upgrade = await planSheetsSync(args(current))
  const module = path.join(upgrade.targetRoot, 'floating-panel.mjs')
  await fs.writeFile(module, 'unowned')
  await assert.rejects(planSheetsSync(args(current)), /ownership mismatch/)
  await fs.writeFile(module, current.bodies.get('floating-panel.mjs'))
  await applySheetsSync(await planSheetsSync(args(current)))
  assert.equal((await planSheetsSync(args(current))).hasDrift, false)
  const rollback = await planSheetsSync(args(old))
  await fs.writeFile(module, 'changed')
  await assert.rejects(applySheetsSync(rollback), /Changed Sheets panel asset/)
  assert.equal(await fs.readFile(module, 'utf8'), 'changed')
  await fs.writeFile(module, current.bodies.get('floating-panel.mjs'))
  await applySheetsSync(rollback)
  await applySheetsSync(rollback)
  assert.equal((await planSheetsSync(args(old))).hasDrift, false)
  await assert.rejects(fs.stat(module), { code: 'ENOENT' })
  const unexpected = await fixture(t, [...names, 'other.mjs'])
  await assert.rejects(planSheetsSync(args(unexpected)), /Invalid Sheets artifact file inventory/)
})
test('native panel modules upgrade and roll back to the single-module panel inventory', async t => {
  const bundled = [...names, 'floating-panel.mjs']
  const modules = ['collection-layout.js', 'floating-panel.js', 'icons.json', 'panel-section.js', 'skills-commands.js', 'toolbar-icons.js']
  const old = await fixture(t, bundled.sort((a, b) => a.localeCompare(b)))
  const current = await fixture(t, [...bundled, ...modules].sort((a, b) => a.localeCompare(b)))
  const plan = source => planSheetsSync({ ...source, graphRoot: source.sourceRoot, mirrorRoot: old.mirrorRoot })
  await applySheetsSync(await plan(old))
  const upgrade = await plan(current)
  const first = path.join(upgrade.targetRoot, modules[0])
  await fs.writeFile(first, current.bodies.get(modules[0]))
  await applySheetsSync(await plan(current))
  const rollback = await plan(old)
  assert.deepEqual(rollback.obsoletePanels.map(row => row.path).sort(), [...modules].sort())
  await fs.writeFile(first, 'modified')
  await assert.rejects(applySheetsSync(rollback), /Changed Sheets panel asset/)
  await fs.writeFile(first, current.bodies.get(modules[0]))
  await applySheetsSync(await plan(old))
  assert.equal((await plan(old)).hasDrift, false)
  for (const name of modules) await assert.rejects(fs.stat(path.join(upgrade.targetRoot, name)), { code: 'ENOENT' })
})
// The editor release adds the digest file the browser reads in place of the manifest.
const editor = async (t, options = {}) => {
  const f = await fixture(t, editorFiles, { claim, ...options })
  const { artifactDigest } = JSON.parse(f.bodies.get('artifact-manifest.json'))
  const identity = Buffer.from(options.identity ?? JSON.stringify({ artifactDigest }) + '\n')
  await fs.writeFile(path.join(f.sourceRoot, 'sheets/dist/artifact-digest.json'), identity)
  const git = args => execFileSync('git', args, { cwd: f.sourceRoot, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  git(['add', '.']); git(['-c', 'user.name=Sheets Test', '-c', 'user.email=sheets@example.invalid', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'digest'])
  f.bodies.set('artifact-digest.json', identity)
  return { ...f, pin: { ...f.pin, revision: git(['rev-parse', 'HEAD']) } }
}
const installBytes = files => files.filter(({ path }) => !files.some(row => row.path === `${path}.gz`) && !onDemandFiles.includes(path.replace('.gz', '')))
  .reduce((sum, row) => sum + row.bytes, 0)
const claim = files => ({ installAssetBytes: installBytes(files) })
test('the office workbook release upgrades from the panel release, recovers from a partial copy and rolls back', async t => {
  const panel = [...names, 'collection-layout.js', 'floating-panel.js', 'floating-panel.mjs', 'icons.json', 'panel-section.js', 'skills-commands.js', 'toolbar-icons.js']
  const old = await fixture(t, panel.sort((a, b) => a.localeCompare(b))), current = await fixture(t, officeFiles, { claim })
  const plan = source => planSheetsSync({ ...source, graphRoot: source.sourceRoot, mirrorRoot: old.mirrorRoot })
  await applySheetsSync(await plan(old))
  const upgrade = await plan(current), partial = path.join(upgrade.targetRoot, 'graph-slides.mjs.gz')
  assert.deepEqual(upgrade.obsoletePanels, [])
  await fs.writeFile(partial, 'unowned')
  await assert.rejects(plan(current), /ownership mismatch/)
  await fs.writeFile(partial, current.bodies.get('graph-slides.mjs.gz'))
  await applySheetsSync(await plan(current))
  assert.equal((await plan(current)).hasDrift, false)
  await applySheetsSync(await plan(old))
  assert.equal((await plan(old)).hasDrift, false)
  assert.equal((await fs.readdir(upgrade.targetRoot)).length, panel.length + 2)
})
test('the install limit counts packed copies and leaves out on-demand files', async t => {
  const create = async (sizes, edit = claim) => { const f = await fixture(t, officeFiles, { sizes, claim: edit }); return createSheetsArtifact({ ...f, graphRoot: f.sourceRoot }) }
  // Raw files and on-demand files may take the total well past the install limit.
  const { manifest } = await create({ 'browser-data-view.js': 434_000, 'workbench.mjs': 60_000, 'graph-slides.mjs.gz': 300_000 })
  assert.ok(manifest.totalBytes > 700_000 && manifest.installAssetBytes < 400_000)
  // Each file stays within its own limit while together they pass 20,000,000 bytes.
  const installed = officeFiles.filter(name => !officeFiles.includes(`${name}.gz`) && !onDemandFiles.includes(name.replace('.gz', '')))
  await assert.rejects(create(Object.fromEntries(installed.map(name => [name, 499_000]))), /byte budget exceeded/)
  await assert.rejects(create({}, files => ({ installAssetBytes: installBytes(files) - 1 })), /install size mismatch/)
  await assert.rejects(create({ 'app.mjs': 500_000 }), /artifact drift/)
})
test('the pinned Sheets release matches the accepted files and limits', async t => {
  const pin = await loadSheetsPin(), root = path.resolve(import.meta.dirname, '../..')
  let sourceRoot
  try { sourceRoot = resolveSheetsSource(root); execFileSync('git', ['cat-file', '-e', `${pin.revision}^{commit}`], { cwd: sourceRoot, stdio: 'ignore' }) }
  catch { return t.skip('the pinned agentic-sheets commit is not available here') }
  const { files, route } = await createSheetsArtifact({ graphRoot: root, sourceRoot })
  assert.equal(route.sourceRevision, pin.revision)
  assert.deepEqual([...files.keys()].sort(), [...editorFiles, 'artifact-digest.json', 'artifact-manifest.json', 'sheets-route.json'].sort())
  const onDemand = JSON.parse(/const ON_DEMAND = (.*);/.exec(files.get('sw.js'))[1])
  assert.deepEqual(Object.keys(onDemand).sort(), [...onDemandFiles].sort())
  for (const name of files.keys()) if (/^LICENSE/.test(name) && !name.endsWith('.gz')) assert.ok(sheetsHeaders.includes(`/agentic-sheets/${name}`), `${name} needs a text type`)
})
test('the editor release publishes its digest and rolls back to the office workbook', async t => {
  const old = await fixture(t, officeFiles, { claim }), current = await editor(t)
  const plan = source => planSheetsSync({ ...source, graphRoot: source.sourceRoot, mirrorRoot: old.mirrorRoot })
  await applySheetsSync(await plan(old))
  const upgrade = await plan(current)
  await applySheetsSync(upgrade)
  assert.equal((await plan(current)).hasDrift, false)
  assert.ok(upgrade.artifact.route.files.some(row => row.path === 'artifact-digest.json'))
  await applySheetsSync(await plan(old))
  assert.equal((await plan(old)).hasDrift, false)
  await assert.rejects(fs.stat(path.join(upgrade.targetRoot, 'artifact-digest.json')), { code: 'ENOENT' })
  await assert.rejects(plan(await editor(t, { identity: '{"artifactDigest":"other"}\n' })), /digest drift/)
  // A large manifest no longer counts against the install limit, because browsers do not fetch it.
  const padded = await editor(t, { claim: files => ({ ...claim(files), note: 'x'.repeat(400_000) }) })
  await createSheetsArtifact({ ...padded, graphRoot: padded.sourceRoot })
})
test('route verifier checks every byte, MIME, CSP, worker scope and negative paths', async t => {
  const f = await fixture(t), plan = await planSheetsSync({ ...f, graphRoot: f.sourceRoot }); await applySheetsSync(plan)
  let mode = 'ok'
  const fetchImpl = async url => {
    if (url.pathname === '/agentic-sheets') return new Response(null, { status: 308, headers: { location: '/agentic-sheets/' } })
    const name = url.pathname === '/agentic-sheets/' ? 'index.html' : url.pathname.split('/').at(-1)
    const body = plan.artifact.files.get(name)
    if (!body) return new Response('missing', { status: mode === 'spa' ? 200 : 404 })
    const type = name.endsWith('.html') ? 'text/html' : /\.m?js$/.test(name) ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : /json|webmanifest/.test(name) ? 'application/json' : 'text/plain'
    return new Response(mode === 'tamper' && name === 'core.mjs' ? 'changed' : body, { headers: {
      'content-type': mode === 'mime' ? 'text/html' : type,
      'content-security-policy': mode === 'csp' ? "default-src *" : SHEETS_CSP,
      'service-worker-allowed': mode === 'scope' ? '/' : '/agentic-sheets/',
    } })
  }
  const args = { artifactRoot: plan.targetRoot, origins: ['https://preview.example/'], fetchImpl, sourceRevision: f.pin.revision }
  assert.equal((await verifySheetsRoute(args)).origins[0].files.length, 15)
  for (mode of ['tamper', 'mime', 'csp', 'scope', 'spa']) await assert.rejects(verifySheetsRoute(args))
  mode = 'ok'
  const publicOrigin = 'https://public.example'
  const bridge = `<script type="module" async fetchpriority="low" src="${publicOrigin}/.webmcp/bridge.js" data-packs="c2pa,mcp-server-client"></script>`
  const withBridge = (url, extra = '') => fetchImpl(url).then(async response => {
    if (response.headers.get('content-type') !== 'text/html') return response
    return new Response((await response.text()).replace('<link rel="manifest"', bridge + extra + '<link rel="manifest"'), response)
  })
  const publicArgs = { ...args, origins: [publicOrigin], publicOrigin, fetchImpl: url => withBridge(url) }
  const proof = await verifySheetsRoute(publicArgs)
  const html = proof.origins[0].files.filter(row => row.normalization)
  assert.deepEqual(html.map(row => row.path), ['/agentic-sheets/', '/agentic-sheets/index.html'])
  for (const row of html) {
    assert.deepEqual(row.normalization, ['cloudflare-webmcp-bridge/v1'])
    assert.equal(row.canonicalSha256, sha(f.bodies.get('index.html')))
    assert.notEqual(row.sha256, row.canonicalSha256)
  }
  await assert.rejects(verifySheetsRoute({ ...publicArgs, publicOrigin: undefined }), /live artifact mismatch: https:\/\/public\.example/)
  await assert.rejects(verifySheetsRoute({ ...publicArgs, fetchImpl: url => withBridge(url, 'changed') }), /live artifact mismatch/)
  mode = 'tamper'
  await assert.rejects(verifySheetsRoute(publicArgs), /core\.mjs/)
  mode = 'csp'
  await assert.rejects(verifySheetsRoute(publicArgs), /enforced CSP mismatch/)
  mode = 'ok'
  await fs.writeFile(path.join(plan.targetRoot, 'core.mjs'), 'changed')
  await assert.rejects(verifySheetsRoute(args), /drift/)
  await fs.writeFile(path.join(plan.targetRoot, 'sheets-route.json'), JSON.stringify({ ...plan.artifact.route, sourceRepository: 'wrong' }))
  await assert.rejects(verifySheetsRoute(args), /source mismatch/)
})
test('existing release owners include Sheets without SPA fallback or duplicate blocks', () => {
  const routes = buildAgenticGraphRedirects({ existing: '', rootFiles: [] })
  for (const line of sheetsRedirects) assert.ok(routes.includes(line))
  for (const entry of ['/agentic-sheets/', '/agentic-sheets/index.html']) {
    const firstMatch = routes.split('\n').find(line => [entry, '/agentic-sheets/*'].includes(line.split(' ')[0]))
    assert.equal(firstMatch, entry + ' /content/agentic-sheets/ 200')
  }
  assert.equal(buildAgenticGraphRedirects({ existing: routes, rootFiles: [] }), routes)
  const args = { existing: '', artifacts: {}, agentReadyHomepageLinkHeaderValue: '', productionRuntimeReadinessHeaderLines: [] }
  const headers = buildAgentReadyHeaders(args)
  assert.ok(headers.includes('Content-Security-Policy: ' + SHEETS_CSP))
  assert.ok(headers.includes('Service-Worker-Allowed: /agentic-sheets/'))
  assert.equal(buildAgentReadyHeaders({ ...args, existing: headers }), headers)
  assert.ok(productionMirrorArtifactEntries.includes('content/agentic-sheets'))
})
