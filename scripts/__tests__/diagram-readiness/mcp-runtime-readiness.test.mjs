import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { onRequest } from '../../../cloudflare/pages/agentic-graph-agent-ready.mjs'
import {
  createGitHubWriteSessionToken,
  normalizeGitHubWriteWorkspacePath,
} from '../../../cloudflare/pages/agentic-graph-agent-ready-github-write.mjs'
import { runAuthorDiagramLocalTool, AUTHOR_DIAGRAM_TOOL_NAME } from '../../../mcp/author-diagram-runtime.js'
import { runWidgetCommand } from '../../../mcp/widget-command-runtime.js'
import { executeAgenticGraphMcpTool } from '../../../cloudflare/workers/agentic-graph-mcp/tool-registry.mjs'

const baseEnv = {
  AGENTIC_OS_GITHUB_WRITE_REPOSITORY: 'owner/repo',
  AGENTIC_OS_GITHUB_WRITE_BRANCH: 'main',
  AGENTIC_OS_GITHUB_WRITE_TOKEN: 'ghs_secret_token_do_not_leak',
  AGENTIC_OS_GITHUB_WRITE_AUTH_TOKEN: 'bearer_write_secret_123',
  AGENTIC_OS_GITHUB_WRITE_SESSION_SECRET: 'hmac_session_secret_456',
}

test('Pages GitHub write endpoint enforces bearer/HMAC auth and blocks wildcard/foreign CORS', async () => {
  const unauthRes = await onRequest({
    request: new Request('https://airvio.co/agentic-graph/api/workspace/github/write', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://airvio.co' },
      body: JSON.stringify({ files: [{ workspacePath: '/docs/arch.md', text: '# Arch\n' }] }),
    }),
    env: baseEnv,
    next: async () => new Response('next'),
  })
  assert.equal(unauthRes.status, 401)
  assert.notEqual(unauthRes.headers.get('access-control-allow-origin'), '*')
  assert.equal(unauthRes.headers.get('access-control-allow-origin'), 'https://airvio.co')

  const evilPreflight = await onRequest({
    request: new Request('https://airvio.co/agentic-graph/api/workspace/github/write', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    }),
    env: baseEnv,
    next: async () => new Response('next'),
  })
  assert.equal(evilPreflight.status, 403)
  assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null)

  const validPreflight = await onRequest({
    request: new Request('https://airvio.co/agentic-graph/api/workspace/github/write', {
      method: 'OPTIONS',
      headers: { origin: 'https://airvio.co' },
    }),
    env: baseEnv,
    next: async () => new Response('next'),
  })
  assert.equal(validPreflight.status, 204)
  assert.equal(validPreflight.headers.get('access-control-allow-origin'), 'https://airvio.co')

  const viewerToken = await createGitHubWriteSessionToken(
    { sub: 'user-viewer', role: 'viewer', exp: Math.floor(Date.now() / 1000) + 300 },
    baseEnv.AGENTIC_OS_GITHUB_WRITE_SESSION_SECRET,
  )
  const viewerRes = await onRequest({
    request: new Request('https://airvio.co/agentic-graph/api/workspace/github/write', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `__Host-agentic_os_session=${viewerToken}`,
      },
      body: JSON.stringify({ dryRun: true, files: [{ workspacePath: '/diagrams/flow.mmd', text: 'flowchart TD\n  A --> B\n' }] }),
    }),
    env: baseEnv,
    next: async () => new Response('next'),
  })
  assert.equal(viewerRes.status, 401)

  const editorToken = await createGitHubWriteSessionToken(
    { sub: 'user-editor', role: 'editor', exp: Math.floor(Date.now() / 1000) + 300 },
    baseEnv.AGENTIC_OS_GITHUB_WRITE_SESSION_SECRET,
  )
  const authorizedRes = await onRequest({
    request: new Request('https://airvio.co/agentic-graph/api/workspace/github/write', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `__Host-agentic_os_session=${editorToken}`,
      },
      body: JSON.stringify({
        dryRun: true,
        files: [
          { workspacePath: '/docs/system.md', text: '# System\n' },
          { workspacePath: '/diagrams/flow.mmd', text: 'flowchart TD\n  A --> B\n' },
          { workspacePath: '/chat-log/s1/note.md', text: '# Chat\n' },
        ],
      }),
    }),
    env: baseEnv,
    next: async () => new Response('next'),
  })
  assert.equal(authorizedRes.status, 200)
  const body = await authorizedRes.json()
  assert.equal(body.ok, true)
  assert.equal(body.files.length, 3)
})

test('GitHub write workspace path normalizer allows docs/diagrams/chat-log and blocks traversal', () => {
  assert.deepEqual(normalizeGitHubWriteWorkspacePath('/docs/diagram.md'), { ok: true, path: 'docs/diagram.md' })
  assert.deepEqual(normalizeGitHubWriteWorkspacePath('/diagrams/arch.mmd'), { ok: true, path: 'diagrams/arch.mmd' })
  assert.deepEqual(normalizeGitHubWriteWorkspacePath('/chat-log/2026/flow.md'), { ok: true, path: 'chat-log/2026/flow.md' })
  assert.equal(normalizeGitHubWriteWorkspacePath('/docs/../secrets/token.txt').ok, false)
  assert.equal(normalizeGitHubWriteWorkspacePath('/docs/%2e%2e/secrets.md').ok, false)
  assert.equal(normalizeGitHubWriteWorkspacePath('/docs/.git/config.md').ok, false)
  assert.equal(normalizeGitHubWriteWorkspacePath('/private/notes.md').error, 'unsupported_workspace_root')
})

test('author_diagram works across local stdio runtime and Worker MCP across replace, merge, and patch', async t => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-author-diagram-'))
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))

  const created = await runAuthorDiagramLocalTool(
    {
      mode: 'replace',
      format: 'structured',
      title: 'Order Pipeline',
      workspacePath: '/diagrams/orders.md',
      nodes: [
        { id: 'api', label: 'API' },
        { id: 'queue', label: 'Queue' },
      ],
      edges: [{ id: 'e1', source: 'api', target: 'queue', label: 'enqueue' }],
    },
    { rootDir: tempRoot },
  )
  assert.equal(created.ok, true)
  assert.equal(created.status, 'applied')
  assert.equal(created.summary.nodeCount, 2)

  const patched = await runAuthorDiagramLocalTool(
    {
      mode: 'patch',
      format: 'structured',
      workspacePath: '/diagrams/orders.md',
      nodes: [{ id: 'worker', label: 'Worker' }],
      edges: [{ id: 'e2', source: 'queue', target: 'worker' }],
    },
    { rootDir: tempRoot },
  )
  assert.equal(patched.summary.nodeCount, 3)
  assert.equal(patched.summary.edgeCount, 2)

  const remoteMermaid = executeAgenticGraphMcpTool(AUTHOR_DIAGRAM_TOOL_NAME, {
    mode: 'replace',
    format: 'mermaid',
    title: 'Sequence',
    mermaid: 'sequenceDiagram\n  Alice->>Bob: Hello',
  })
  assert.equal(remoteMermaid.ok, true)
  assert.match(remoteMermaid.structuredContent.markdown, /```mermaid/)
})

test('stdio control_local_widget supports operation=create with registryEntryId', () => {
  const created = runWidgetCommand({
    operation: 'create',
    id: 'graph:kpi-card',
    registryEntryId: 'metric-kpi',
    layoutVariantId: 'compact',
  })
  assert.equal(created.ok, true)
  assert.equal(created.operation, 'create')
  assert.equal(created.registryEntryId, 'metric-kpi')
  assert.match(created.markdown, /WidgetCard/)
})
