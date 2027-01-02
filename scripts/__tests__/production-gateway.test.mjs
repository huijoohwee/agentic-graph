import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import YAML from 'yaml'
import { AGENTIC_GATEWAY_CSP, buildAgentReadyHeaders } from '../pages-mirror-headers.mjs'
import { buildAgenticGraphRedirects } from '../production-pages-routing.mjs'
import {
  admitGatewayArtifact,
  bindGatewayProofToTransportEvidence,
  loadGatewayPin,
  planGatewayProjections,
  planOwnerCopyProjections,
  validateGatewayPin,
  verifyGatewayRoute,
} from '../production-gateway.mjs'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const text = value => Buffer.from(value)
const gitBlob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
const redirectRules = [
  '/agentic-gateway /agentic-gateway/ 301',
  '/agentic-gateway/ /content/agentic-gateway/index.html 200',
  '/agentic-gateway/* /content/agentic-gateway/:splat 200',
  '/content/agentic-gateway /agentic-gateway/ 301',
  '/content/agentic-gateway/ /agentic-gateway/ 301',
  '/content/agentic-gateway/* /agentic-gateway/:splat 301',
]

async function fixture(t, mismatch = false) {
  const pin = await loadGatewayPin()
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'graph-gateway-release-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const artifactRoot = path.join(root, 'artifact')
  const mirrorRoot = path.join(root, 'mirror')
  const targetRoot = path.join(mirrorRoot, 'content', 'agentic-gateway')
  await fs.mkdir(artifactRoot)
  await fs.mkdir(path.join(mirrorRoot, 'content'), { recursive: true })
  const security = JSON.stringify({ schema: 'agentic-gateway/pages-security/v1', contentSecurityPolicy: AGENTIC_GATEWAY_CSP }) + '\n'
  const entries = ['agent', 'skill'].map(kind => ({ id: kind, kind, owner: 'agentic-skills',
    revision: 'a'.repeat(40), digest: 'b'.repeat(64) }))
  const index = text(JSON.stringify({ schema: 'gateway/reference-index/v1', entries }))
  const browse = text(JSON.stringify({ schema: 'gateway/reference-browse/v1', indexDigest: mismatch ? '0'.repeat(64) : sha256(index),
    dependencies: [{ agent: 'agent', skill: 'skill' }] }))
  const rootPin = text(JSON.stringify({ indexDigest: sha256(index), browseDigest: sha256(browse) }))
  pin.referencePinSha256 = sha256(rootPin)
  const content = new Map([
    ['references/index.json', index], ['references/browse.json', browse], ['references/pin.json', rootPin],
    ['gateway-security.json', text(security)],
    ['index.html', text('<!doctype html><html><head><title>Gateway</title></head><body>reference app</body></html>\n')],
    ['manifest.webmanifest', text('{"name":"Gateway","start_url":"/agentic-gateway/"}\n')],
    ['sw.js', text("self.addEventListener('fetch', () => {});\n")],
    ['assets/app.js', text('export const ready = true\n')],
  ])
  const rows = [...content].map(([name, body]) => ({ path: name, bytes: body.length, sha256: sha256(body) }))
    .sort((a, b) => a.path.localeCompare(b.path))
  const manifest = {
    schema: 'agentic-gateway/static-pages-release/v1',
    source: { repository: 'huijoohwee/agentic-gateway', revision: pin.revision },
    basePath: '/agentic-gateway/',
    fileCount: rows.length,
    payloadBytes: rows.reduce((sum, row) => sum + row.bytes, 0),
    files: rows,
  }
  for (const [name, body] of content) {
    const destination = path.join(artifactRoot, name)
    await fs.mkdir(path.dirname(destination), { recursive: true })
    await fs.writeFile(destination, body)
  }
  const releaseBytes = text(JSON.stringify(manifest, null, 2) + '\n')
  await fs.writeFile(path.join(artifactRoot, 'release.json'), releaseBytes)
  content.set('release.json', releaseBytes)
  const headerRules = buildAgentReadyHeaders({
    existing: '',
    artifacts: {},
    agentReadyHomepageLinkHeaderValue: '<https://airvio.co/agentic-graph>; rel="service-desc"',
    productionRuntimeReadinessHeaderLines: [],
  })
  await fs.writeFile(path.join(mirrorRoot, '_headers'), headerRules)
  const redirects = buildAgenticGraphRedirects({ existing: '', rootFiles: [] })
  await fs.writeFile(path.join(mirrorRoot, '_redirects'), redirects)
  return { root, pin, artifactRoot, mirrorRoot, targetRoot, content }
}

test('Gateway pin is an immutable repository revision', async () => {
  const pin = await loadGatewayPin()
  assert.deepEqual(validateGatewayPin(pin), pin)
  assert.equal(pin.repository, 'https://github.com/huijoohwee/agentic-gateway')
  assert.match(pin.revision, /^[0-9a-f]{40}$/u)
  assert.throws(() => validateGatewayPin({ ...pin, deploymentAuthorized: true }))
})

test('admission verifies the exact inventory, refuses unowned bytes, and preserves sibling content', async t => {
  const f = await fixture(t)
  await fs.mkdir(path.join(f.mirrorRoot, 'content', 'sibling'), { recursive: true })
  await fs.writeFile(path.join(f.mirrorRoot, 'content', 'sibling', 'preserve.txt'), 'owned elsewhere')
  await fs.mkdir(f.targetRoot)
  await fs.writeFile(path.join(f.targetRoot, 'unowned.txt'), 'replace only when ownership is proven')
  await assert.rejects(admitGatewayArtifact({ pin: f.pin, artifactRoot: f.artifactRoot, mirrorRoot: f.mirrorRoot }), /release\.json/)
  await fs.rm(f.targetRoot, { recursive: true })

  const result = await admitGatewayArtifact({ pin: f.pin, artifactRoot: f.artifactRoot, mirrorRoot: f.mirrorRoot })
  assert.equal(result.schema, 'agentic-graph/gateway-admission/v1')
  assert.equal(result.sourceRevision, f.pin.revision)
  assert.equal(result.fileCount, f.content.size - 1)
  assert.equal(await fs.readFile(path.join(f.targetRoot, 'assets/app.js'), 'utf8'), 'export const ready = true\n')
  assert.equal(await fs.readFile(path.join(f.mirrorRoot, 'content/sibling/preserve.txt'), 'utf8'), 'owned elsewhere')
})

test('admission enrolls owner copies, replaces stale records, and accepts copies refreshed by pin promotion', async t => {
  const f = await fixture(t)
  const name = 'assets/app.js'
  const pin = 'a'.repeat(40)
  const ownerPolicy = { pins: { 'agentic-gateway': pin }, assets: [['agentic-gateway', 'app.js', gitBlob(f.content.get(name))]] }
  const manifestPath = path.join(f.mirrorRoot, '.agentic-os/owner-projections.json')
  const sibling = { owner: 'agentic-geo', source: 'src/core.mjs', pin: 'b'.repeat(40) }
  await fs.mkdir(path.dirname(manifestPath))
  await fs.writeFile(manifestPath, JSON.stringify({ 'content/sibling/core.mjs': sibling, 'content/agentic-gateway/removed.mjs': sibling }))
  const admit = () => admitGatewayArtifact({ pin: f.pin, artifactRoot: f.artifactRoot, mirrorRoot: f.mirrorRoot, ownerPolicy })
  const expected = {
    'content/agentic-gateway/assets/app.js': { owner: 'agentic-gateway', source: 'app.js', pin },
    'content/sibling/core.mjs': sibling,
  }
  assert.equal((await admit()).ownerProjectionCount, 1)
  assert.deepEqual(JSON.parse(await fs.readFile(manifestPath, 'utf8')), expected)

  await fs.writeFile(path.join(f.targetRoot, name), 'export const ready = "promoted"\n')
  await admit()
  assert.deepEqual(await fs.readFile(path.join(f.targetRoot, name)), f.content.get(name))
  await fs.writeFile(path.join(f.targetRoot, 'sw.js'), 'unowned edit')
  await assert.rejects(admit(), /drifted: sw\.js/)
})

test('projection planning refuses an outdated owner copy', () => {
  const [current, earlier] = [text('new\n'), text('old\n')]
  const policy = { pins: { owner: 'c'.repeat(40) }, assets: [['owner', 'a.js', gitBlob(current), gitBlob(earlier)]] }
  assert.throws(() => planGatewayProjections({ files: new Map([['a.js', earlier]]), projections: {}, policy }), /outdated owner\/a\.js/)
  assert.deepEqual(planGatewayProjections({ files: new Map([['b.js', text('own\n')]]), projections: {}, policy }), {})
})

test('owner copies are listed at the catalog pin and stale entries under the same folder are dropped', () => {
  const [current, earlier] = [text('new\n'), text('old\n')]
  const policy = { pins: { owner: 'c'.repeat(40) }, assets: [['owner', 'a.js', gitBlob(current), gitBlob(earlier)]] }
  const projections = { 'content/app/gone.js': { owner: 'owner' }, 'content/other/kept.js': { owner: 'owner' } }
  const files = new Map([['a.js', current], ['old.js', earlier], ['own.js', text('own\n')]])
  assert.deepEqual(planOwnerCopyProjections({ files, projections, policy, prefix: 'content/app/' }), {
    'content/app/a.js': { owner: 'owner', source: 'a.js', pin: 'c'.repeat(40) },
    'content/other/kept.js': { owner: 'owner' },
  })
})

test('artifact drift and route policy drift refuse admission before replacing content', async t => {
  const f = await fixture(t)
  await fs.mkdir(f.targetRoot)
  await fs.writeFile(path.join(f.targetRoot, 'unowned.txt'), 'retain')
  await fs.writeFile(path.join(f.artifactRoot, 'assets/app.js'), 'tampered')
  await assert.rejects(admitGatewayArtifact({ pin: f.pin, artifactRoot: f.artifactRoot, mirrorRoot: f.mirrorRoot }), /byte count drifted|digest drifted/)
  assert.equal(await fs.readFile(path.join(f.targetRoot, 'unowned.txt'), 'utf8'), 'retain')

  await fs.writeFile(path.join(f.artifactRoot, 'assets/app.js'), f.content.get('assets/app.js'))
  const redirects = await fs.readFile(path.join(f.mirrorRoot, '_redirects'), 'utf8')
  await fs.writeFile(path.join(f.mirrorRoot, '_redirects'), redirects.replace('/agentic-gateway/ 301', '/agentic-gateway/ 302'))
  await assert.rejects(admitGatewayArtifact({ pin: f.pin, artifactRoot: f.artifactRoot, mirrorRoot: f.mirrorRoot }), /Gateway redirect rule mismatch/)
})

function fakeGatewayFetch(content, { wrongCsp = false, nosniff = 'nosniff, nosniff', indexTarget = '/content/agentic-gateway/' } = {}) {
  return async (urlValue) => {
    const url = new URL(urlValue)
    if (url.pathname === '/agentic-gateway') return new Response(null, { status: 301, headers: { location: '/agentic-gateway/' } })
    if (url.pathname === '/agentic-gateway/__missing-gateway-route__') return new Response('missing', { status: 404 })
    // As Pages answers: the index file leads to its directory, and repeated headers are joined.
    if (url.pathname === '/agentic-gateway/index.html') return new Response(null, { status: 308, headers: { location: indexTarget } })
    if (url.pathname === '/content/agentic-gateway/') return new Response(null, { status: 301, headers: { location: '/agentic-gateway/' } })
    const name = url.pathname === '/agentic-gateway/' ? 'index.html' : url.pathname.slice('/agentic-gateway/'.length)
    const body = content.get(name)
    if (!body) return new Response('missing', { status: 404 })
    const headers = {
      'content-type': name.endsWith('.html') ? 'text/html; charset=utf-8'
        : name.endsWith('.css') ? 'text/css; charset=utf-8'
          : name.endsWith('.js') ? 'application/javascript; charset=utf-8'
            : name.endsWith('.json') || name.endsWith('.webmanifest') ? 'application/json; charset=utf-8'
              : 'text/plain; charset=utf-8',
      'x-content-type-options': nosniff,
      'cache-control': ['index.html', 'manifest.webmanifest', 'sw.js'].includes(name) ? 'no-store, max-age=0' : 'public, max-age=0',
    }
    if (name === 'index.html') headers['content-security-policy'] = wrongCsp ? "default-src 'none'" : AGENTIC_GATEWAY_CSP
    if (name === 'sw.js') headers['service-worker-allowed'] = '/agentic-gateway/'
    return new Response(body, { status: 200, headers })
  }
}

test('live proof binds all pinned files, route headers, and missing-route behavior', async t => {
  const f = await fixture(t)
  const proof = await verifyGatewayRoute({
    pin: f.pin, artifactRoot: f.artifactRoot,
    origins: ['https://candidate.example', 'https://pages.example', 'https://airvio.co'],
    publicOrigin: 'https://airvio.co',
    fetchImpl: fakeGatewayFetch(f.content),
  })
  assert.equal(proof.schema, 'agentic-graph/gateway-route-proof/v1')
  assert.equal(proof.sourceRevision, f.pin.revision)
  assert.equal(proof.origins.length, 3)
  assert.equal(proof.origins[0].missingRouteStatus, 404)
  const gatewayProofPath = path.join(f.root, 'gateway-proof.json')
  const transportEvidencePath = path.join(f.root, 'transport-evidence.json')
  const boundEvidencePath = path.join(f.root, 'bound-transport-evidence.json')
  await fs.writeFile(gatewayProofPath, JSON.stringify(proof))
  await fs.writeFile(transportEvidencePath, JSON.stringify({
    schema: 'agentic-graph-production-transport-evidence/v1',
    status: 'passed',
    sourceRevision: 'c'.repeat(40),
    markerBytesParity: true,
  }))
  const binding = await bindGatewayProofToTransportEvidence({ gatewayProofPath, transportEvidencePath, outputPath: boundEvidencePath })
  const boundEvidence = JSON.parse(await fs.readFile(boundEvidencePath, 'utf8'))
  assert.equal(binding.gatewaySourceRevision, f.pin.revision)
  assert.equal(boundEvidence.gatewayRouteProof.sourceRevision, f.pin.revision)
  await assert.rejects(verifyGatewayRoute({
    pin: f.pin, artifactRoot: f.artifactRoot,
    origins: ['https://candidate.example'],
    fetchImpl: fakeGatewayFetch(f.content, { wrongCsp: true }),
  }), /CSP mismatch/)
  for (const [options, expected] of [
    [{ nosniff: '' }, /nosniff header missing/], [{ nosniff: 'nosniff, sniff' }, /nosniff header missing/],
    [{ indexTarget: '/agentic-gateway/index.html' }, /did not settle/], [{ indexTarget: 'https://elsewhere.example/' }, /redirect left/],
  ]) {
    await assert.rejects(verifyGatewayRoute({
      pin: f.pin, artifactRoot: f.artifactRoot, origins: ['https://candidate.example'], fetchImpl: fakeGatewayFetch(f.content, options),
    }), expected)
  }
})

test('protected Graph release builds the pin, admits before artifact sealing, and gates publication on live proof', async () => {
  const workflow = YAML.parse(await fs.readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8'))
  const artifactEntries = await fs.readFile(new URL('../production-mirror-artifact-entries.mjs', import.meta.url), 'utf8')
  const steps = job => workflow.jobs[job].steps
  const at = (job, name) => {
    const index = steps(job).findIndex(step => step.name === name)
    assert.ok(index >= 0, `missing workflow step: ${name}`)
    return index
  }
  assert.equal(workflow.jobs.deploy.environment.name, 'production')
  assert.ok(at('verify', 'Checkout exact Agentic Gateway source') < at('verify', 'Build and admit the pinned Agentic Gateway Pages artifact'))
  assert.ok(at('verify', 'Build and admit the pinned Agentic Gateway Pages artifact') < at('verify', 'Create verified mirror artifact manifest'))
  assert.ok(at('deploy', 'Publish exact mirror through protected Git PR') < at('deploy', 'Deploy exact mirror via Wrangler and record Pages attempt'))
  assert.ok(at('deploy', 'Deploy exact mirror via Wrangler and record Pages attempt') < at('deploy', 'Verify exact Agentic Gateway artifact on candidate, stable, and public routes'))
  assert.ok(at('deploy', 'Verify exact Agentic Gateway artifact on candidate, stable, and public routes') < at('deploy', 'Record live verification receipt'))
  assert.ok(at('deploy', 'Bind Gateway route proof into lifecycle evidence') < at('deploy', 'Record live verification receipt'))
  assert.match(artifactEntries, /'content\/agentic-gateway'/u)
})

test('a self-consistent release inventory cannot replace a pinned snapshot or mix revisions', async t => {
  const f = await fixture(t)
  await assert.rejects(admitGatewayArtifact({ ...f, pin: { ...f.pin, referencePinSha256: '0'.repeat(64) } }), /reference pin drifted/)
  await assert.rejects(admitGatewayArtifact(await fixture(t, true)), /Mixed Gateway reference revisions/)
})
