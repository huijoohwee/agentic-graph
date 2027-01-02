import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeCloudflarePublicHtml } from './cloudflare-public-html.mjs'
import { assertSafeRoot, resolveWithin } from './production-mirror-artifact-paths.mjs'

const scriptRoot = path.dirname(fileURLToPath(import.meta.url))
const pinPath = path.join(scriptRoot, 'agentic-gateway-source.json')
const maxFileBytes = 500_000
const maxPayloadBytes = 64 * 1024 * 1024
const maxFiles = 128
const gatewayPath = '/agentic-gateway/'
const mirrorPrefix = 'content/agentic-gateway/'
const ownerProjectionsName = '.agentic-os/owner-projections.json'
const ownerPolicyPath = path.join(scriptRoot, '..', 'node_modules', 'agentic-os', 'catalog', 'owner-reuse.json')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const gitBlob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
const exactKeys = (value, keys) => assert.deepEqual(Object.keys(value || {}).sort(), [...keys].sort())
const loadGatewayCsp = async () => (await import('./pages-mirror-headers.mjs')).AGENTIC_GATEWAY_CSP

function safeRelative(value) {
  assert.equal(typeof value, 'string', 'Gateway artifact path must be text')
  assert.ok(value && !value.startsWith('/') && !value.includes('\\') && !value.includes('\0'), 'Unsafe Gateway artifact path')
  assert.ok(value.split('/').every(part => part && part !== '.' && part !== '..'), 'Unsafe Gateway artifact path')
  return value
}

export function validateGatewayPin(pin) {
  exactKeys(pin, ['schema', 'repository', 'revision', 'referencePinSha256'])
  assert.match(pin.referencePinSha256, /^[0-9a-f]{64}$/u)
  assert.equal(pin.schema, 'agentic-graph/agentic-gateway-source/v1')
  assert.equal(pin.repository, 'https://github.com/huijoohwee/agentic-gateway')
  assert.match(pin.revision, /^[0-9a-f]{40}$/u)
  return pin
}

export async function loadGatewayPin() {
  return validateGatewayPin(JSON.parse(await fs.readFile(pinPath, 'utf8')))
}

async function assertPlainDirectory(directory, label) {
  const root = assertSafeRoot(directory, label)
  const stat = await fs.lstat(root)
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), `${label} must be a plain directory`)
  return fs.realpath(root)
}

async function collectFiles(root) {
  const files = new Map()
  let totalBytes = 0
  async function visit(relative = '') {
    const directory = relative ? resolveWithin(root, relative) : root
    for (const name of await fs.readdir(directory)) {
      const child = safeRelative(relative ? `${relative}/${name}` : name)
      const target = resolveWithin(root, child)
      const stat = await fs.lstat(target)
      assert.ok(!stat.isSymbolicLink(), `Gateway artifact cannot contain symlinks: ${child}`)
      if (stat.isDirectory()) {
        await visit(child)
        continue
      }
      assert.ok(stat.isFile() && stat.size < maxFileBytes, `Gateway artifact file budget/type: ${child}`)
      assert.ok(files.size < maxFiles, 'Gateway artifact file-count budget exceeded')
      const body = await fs.readFile(target)
      totalBytes += body.length
      assert.ok(totalBytes <= maxPayloadBytes, 'Gateway artifact payload budget exceeded')
      files.set(child, body)
    }
  }
  await visit()
  return files
}

// Pin this small root from the reviewed source tree, independently of the artifact's file list.
function verifyReferences(files, pin) {
  const bytes = name => {
    const value = files.get('references/' + name + '.json')
    assert.ok(value, 'Missing Gateway reference ' + name)
    return value
  }
  const root = bytes('pin')
  if (pin) assert.equal(digest(root), pin.referencePinSha256, 'Gateway reference pin drifted')
  const { indexDigest, browseDigest } = JSON.parse(root.toString())
  assert.equal(digest(bytes('index')), indexDigest, 'Gateway reference index drifted')
  assert.equal(digest(bytes('browse')), browseDigest, 'Gateway reference browse drifted')
  const index = JSON.parse(bytes('index').toString())
  const browse = JSON.parse(bytes('browse').toString())
  assert.equal(index.schema, 'gateway/reference-index/v1')
  assert.equal(browse.schema, 'gateway/reference-browse/v1')
  assert.equal(browse.indexDigest, indexDigest, 'Mixed Gateway reference revisions')
  assert.ok(Array.isArray(index.entries) && index.entries.length)
  const entries = new Map(), owners = new Map()
  for (const entry of index.entries) {
    assert.ok(entry.id && entry.owner && !entries.has(entry.id), 'Invalid reference identity')
    assert.match(entry.digest, /^[a-f0-9]{64}$/u)
    assert.match(entry.revision, /^[a-f0-9]{40}$/u)
    assert.equal(owners.get(entry.owner) ?? entry.revision, entry.revision, 'Mixed owner revisions')
    owners.set(entry.owner, entry.revision)
    entries.set(entry.id, entry)
  }
  // Earlier pinned releases have no dependency projection. The UI reports this as unavailable.
  if (!Object.hasOwn(browse, 'dependencies')) return
  assert.ok(Array.isArray(browse.dependencies))
  for (const link of browse.dependencies) {
    const agent = entries.get(link.agent), skill = entries.get(link.skill)
    assert.ok(agent?.kind === 'agent' && skill?.kind === 'skill' &&
      agent.owner === skill.owner && agent.revision === skill.revision, 'Invalid Gateway role dependency')
  }
}

async function verifyArtifact(artifactRoot, { pin, expectedRevision = pin?.revision, refreshedPaths = new Set() } = {}) {
  const gatewayCsp = await loadGatewayCsp()
  const root = await assertPlainDirectory(artifactRoot, 'Gateway artifact')
  const files = await collectFiles(root)
  const releaseBytes = files.get('release.json')
  assert.ok(releaseBytes, 'Gateway release.json is required')
  const manifest = JSON.parse(releaseBytes.toString('utf8'))
  exactKeys(manifest, ['schema', 'source', 'basePath', 'fileCount', 'payloadBytes', 'files'])
  exactKeys(manifest.source, ['repository', 'revision'])
  assert.equal(manifest.schema, 'agentic-gateway/static-pages-release/v1')
  assert.equal(manifest.source.repository, 'huijoohwee/agentic-gateway')
  assert.match(manifest.source.revision, /^[0-9a-f]{40}$/u)
  if (expectedRevision) assert.equal(manifest.source.revision, expectedRevision, 'Gateway artifact source pin drifted')
  if (pin) assert.equal(manifest.source.revision, pin.revision, 'Gateway artifact is not bound to the pinned source')
  assert.equal(manifest.basePath, gatewayPath)
  assert.ok(Number.isSafeInteger(manifest.fileCount) && manifest.fileCount > 0 && manifest.fileCount <= maxFiles)
  assert.ok(Number.isSafeInteger(manifest.payloadBytes) && manifest.payloadBytes <= maxPayloadBytes)
  assert.ok(Array.isArray(manifest.files) && manifest.files.length === manifest.fileCount)

  const rows = manifest.files
  const names = rows.map(row => {
    exactKeys(row, ['path', 'bytes', 'sha256'])
    safeRelative(row.path)
    assert.notEqual(row.path, 'release.json')
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes >= 0 && row.bytes < maxFileBytes)
    assert.match(row.sha256, /^[0-9a-f]{64}$/u)
    return row.path
  })
  assert.equal(new Set(names).size, names.length, 'Gateway manifest contains duplicate paths')
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), 'Gateway manifest paths must be sorted')

  const actualNames = [...files.keys()].filter(name => name !== 'release.json').sort((a, b) => a.localeCompare(b))
  assert.deepEqual(actualNames, names, 'Gateway artifact inventory differs from release.json')
  let payloadBytes = 0
  for (const row of rows) {
    const body = files.get(row.path)
    payloadBytes += row.bytes
    if (refreshedPaths.has(row.path)) continue
    assert.equal(body.length, row.bytes, `Gateway artifact byte count drifted: ${row.path}`)
    assert.equal(digest(body), row.sha256, `Gateway artifact digest drifted: ${row.path}`)
  }
  assert.equal(payloadBytes, manifest.payloadBytes, 'Gateway artifact payload size drifted')

  verifyReferences(files, pin)
  const security = JSON.parse(files.get('gateway-security.json')?.toString('utf8') || 'null')
  assert.equal(security?.schema, 'agentic-gateway/pages-security/v1')
  assert.equal(security.contentSecurityPolicy, gatewayCsp, 'Gateway artifact CSP differs from the production header policy')
  return { root, manifest, files, releaseBytes, manifestDigest: digest(releaseBytes) }
}

function parseHeaderRules(headers) {
  const rules = new Map()
  let route = null
  for (const line of headers.split(/\r?\n/u)) {
    if (!line.trim() || line.trim().startsWith('#')) {
      route = null
    } else if (!/^\s/u.test(line)) {
      route = line.trim()
      // Pages keeps only the last block for a path.
      rules.set(route, [])
    } else if (route) {
      rules.get(route).push(line.trim())
    }
  }
  return rules
}

async function verifyMirrorRoutes(mirrorRoot) {
  const gatewayCsp = await loadGatewayCsp()
  const root = await assertPlainDirectory(mirrorRoot, 'Production mirror')
  const headers = await fs.readFile(resolveWithin(root, '_headers'), 'utf8')
  const redirects = await fs.readFile(resolveWithin(root, '_redirects'), 'utf8')
  const expectedRedirects = [
    '/agentic-gateway /agentic-gateway/ 301',
    '/agentic-gateway/ /content/agentic-gateway/index.html 200',
    '/agentic-gateway/* /content/agentic-gateway/:splat 200',
    '/content/agentic-gateway /agentic-gateway/ 301',
    '/content/agentic-gateway/ /agentic-gateway/ 301',
    '/content/agentic-gateway/* /agentic-gateway/:splat 301',
  ]
  for (const expected of expectedRedirects) {
    assert.equal(redirects.split(/\r?\n/u).filter(line => line.trim() === expected).length, 1, `Gateway redirect rule mismatch: ${expected}`)
  }
  const rules = parseHeaderRules(headers)
  const requireHeader = (route, expected) => assert.ok(rules.get(route)?.includes(expected), `Gateway header missing: ${route} ${expected}`)
  for (const route of ['/agentic-gateway/*', '/content/agentic-gateway/*']) {
    requireHeader(route, `Content-Security-Policy: ${gatewayCsp}`)
    requireHeader(route, 'X-Content-Type-Options: nosniff')
  }
  for (const route of ['/agentic-gateway/', '/agentic-gateway/index.html', '/agentic-gateway/manifest.webmanifest', '/agentic-gateway/sw.js']) {
    requireHeader(route, 'Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0')
    requireHeader(route, 'X-Content-Type-Options: nosniff')
  }
  for (const route of ['/content/agentic-gateway/sw.js', '/agentic-gateway/sw.js']) {
    requireHeader(route, 'Service-Worker-Allowed: /agentic-gateway/')
  }
  for (const route of ['/content/agentic-gateway/LICENSE', '/agentic-gateway/LICENSE']) {
    requireHeader(route, 'Content-Type: text/plain; charset=utf-8')
  }
  return true
}

async function readOwnerProjections(mirrorRoot) {
  let source
  try { source = await fs.readFile(resolveWithin(mirrorRoot, ownerProjectionsName), 'utf8') } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw error
  }
  const projections = JSON.parse(source)
  assert.ok(projections && typeof projections === 'object' && !Array.isArray(projections), 'Mirror owner projections must be an object')
  return projections
}

// The mirror's owner-reuse gate accepts a copied owner file only when it is enrolled at the catalog pin.
function ownerRows(policy) {
  const owners = new Map()
  for (const [owner, source, current, ...earlier] of policy.assets) {
    if (!owners.has(current)) owners.set(current, { owner, source, pin: policy.pins[owner] })
    for (const blob of earlier) if (!owners.has(blob)) owners.set(blob, { owner, source, pin: null })
  }
  // Current bytes win when the same blob is also an earlier version of another source.
  for (const [owner, source, current] of policy.assets) {
    if (!owners.get(current).pin) owners.set(current, { owner, source, pin: policy.pins[owner] })
  }
  return owners
}

// Base and Sheets copies. A file matching only an older owner version is left for the gate to judge,
// since it accepts one that the mirror already carried.
export function planOwnerCopyProjections({ files, projections, policy, prefix }) {
  const owners = ownerRows(policy)
  const next = Object.fromEntries(Object.entries(projections).filter(([name]) => !name.startsWith(prefix)))
  for (const [name, body] of files) {
    const row = owners.get(gitBlob(body))
    if (row?.pin) next[prefix + name] = row
  }
  return Object.fromEntries(Object.entries(next).sort(([left], [right]) => left.localeCompare(right)))
}

export function planGatewayProjections({ files, projections, policy }) {
  const owners = ownerRows(policy)
  const next = Object.fromEntries(Object.entries(projections).filter(([name]) => !name.startsWith(mirrorPrefix)))
  for (const [name, body] of files) {
    const row = owners.get(gitBlob(body))
    if (!row) continue
    assert.match(row.pin ?? '', /^[0-9a-f]{40}$/u,
      `Gateway copies an outdated ${row.owner}/${row.source}; advance the Gateway source pin: ${name}`)
    next[mirrorPrefix + name] = row
  }
  return Object.fromEntries(Object.entries(next).sort(([left], [right]) => left.localeCompare(right)))
}

async function verifyExistingOwner(targetRoot, projections) {
  let stat
  try { stat = await fs.lstat(targetRoot) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'Existing Gateway mirror must be a plain directory')
  // Shared pin promotion refreshes enrolled copies in place, so their digests may be newer than release.json.
  const refreshedPaths = new Set(Object.keys(projections)
    .filter(name => name.startsWith(mirrorPrefix)).map(name => name.slice(mirrorPrefix.length)))
  const prior = await verifyArtifact(targetRoot, { expectedRevision: undefined, refreshedPaths })
  assert.equal(prior.manifest.source.repository, 'huijoohwee/agentic-gateway')
  return prior
}

export async function admitGatewayArtifact({ artifactRoot, mirrorRoot, pin, ownerPolicy } = {}) {
  pin = pin === undefined ? await loadGatewayPin() : validateGatewayPin(pin)
  const artifact = await verifyArtifact(artifactRoot, { pin })
  const mirror = await assertPlainDirectory(mirrorRoot, 'Production mirror')
  await verifyMirrorRoutes(mirror)
  const contentRoot = await assertPlainDirectory(resolveWithin(mirror, 'content'), 'Production mirror content')
  const targetRoot = resolveWithin(contentRoot, 'agentic-gateway')
  const projections = await readOwnerProjections(mirror)
  await verifyExistingOwner(targetRoot, projections)
  const policy = ownerPolicy ?? JSON.parse(await fs.readFile(ownerPolicyPath, 'utf8'))
  const nextProjections = planGatewayProjections({ files: artifact.files, projections, policy })
  const projectionsPath = resolveWithin(mirror, ownerProjectionsName)

  const suffix = randomUUID()
  const stagingRoot = resolveWithin(contentRoot, `.agentic-gateway-staging-${suffix}`)
  const backupRoot = resolveWithin(contentRoot, `.agentic-gateway-backup-${suffix}`)
  await fs.mkdir(stagingRoot)
  try {
    for (const [name, body] of artifact.files) {
      const destination = resolveWithin(stagingRoot, name)
      await fs.mkdir(path.dirname(destination), { recursive: true })
      await fs.writeFile(destination, body, { flag: 'wx' })
    }
    await verifyArtifact(stagingRoot, { pin })
    const priorExists = Boolean(await fs.lstat(targetRoot).catch(error => { if (error.code === 'ENOENT') return null; throw error }))
    let previousMoved = false
    let currentMoved = false
    try {
      if (priorExists) {
        await fs.rename(targetRoot, backupRoot)
        previousMoved = true
      }
      await fs.rename(stagingRoot, targetRoot)
      currentMoved = true
      const admitted = await verifyArtifact(targetRoot, { pin })
      await fs.mkdir(path.dirname(projectionsPath), { recursive: true })
      await fs.writeFile(projectionsPath, JSON.stringify(nextProjections, null, 2) + '\n')
      if (previousMoved) await fs.rm(backupRoot, { recursive: true })
      return {
        schema: 'agentic-graph/gateway-admission/v1',
        sourceRepository: pin.repository,
        sourceRevision: pin.revision,
        manifestDigest: admitted.manifestDigest,
        fileCount: admitted.manifest.fileCount,
        payloadBytes: admitted.manifest.payloadBytes,
        ownerProjectionCount: Object.keys(nextProjections).filter(name => name.startsWith(mirrorPrefix)).length,
      }
    } catch (error) {
      if (currentMoved) await fs.rm(targetRoot, { recursive: true, force: true })
      if (previousMoved) await fs.rename(backupRoot, targetRoot)
      throw error
    }
  } catch (error) {
    await fs.rm(stagingRoot, { recursive: true, force: true })
    throw error
  }
}

const mimePattern = name => name.endsWith('.html') ? /text\/html/iu
  : name.endsWith('.css') ? /text\/css/iu
    : name.endsWith('.mjs') || name.endsWith('.js') ? /(?:javascript|ecmascript)/iu
      : name.endsWith('.json') || name.endsWith('.webmanifest') ? /(?:json|manifest)/iu
        : name.endsWith('.svg') ? /image\/svg\+xml/iu : /text\/plain/iu

async function readBoundedBody(response) {
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size >= maxFileBytes) {
        await reader.cancel().catch(() => {})
        throw new Error('Gateway live response exceeded the per-file byte budget')
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, size)
}

function normalizedOrigin(value) {
  const url = new URL(value)
  assert.ok(url.protocol === 'https:' && url.href === `${url.origin}/` && !url.username && !url.password, 'Invalid Gateway live origin')
  return url.origin
}

// Cloudflare repeats a header that several matching rules set.
const isNosniff = headers => {
  const values = (headers.get('x-content-type-options') || '').split(',').map(value => value.trim())
  return values.every(value => value === 'nosniff')
}

// Pages serves index.html only at its directory address, so the file address must lead there.
async function verifyIndexRedirect({ origin, fetchImpl }) {
  let url = new URL(`${gatewayPath}index.html`, origin)
  const status = []
  while (url.href !== `${origin}${gatewayPath}`) {
    assert.ok(status.length < 3, `Gateway index redirect did not settle at ${origin}`)
    const response = await fetchImpl(url, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    assert.ok([301, 308].includes(response.status), `Gateway index redirect failed: ${url} (HTTP ${response.status})`)
    status.push(response.status)
    url = new URL(response.headers.get('location') || '', url)
    assert.equal(url.origin, origin, `Gateway index redirect left ${origin}`)
  }
  return { path: `${gatewayPath}index.html`, status: status[0], redirectsTo: gatewayPath }
}

async function verifyLiveFile({ origin, name, expected, fetchImpl }) {
  const route = `${gatewayPath}${name}`
  const url = new URL(route, origin)
  const response = await fetchImpl(url, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  assert.equal(response.status, 200, `Gateway live route failed: ${url} (HTTP ${response.status})`)
  const contentType = response.headers.get('content-type') || ''
  assert.match(contentType, mimePattern(name), `Gateway MIME mismatch: ${url} (${contentType})`)
  const actual = await readBoundedBody(response)
  assert.ok(actual.equals(expected), `Gateway live bytes drifted: ${url} (actual ${digest(actual)}, expected ${digest(expected)})`)
  assert.ok(isNosniff(response.headers), `Gateway nosniff header missing: ${url}`)
  if (name === 'manifest.webmanifest' || name === 'sw.js') {
    assert.ok((response.headers.get('cache-control') || '').includes('no-store'), `Gateway mutable asset cache policy mismatch: ${url}`)
  }
  if (name === 'sw.js') assert.equal(response.headers.get('service-worker-allowed'), gatewayPath, `Gateway worker scope mismatch: ${url}`)
  return { path: route, status: response.status, sha256: digest(actual) }
}

export async function verifyGatewayRoute({ artifactRoot, origins, publicOrigin = 'https://airvio.co', fetchImpl = fetch, pin } = {}) {
  pin = pin === undefined ? await loadGatewayPin() : validateGatewayPin(pin)
  assert.ok(Array.isArray(origins) && origins.length > 0 && origins.length <= 3, 'Gateway live proof requires one to three origins')
  const normalizedOrigins = origins.map(normalizedOrigin)
  assert.equal(new Set(normalizedOrigins).size, normalizedOrigins.length, 'Gateway live origins must be unique')
  publicOrigin = normalizedOrigin(publicOrigin)
  const artifact = await verifyArtifact(artifactRoot, { pin })
  const gatewayCsp = await loadGatewayCsp()
  const results = []

  for (const origin of normalizedOrigins) {
    const fetchRoute = (route, options = {}) => fetchImpl(new URL(route, origin), {
      redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000), ...options,
    })
    const redirect = await fetchRoute('/agentic-gateway')
    assert.ok([301, 308].includes(redirect.status), `Gateway canonical redirect failed at ${origin}`)
    assert.equal(new URL(redirect.headers.get('location') || '', origin).href, `${origin}${gatewayPath}`, `Gateway canonical redirect target mismatch at ${origin}`)

    const observations = [await verifyIndexRedirect({ origin, fetchImpl })]
    const entries = [...artifact.files].filter(([name]) => name !== 'index.html').map(([name, bytes]) => ({ name, bytes }))
    for (let offset = 0; offset < entries.length; offset += 6) {
      const batch = entries.slice(offset, offset + 6)
      observations.push(...await Promise.all(batch.map(entry => verifyLiveFile({
        origin, name: entry.name, expected: entry.bytes, fetchImpl,
      }))))
    }
    const root = await fetchRoute(gatewayPath)
    assert.equal(root.status, 200, `Gateway directory route failed at ${origin}`)
    assert.match(root.headers.get('content-type') || '', mimePattern('index.html'), `Gateway directory MIME mismatch at ${origin}`)
    const rootBody = await readBoundedBody(root)
    const rootCanonical = origin === publicOrigin && !rootBody.equals(artifact.files.get('index.html'))
      ? normalizeCloudflarePublicHtml(rootBody, origin)
      : { body: rootBody, normalization: [] }
    assert.ok(rootCanonical.body.equals(artifact.files.get('index.html')), `Gateway directory response drifted at ${origin}`)
    assert.ok(isNosniff(root.headers), `Gateway directory nosniff header missing at ${origin}`)
    assert.ok((root.headers.get('content-security-policy') || '').includes(gatewayCsp), `Gateway root CSP mismatch at ${origin}`)
    assert.ok((root.headers.get('cache-control') || '').includes('no-store'), `Gateway root cache policy mismatch at ${origin}`)
    observations.push({ path: gatewayPath, status: root.status, sha256: digest(rootBody), normalization: rootCanonical.normalization })

    const missing = await fetchRoute(`${gatewayPath}__missing-gateway-route__`)
    assert.equal(missing.status, 404, `Gateway unknown route must return 404 at ${origin}`)
    results.push({ origin, files: observations, missingRouteStatus: missing.status })
  }
  return {
    schema: 'agentic-graph/gateway-route-proof/v1',
    sourceRepository: pin.repository,
    sourceRevision: pin.revision,
    manifestDigest: artifact.manifestDigest,
    origins: results,
  }
}

export async function bindGatewayProofToTransportEvidence({ gatewayProofPath, transportEvidencePath, outputPath, pin } = {}) {
  pin = pin === undefined ? await loadGatewayPin() : validateGatewayPin(pin)
  const gatewayProof = JSON.parse(await fs.readFile(gatewayProofPath, 'utf8'))
  const transportEvidence = JSON.parse(await fs.readFile(transportEvidencePath, 'utf8'))
  assert.equal(gatewayProof.schema, 'agentic-graph/gateway-route-proof/v1')
  assert.equal(gatewayProof.sourceRepository, pin.repository)
  assert.equal(gatewayProof.sourceRevision, pin.revision)
  assert.ok(Array.isArray(gatewayProof.origins) && gatewayProof.origins.length > 0)
  assert.equal(transportEvidence.schema, 'agentic-graph-production-transport-evidence/v1')
  assert.equal(transportEvidence.status, 'passed')
  assert.match(transportEvidence.sourceRevision, /^[0-9a-f]{40}$/u)
  assert.equal(transportEvidence.markerBytesParity, true)
  assert.ok(!Object.hasOwn(transportEvidence, 'gatewayRouteProof'), 'Gateway route proof is already bound')
  const boundEvidence = { ...transportEvidence, gatewayRouteProof: gatewayProof }
  await fs.writeFile(outputPath, JSON.stringify(boundEvidence, null, 2) + '\n', { flag: 'wx' })
  return {
    schema: 'agentic-graph/gateway-live-evidence-binding/v1',
    graphSourceRevision: transportEvidence.sourceRevision,
    gatewaySourceRevision: pin.revision,
    gatewayProofDigest: digest(Buffer.from(JSON.stringify(gatewayProof))),
  }
}

function options(args) {
  const result = {}
  for (const arg of args) {
    const separator = arg.indexOf('=')
    assert.ok(separator > 2 && arg.startsWith('--'), `Invalid argument: ${arg}`)
    const key = arg.slice(2, separator)
    assert.ok(!Object.hasOwn(result, key), `Duplicate option: --${key}`)
    result[key] = arg.slice(separator + 1)
  }
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'resolve' && args.length === 0) {
    const pin = await loadGatewayPin()
    console.log(`revision=${pin.revision}`)
  } else if (command === 'admit') {
    const argsByName = options(args)
    assert.deepEqual(Object.keys(argsByName).sort(), ['artifact', 'mirror'])
    console.log(JSON.stringify(await admitGatewayArtifact({ artifactRoot: argsByName.artifact, mirrorRoot: argsByName.mirror })))
  } else if (command === 'live') {
    const argsByName = options(args)
    assert.deepEqual(Object.keys(argsByName).sort(), ['artifact', 'origins', 'output', 'public-origin'])
    const evidence = await verifyGatewayRoute({
      artifactRoot: argsByName.artifact,
      origins: argsByName.origins.split(',').filter(Boolean),
      publicOrigin: argsByName['public-origin'],
    })
    await fs.writeFile(argsByName.output, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' })
    console.log(JSON.stringify(evidence))
  } else if (command === 'bind') {
    const argsByName = options(args)
    assert.deepEqual(Object.keys(argsByName).sort(), ['gateway-proof', 'output', 'transport-evidence'])
    console.log(JSON.stringify(await bindGatewayProofToTransportEvidence({
      gatewayProofPath: argsByName['gateway-proof'],
      transportEvidencePath: argsByName['transport-evidence'],
      outputPath: argsByName.output,
    })))
  } else {
    throw new Error('Usage: production-gateway.mjs resolve | admit --artifact=<dir> --mirror=<dir> | live --artifact=<dir> --origins=<comma-separated-origins> --public-origin=<origin> --output=<file> | bind --gateway-proof=<file> --transport-evidence=<file> --output=<file>')
  }
}
