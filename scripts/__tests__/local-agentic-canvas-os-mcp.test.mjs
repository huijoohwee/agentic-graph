import assert from 'node:assert/strict'
import { request } from 'node:http'
import test from 'node:test'

import { createLocalAgenticCanvasOsMcpServer } from '../local-agentic-canvas-os-mcp.mjs'

const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    server.off('error', reject)
    resolve(server.address().port)
  })
})

const close = server => new Promise(resolve => server.close(resolve))

test('local Agentic Canvas OS MCP is session-bound, bounded, and returns structured catalog evidence', async () => {
  const payload = {
    ok: true,
    sourceRevision: 'a'.repeat(40),
    catalogDigest: 'b'.repeat(64),
    routingSchema: 'agentic-canvas-os-docs-routing/v1',
    routingDigest: 'c'.repeat(64),
    counts: { command: 1, semantic: 1, binding: 1 },
    catalog: [{ token: '/verify', kind: 'command' }],
  }
  const server = createLocalAgenticCanvasOsMcpServer({ invoke: async () => payload })
  const port = await listen(server)
  const endpoint = `http://127.0.0.1:${port}/agentic-os/control-plane/mcp`
  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`)
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), {
      schema: 'agentic-graph-local-agentic-canvas-os-mcp-health/v1', status: 'ready',
    })

    const initialized = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    })
    const sessionId = initialized.headers.get('mcp-session-id')
    assert.ok(sessionId)
    assert.equal(initialized.headers.get('access-control-expose-headers'), 'mcp-session-id')
    assert.equal((await initialized.json()).result.protocolVersion, '2024-11-05')

    const called = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'agentic-graph.agentic_canvas_os.docs.invoke', arguments: { query: '/' } },
      }),
    })
    const result = await called.json()
    assert.deepEqual(result.result.structuredContent, payload)
    assert.equal(JSON.parse(result.result.content[0].text).sourceRevision, payload.sourceRevision)

    const rejected = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'mcp-session-id': 'expired' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: {} }),
    })
    assert.equal((await rejected.json()).error.code, -32001)
  } finally {
    await close(server)
  }
})

const send = (port, { method = 'POST', path = '/agentic-os/control-plane/mcp', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, method, path, headers }, response => {
      response.resume()
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers }))
    })
    outgoing.on('error', reject)
    outgoing.end(body)
  })

test('only this machine may use the local docs server, whatever page or host name asks', async () => {
  let invoked = 0
  const server = createLocalAgenticCanvasOsMcpServer({ invoke: async () => { invoked += 1; return { ok: true } } })
  const port = await listen(server)
  const json = { 'content-type': 'application/json' }
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  try {
    const refusals = [
      { headers: { ...json, origin: 'https://example.com' }, body },
      { headers: { ...json, origin: 'null' }, body },
      { headers: { ...json, origin: 'http://localhost.example.com' }, body },
      { headers: { ...json, host: `rebound.example.com:${port}` }, body },
      { method: 'OPTIONS', headers: { origin: 'https://example.com', 'access-control-request-method': 'POST' } },
      { method: 'GET', path: '/health', headers: { origin: 'https://example.com' } },
    ]
    for (const refusal of refusals) {
      const refused = await send(port, refusal)
      assert.equal(refused.status, 403, JSON.stringify(refusal))
      assert.equal(refused.headers['access-control-allow-origin'], undefined)
      assert.equal(refused.headers['mcp-session-id'], undefined)
    }
    assert.equal(invoked, 0)

    const origin = 'http://localhost:5173'
    const preflight = await send(port, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } })
    assert.equal(preflight.status, 204)
    const allowed = await send(port, { headers: { ...json, origin }, body })
    assert.equal(allowed.status, 200)
    for (const reply of [preflight, allowed]) {
      assert.equal(reply.headers['access-control-allow-origin'], origin)
      assert.equal(reply.headers.vary, 'origin')
    }
    const native = await send(port, { headers: json, body })
    assert.equal(native.status, 200)
    assert.equal(native.headers['access-control-allow-origin'], undefined)
  } finally {
    await close(server)
  }
})
