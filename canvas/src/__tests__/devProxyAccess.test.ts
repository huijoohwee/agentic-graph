import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer, type Plugin, type ViteDevServer } from 'vite'

const SECRET = 'only on this computer'
const PUBLIC_ADDRESS = 'http://93.184.216.34/page'
const REPOSITORY = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '')
const OTHER_PAGES: Record<string, Record<string, string>> = {
  'another website': { origin: 'https://other.example', 'sec-fetch-site': 'cross-site' },
  'another website in an older browser': { origin: 'https://other.example' },
  'another port on this computer': { 'sec-fetch-site': 'same-site' },
  'a sandboxed frame': { origin: 'null' },
}

let folder = ''
let secretFile = ''
let privateServer: http.Server
let privateOrigin = ''
let privateRequests = 0
let vite: ViteDevServer
let devServer: http.Server
let devOrigin = ''
const nativeFetch = globalThis.fetch

const listen = async (server: http.Server): Promise<string> => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const send = (method: string, route: string, headers: Record<string, string> = {}, body = '') =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const request = http.request(`${devOrigin}${route}`, { method, headers }, response => {
      response.resume()
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers }))
    })
    request.on('error', reject)
    request.end(body)
  })
// node:http, because fetch does not let a caller set Host.
const get = (route: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    http.get(`${devOrigin}${route}`, { headers }, response => {
      const chunks: Buffer[] = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }))
      response.on('error', reject)
    }).on('error', reject)
  })
const proxyRoutes = (target: string): string[] => {
  const { origin, pathname } = new URL(target)
  return [
    ...['/__fetch_remote', '/__webpage_proxy', '/__webpage_asset_proxy'].map(route => `${route}?url=${encodeURIComponent(target)}`),
    `/__webpage_asset_path/${encodeURIComponent(origin)}${pathname}`,
  ]
}
const answerWith = (body: string, final: { url: string; redirected: boolean }) => {
  globalThis.fetch = (async () => Object.defineProperties(new Response(body, { headers: { 'content-type': 'text/html' } }), {
    url: { value: final.url }, redirected: { value: final.redirected },
  })) as typeof fetch
}

before(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'dev-proxy-access-'))
  secretFile = path.join(folder, 'secret.txt')
  await writeFile(secretFile, SECRET)
  privateServer = http.createServer((_request, response) => {
    privateRequests += 1
    response.writeHead(200, { 'content-type': 'text/html' })
    response.end(`<!doctype html><title>Local page</title><p>${SECRET}</p>`)
  })
  privateOrigin = await listen(privateServer)

  // The routes come from the real config and run in a real Vite server, in the order Vite gives them.
  const { default: viteConfig } = await import(new URL('../../vite.config.ts', import.meta.url).href)
  const config = await viteConfig({ command: 'serve', mode: 'development' })
  const routes = /^agentic-graph-(?:known-host|codebase-file|kg-fs-write|kg-fs-list|remote-fetch-proxy|webpage-proxy)-dev$/
  const plugins = (config.plugins as unknown[]).flat(Infinity).filter((plugin): plugin is Plugin => routes.test((plugin as Plugin | null)?.name ?? ''))
  vite = await createServer({
    configFile: false, root: folder, appType: 'custom', logLevel: 'silent', plugins,
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, watch: null, ws: false },
  })
  devServer = http.createServer(vite.middlewares)
  devOrigin = await listen(devServer)
})

beforeEach(() => {
  privateRequests = 0
  globalThis.fetch = nativeFetch
})

after(async () => {
  globalThis.fetch = nativeFetch
  devServer?.close()
  privateServer?.close()
  await vite?.close()
  await rm(folder, { recursive: true, force: true })
})

test('no proxy reads a file from this computer, whoever asks', async () => {
  const paths = [secretFile, path.relative(process.cwd(), secretFile), `file://${secretFile}`, 'package.json', '../package.json', 'mcp/LICENSE']
  for (const [route, status] of [['/__fetch_remote', 400], ['/__webpage_asset_proxy', 400], ['/__webpage_proxy', 307]] as const) {
    for (const target of paths) {
      for (const headers of [{}, { 'sec-fetch-site': 'same-origin' }, OTHER_PAGES['another website']!]) {
        const reply = await get(`${route}?url=${encodeURIComponent(target)}`, headers)
        assert.equal(reply.status, status, `${route} ${target}`)
        assert.doesNotMatch(reply.body, /only on this computer|MIT License|"name"/)
      }
    }
  }
})

test('a page stored in the workspace comes from its own route, which other websites cannot read', async () => {
  const open = async (target: string, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) => {
    const redirect = await get(`/__webpage_proxy?url=${encodeURIComponent(target)}`)
    assert.match(String(redirect.headers.location), /^\/__codebase_asset\?path=/)
    return get(String(redirect.headers.location), headers)
  }
  const stored = `${path.basename(REPOSITORY)}/mcp/LICENSE`
  const page = await open(stored)
  assert.equal(page.status, 200)
  assert.match(page.body, /MIT License/)
  assert.equal(page.headers['access-control-allow-origin'], undefined)
  assert.equal((await open(stored, OTHER_PAGES['another website'])).status, 403)
  for (const outside of [secretFile, path.relative(path.dirname(REPOSITORY), secretFile), `file://${secretFile}`])
    assert.ok(!(await open(outside)).body.includes(SECRET), outside)
})

test('another page cannot reach addresses on this computer through a proxy', async () => {
  for (const [page, headers] of Object.entries(OTHER_PAGES)) {
    for (const route of proxyRoutes(`${privateOrigin}/secret`)) {
      const reply = await get(route, headers)
      assert.ok(!reply.body.includes(SECRET), `${page}: ${route}`)
      assert.equal(privateRequests, 0, `${page} made the dev server call ${route}`)
    }
  }
})

test('another page cannot get there through a redirect either', async () => {
  answerWith(SECRET, { url: `${privateOrigin}/secret`, redirected: true })
  for (const route of proxyRoutes(PUBLIC_ADDRESS)) {
    const reply = await get(route, OTHER_PAGES['another website'])
    assert.ok(!reply.body.includes(SECRET), route)
  }
})

test('another page still gets public content, which previews in sandboxed frames need', async () => {
  answerWith('<p>public</p>', { url: PUBLIC_ADDRESS, redirected: false })
  const [fetchRoute, , , assetRoute] = proxyRoutes(PUBLIC_ADDRESS)
  for (const route of [fetchRoute!, assetRoute!]) {
    const reply = await get(route, OTHER_PAGES['a sandboxed frame'])
    assert.equal(reply.status, 200, route)
    assert.match(reply.body, /public/)
  }
})

test('the app can still open a page that runs on this computer', async () => {
  for (const headers of [{ 'sec-fetch-site': 'same-origin' }, {}]) {
    for (const route of proxyRoutes(`${privateOrigin}/page`).slice(0, 2)) {
      const reply = await get(route, headers)
      assert.equal(reply.status, 200, route)
      assert.match(reply.body, new RegExp(SECRET))
    }
  }
})

test('a proxied page runs as the app only when the app loads it', async () => {
  for (const route of proxyRoutes(`${privateOrigin}/page`)) {
    assert.equal((await get(route, { 'sec-fetch-site': 'same-origin' })).headers['content-security-policy'], undefined, route)
    for (const headers of [{ 'sec-fetch-site': 'none' }, {}]) {
      assert.match(String((await get(route, headers)).headers['content-security-policy']), /^sandbox(?!.*allow-same-origin)/, route)
    }
  }
  answerWith('<p>public</p>', { url: PUBLIC_ADDRESS, redirected: false })
  for (const route of proxyRoutes(PUBLIC_ADDRESS)) {
    assert.match(String((await get(route, OTHER_PAGES['another website'])).headers['content-security-policy']), /^sandbox(?!.*allow-same-origin)/, route)
  }
})

test('an unknown host name is refused before any route answers', async () => {
  const [route] = proxyRoutes(`${privateOrigin}/page`)
  for (const host of ['127.0.0.1:5173', 'localhost:5173', 'app.localhost:5173', '[::1]:5173'])
    assert.equal((await get(route!, { host })).status, 200, host)
  privateRequests = 0
  for (const host of ['other.example', 'other.example:5173', 'localhost.other.example:5173', '127.0.0.1.other.example'])
    assert.equal((await get(route!, { host })).status, 403, host)
  assert.equal(privateRequests, 0)
})

test('another page cannot write, list or run anything through the other routes', async () => {
  const target = path.join(REPOSITORY, `dev-proxy-access-probe-${process.pid}.md`)
  const body = JSON.stringify({ path: target, text: 'written by another page' })
  try {
    for (const [page, headers] of Object.entries(OTHER_PAGES)) {
      for (const route of ['/__agentic_os_fs_write', '/__AGENTIC_OS_FS_WRITE', '/__agentic_os_fs_list', '/__chat_proxy', '/agentic-os/control-plane/mcp']) {
        assert.equal((await send('POST', route, { ...headers, 'content-type': 'text/plain' }, body)).status, 403, `${page}: ${route}`)
        const preflight = await send('OPTIONS', route, { ...headers, 'access-control-request-method': 'POST' })
        assert.equal(preflight.status, 403, `${page}: ${route}`)
        assert.equal(preflight.headers['access-control-allow-origin'], undefined, `${page}: ${route}`)
      }
      await assert.rejects(stat(target), `${page} wrote a file`)
    }
  } finally {
    await rm(target, { force: true })
  }
})

test('the app and programs outside a browser still reach those routes', async () => {
  for (const headers of [{ 'sec-fetch-site': 'same-origin' }, {}]) {
    assert.notEqual((await send('POST', '/__agentic_os_fs_write', headers, 'not json')).status, 403)
  }
})

test('a sandboxed frame may display a stored file, but not load it as a page or a script', async () => {
  const route = `/__codebase_asset?path=${encodeURIComponent(`${path.basename(REPOSITORY)}/mcp/LICENSE`)}`
  const from = (destination: string) => ({ 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': destination })
  for (const destination of ['image', 'video', 'audio', 'style']) assert.equal((await get(route, from(destination))).status, 200, destination)
  for (const destination of ['script', 'document', 'iframe', 'empty']) assert.equal((await get(route, from(destination))).status, 403, destination)
})
