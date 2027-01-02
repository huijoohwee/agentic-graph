import assert from 'node:assert/strict'
import test from 'node:test'
import * as Y from 'yjs'

import { encodeYjsUpdateBase64 } from 'grph-shared/collaboration/yjsSnapshot'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { initWindowHarness } from '@/tests/lib/windowHarness'
import { MemoryStorage } from '@/tests/lib/memoryStorage'
import { withDurableBrowserStorage } from '../helpers/durable-browser-storage'
import { resetWorkspaceFsForTests, getWorkspaceFs } from '@/features/workspace-fs/workspaceFs'
import { createWebMcpToolExposure, WEB_MCP_EXPOSURE_BUDGET, WEB_MCP_TOOL_SCOPES, measureWebMcpExposure } from '@/features/agent-ready/webMcpToolExposure.mjs'
import { getAgenticGraphWebMcpToolRegistry } from '@/features/agent-ready/webMcpToolRegistry'
import { AUTHOR_DIAGRAM_TOOL_NAME } from '@/features/agent-ready/authorDiagramAgentReadyContract.mjs'
import { inspectLocalCanvasTopology } from '@/features/agent-ready/localCanvasTopologyInspection'
import { WORKSPACE_EXPORT_MENU_ITEMS } from '@/lib/toolbar/exportMenuSsot'
import { resolveMermaidExportText } from '@/features/markdown-workspace/main/exports/exportMermaid'
import { exportCanvasSvg } from '@/features/markdown-workspace/main/exports/exportSvg'
import { exportGraphJson } from '@/features/markdown-workspace/main/exports/exportJson'
import { buildLocalDocumentShareUrl, parseLocalDocumentShareHash } from '@/features/canvas/localDocumentShare'
import { applyRemoteDocumentToMarkdownWorkspace } from '@/lib/markdown-workspace-runtime/useMarkdownWorkspaceCollaborationRuntimeBridge'
import { serializeCollaborationYDocStateBase64 } from 'grph-shared/collaboration/yjsSnapshot'
import { AgenticGraphCanvasSyncRoom } from '../../../../cloudflare/workers/agentic-graph-storage/canvasSyncRoom'
import { DIAGRAM_NODE_DELTA_SCHEMA } from '../../../../cloudflare/workers/agentic-graph-storage/sharedCanvasNode/nodeDeltaContract'
import { SharedCanvasNodeStore } from '../../../../cloudflare/workers/agentic-graph-storage/sharedCanvasNode/nodeStorage'
import { handleSharedNodeRoomMessage } from '../../../../cloudflare/workers/agentic-graph-storage/sharedCanvasNode/nodeRoomDispatch'

test('WebMCP exposes agentic-graph.author_diagram within budget and applies replace/patch to WorkspaceFS + canvas', async () => {
  await withDurableBrowserStorage(async () => {
    const { restore: restoreDom } = initJsdomHarness()
    const { restore: restoreWindow } = initWindowHarness({ storage: new MemoryStorage() })
    try {
    resetWorkspaceFsForTests()
    const registry = getAgenticGraphWebMcpToolRegistry()
    const exposure = createWebMcpToolExposure(registry, scope => ({ scope }))
    for (const scope of Object.keys(WEB_MCP_TOOL_SCOPES)) {
      const tools = exposure.get(scope)
      const measured = measureWebMcpExposure(tools)
      assert.ok(measured.tools <= WEB_MCP_EXPOSURE_BUDGET.tools, `${scope} tool count within budget`)
      assert.ok(measured.bytes <= WEB_MCP_EXPOSURE_BUDGET.bytes, `${scope} byte size within budget`)
    }
    const graphTools = exposure.get('graph')
    assert.ok(graphTools.some((tool: { name: string }) => tool.name === AUTHOR_DIAGRAM_TOOL_NAME))

    const replaced = await registry.execute(AUTHOR_DIAGRAM_TOOL_NAME, {
      mode: 'replace',
      format: 'structured',
      title: 'Auth Flow',
      workspacePath: '/diagrams/auth-flow.md',
      nodes: [
        { id: 'client', label: 'Client' },
        { id: 'idp', label: 'Identity Provider' },
      ],
      edges: [{ id: 'e-login', source: 'client', target: 'idp', label: 'OIDC' }],
    }) as { ok: boolean; workspacePath: string; summary: { nodeCount: number; edgeCount: number } }
    assert.equal(replaced.ok, true)
    assert.equal(replaced.workspacePath, '/diagrams/auth-flow.md')
    assert.equal(replaced.summary.nodeCount, 2)

    const patched = await registry.execute(AUTHOR_DIAGRAM_TOOL_NAME, {
      mode: 'patch',
      format: 'structured',
      workspacePath: '/diagrams/auth-flow.md',
      nodes: [{ id: 'token-store', label: 'Token Store' }],
      edges: [{ id: 'e-store', source: 'idp', target: 'token-store', label: 'persist' }],
    }) as { ok: boolean; summary: { nodeCount: number; edgeCount: number } }
    assert.equal(patched.ok, true)
    assert.equal(patched.summary.nodeCount, 3)
    assert.equal(patched.summary.edgeCount, 2)

    const fs = await getWorkspaceFs()
    const savedText = await fs.readFileText('/diagrams/auth-flow.md')
    assert.match(String(savedText || ''), /token-store/)
    } finally {
      resetWorkspaceFsForTests()
      restoreWindow()
      restoreDom()
    }
  })
})

test('CanvasSyncRoom blocks viewer writes, persists room document in DO storage, and accepts diagram Yjs deltas', async () => {
  const storeMap = new Map<string, unknown>()
  const sockets: Array<{ sent: unknown[]; attachment: unknown; send: (msg: string) => void; serializeAttachment: (v: unknown) => void; deserializeAttachment: () => unknown }> = []
  const prevPair = (globalThis as Record<string, unknown>).WebSocketPair
  ;(globalThis as Record<string, unknown>).WebSocketPair = class {
    0: unknown
    1: unknown
    constructor() {
      let attachment: unknown = null
      const sent: unknown[] = []
      const server = {
        sent,
        get attachment() { return attachment },
        send: (msg: string) => { sent.push(JSON.parse(msg)) },
        serializeAttachment: (v: unknown) => { attachment = v },
        deserializeAttachment: () => attachment,
      }
      this[0] = {}
      this[1] = server
      sockets.push(server)
    }
  }
  try {
    const room = new AgenticGraphCanvasSyncRoom({
      storage: {
        get: async (key: string) => storeMap.get(key),
        put: async (key: string, value: unknown) => { storeMap.set(key, value) },
      },
      acceptWebSocket: () => undefined,
      getWebSockets: () => sockets as unknown as WebSocket[],
    })

    const makeConnectReq = (userId: string, role: string) =>
      new Request('https://storage.example/connect', {
        headers: {
          upgrade: 'websocket',
          'x-agentic-graph-room-workspace-id': 'ws-1',
          'x-agentic-graph-room-id': 'diagrams/arch.md',
          'x-agentic-graph-user-id': userId,
          'x-agentic-graph-session-id': `sess-${userId}`,
          'x-agentic-graph-user-display-name': userId,
          'x-agentic-graph-room-role': role,
        },
      })

    try { await room.fetch(makeConnectReq('viewer-1', 'viewer')) } catch { /* Node Response(101) */ }
    const viewerSocket = sockets[0]!
    await room.webSocketMessage(viewerSocket as unknown as WebSocket, JSON.stringify({
      type: 'document.seed',
      documentKey: 'diagrams/arch.md',
      text: '# Malicious viewer overwrite',
    }))
    assert.ok(viewerSocket.sent.some(msg => (msg as { code?: string }).code === 'forbidden'))
    assert.equal(storeMap.has('room-doc:ws-1:diagrams/arch.md'), false)

    try { await room.fetch(makeConnectReq('editor-1', 'editor')) } catch { /* Node Response(101) */ }
    const editorSocket = sockets[1]!
    await room.webSocketMessage(editorSocket as unknown as WebSocket, JSON.stringify({
      type: 'document.seed',
      documentKey: 'diagrams/arch.md',
      text: '---\nflow:\n  nodes:\n    - id: a\n---\n',
    }))
    assert.equal((storeMap.get('room-doc:ws-1:diagrams/arch.md') as { revision: number }).revision, 1)

    try { await room.fetch(makeConnectReq('joiner-2', 'editor')) } catch { /* Node Response(101) */ }
    const joinerSocket = sockets[2]!
    const connectedMsg = joinerSocket.sent.find(msg => (msg as { type?: string }).type === 'room.connected') as { hasPersistedDocument?: boolean; revision?: number }
    const hydratedMsg = joinerSocket.sent.find(msg => (msg as { type?: string }).type === 'document.state') as { documentKind?: 'markdown'; stateBase64?: string }
    assert.equal(connectedMsg?.hasPersistedDocument, true)
    assert.equal(connectedMsg?.revision, 1)
    assert.match(serializeCollaborationYDocStateBase64({ documentKind: 'markdown', yjsStateBase64: String(hydratedMsg?.stateBase64 || '') }), /nodes:/)

    // Diagram Yjs delta without commerce transactionSide
    const ydoc = new Y.Doc()
    ydoc.getMap('payload').set('label', 'Updated Node')
    const update = Y.encodeStateAsUpdate(ydoc)
    const nodeStore = new SharedCanvasNodeStore({
      storage: {
        get: async (key: string) => storeMap.get(key),
        put: async (key: string, value: unknown) => { storeMap.set(key, value) },
      },
      config: { maxDeltaBytes: 4096, maxPayloadBytes: 8192, replayLogMaxEntries: 8 },
    })
    const broadcasts: unknown[] = []
    await handleSharedNodeRoomMessage({
      store: nodeStore,
      socket: { send: () => undefined },
      attachment: { workspaceId: 'ws-1', roomId: 'diagrams/arch.md', role: 'editor', transactionSide: null },
      payload: {
        type: 'node.delta',
        schema: DIAGRAM_NODE_DELTA_SCHEMA,
        nodeId: 'node-a',
        transactionId: 'diagram',
        clientSeq: 1,
        updateBase64: encodeYjsUpdateBase64(update),
        updateByteLength: update.byteLength,
        expectedScope: 'shared',
      },
      broadcastJson: body => broadcasts.push(body),
    })
    assert.equal(broadcasts.length, 1)
    assert.equal((broadcasts[0] as { type?: string }).type, 'node.delta.accepted')

    const setDocCalls: Array<Record<string, unknown>> = []
    await applyRemoteDocumentToMarkdownWorkspace({
      activeDocumentKey: 'diagrams/arch.md',
      documentKey: 'diagrams/arch.md',
      text: '# Synced',
      setActiveMarkdownDocument: async args => { setDocCalls.push(args as Record<string, unknown>); return true },
      setActiveText: () => undefined,
    })
    assert.equal(setDocCalls[0]?.applyToGraph, true)
  } finally {
    ;(globalThis as Record<string, unknown>).WebSocketPair = prevPair
  }
})

test('Exports (.mmd, vector SVG, activeRenderGraphData JSON), compressed #kgShare=, and keyword topology work end-to-end', async () => {
  const { restore: restoreDom } = initJsdomHarness()
  try {
    assert.ok(WORKSPACE_EXPORT_MENU_ITEMS.some(item => item.id === 'mermaid' && item.menuLabel.includes('.mmd')))

    const mmdFromGraph = resolveMermaidExportText({
      graphData: {
        type: 'Graph',
        nodes: [
          { id: 'n1', label: 'Start', type: 'Concept' },
          { id: 'n2', label: 'Finish', type: 'Concept' },
        ],
        edges: [{ id: 'e1', source: 'n1', target: 'n2', label: 'done', type: 'flow' }],
      },
    })
    assert.match(mmdFromGraph, /flowchart/)
    assert.match(mmdFromGraph, /Start/)

    const mmdPassthrough = resolveMermaidExportText({
      markdownText: 'sequenceDiagram\n  Client->>Server: Ping',
      documentName: 'seq.mmd',
    })
    assert.equal(mmdPassthrough, 'sequenceDiagram\n  Client->>Server: Ping\n')

    // Vector SVG preferred over raster DOM capture in 2D mode
    let vectorCalled = 0
    await exportCanvasSvg({
      exportBaseName: 'vector-check',
      pushUiToast: () => undefined,
      getStore: () => ({
        graphData: { type: 'Graph', nodes: [], edges: [] },
        schema: {},
        canvasRenderMode: '2d',
        renderMediaAsNodes: false,
        captureCanvasSvgSnapshot: async () => {
          vectorCalled += 1
          return '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="100" height="50"/></svg>'
        },
        captureCanvasPngSnapshot: async () => {
          throw new Error('raster fallback should not run when vector SVG snapshot succeeds')
        },
      }),
    })
    assert.equal(vectorCalled, 1)

    // Compressed #kgShare= supports > 4 KiB up to 32 KiB
    const largeDiagram = `---\ntitle: Large Diagram\n---\n\n\`\`\`mermaid\nflowchart TD\n${Array.from({ length: 220 }, (_, i) => `  N${i}["Node ${i}"] --> N${i + 1}["Node ${i + 1}"]`).join('\n')}\n\`\`\`\n`
    assert.ok(new TextEncoder().encode(largeDiagram).byteLength > 4_096)
    const shareUrl = buildLocalDocumentShareUrl({
      title: 'large-diagram.md',
      markdown: largeDiagram,
      baseUrl: 'https://airvio.co/agentic-graph/',
    })
    assert.ok(shareUrl)
    const parsedShare = parseLocalDocumentShareHash(new URL(shareUrl!).hash)
    assert.equal(parsedShare?.status, 'shared')
    if (parsedShare?.status === 'shared') {
      assert.equal(parsedShare.document.markdown, largeDiagram)
    }

    // Keyword semantic mode topology inspection derives active keyword render graph
    const keywordInspection = inspectLocalCanvasTopology({
      graphData: { type: 'Graph', nodes: [{ id: 'baseline-only', label: 'Baseline', type: 'Concept', properties: {} }], edges: [] },
      graphDataRevision: 2,
      documentSemanticMode: 'keyword',
      markdownDocumentName: 'architecture.md',
      markdownDocumentText: '# Distributed Consensus\n\nRaft consensus replicates log entries across follower nodes with leader election.\n',
      canvasRenderMode: '2d',
      canvas2dRenderer: 'd3',
    })
    assert.equal(keywordInspection.available, true)
    assert.equal(keywordInspection.graphScope, 'active-render-graph')
    assert.equal(keywordInspection.activeViewAccurate, true)
    assert.equal(keywordInspection.message, null)

    // exportGraphJson prefers activeRenderGraphData when present without throwing when empty
    const toasts: string[] = []
    await exportGraphJson({
      graphData: null,
      activeRenderGraphData: null,
      exportBaseName: 'empty',
      pushUiToast: toast => toasts.push(toast.id || ''),
    })
    assert.deepEqual(toasts, ['export-json-missing-graph'])
  } finally {
    restoreDom()
  }
})
