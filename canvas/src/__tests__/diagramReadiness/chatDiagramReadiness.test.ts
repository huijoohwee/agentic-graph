import assert from 'node:assert/strict'
import { useGraphStore } from '@/hooks/useGraphStore'
import { getWorkspaceFs } from '@/features/workspace-fs/workspaceFs'
import { UNTITLED_CANVAS_WORKSPACE_PATH } from '@/hooks/store/commitCanvasAuthoring'
import {
  isCanvasDiagramRefinementRequest,
  isCanvasDrawingRequest,
  isExplicitLocalCanvasSyntax,
  isStructuredDiagramAuthoringPrompt,
} from '@/features/chat/promptPresetInvocation'
import { submitCanvasProjection } from '@/features/chat/floatingPanelChat/canvasProjectionSubmit'
import { generateCanvasDiagramPaths, generateCanvasDiagramSpec } from '@/features/chat/floatingPanelChat/canvasDiagramGeneration'
import { buildChatSubmitAiGatewayConfig } from '@/features/chat/floatingPanelChat/floatingPanelChatAiGateway'
import { createChatSubmitRequestSender } from '@/features/chat/floatingPanelChat/floatingPanelChatSubmitRequest'
import { executeChatSubmitTransportAttempt, parseRetryAfterDelayMs } from '@/features/chat/floatingPanelChat/floatingPanelChatSubmitTransport'
import { resolveSubmitRuntimeFriendlyMessage } from '@/features/chat/floatingPanelChat/floatingPanelChatSubmitErrors'
import {
  accumulateAssistantToolCalls,
  extractAssistantStreamDelta,
} from '@/features/chat/floatingPanelChat/floatingPanelChatStreamParsing'
import { executeAssistantDiagramToolCalls } from '@/features/chat/floatingPanelChat/floatingPanelChatToolCalls'
import { parseProviderDiagramSpec, stageDiagramAuthoringSpec } from '@/features/graph-editor/canvasDiagramPatch'
import { buildSubmitArgsFixture } from '@/__tests__/helpers/chatSubmitArgsFixture'
import type { ChatMessage } from '@/features/chat/FloatingPanelChatSections'
import { onRequest as chatProxyOnRequest } from '../../../../cloudflare/pages/runtime-chat-proxy.mjs'
import storageWorker from '../../../../cloudflare/workers/agentic-graph-storage/index.ts'
import { createFakeAgenticGraphStorageWorkerEnv, FakeAgenticGraphStorageD1Database } from '@/__tests__/helpers/fake-agentic-graph-storage-d1'
import { AGENTIC_OS_STORAGE_API_VERSION, buildAgenticGraphStorageChatRelayPath } from '@/lib/storage/agentic-graph-storage-sync-contract'

const emptyGraph = { type: 'Graph', nodes: [], edges: [] }

export async function testPlainNaturalLanguageDiagramRoutingAndMultiTurnRefinement() {
  const previous = useGraphStore.getState()
  try {
    useGraphStore.setState({
      graphData: emptyGraph,
      history: [],
      historyIndex: -1,
      sourceFiles: [],
      workspaceViewMode: 'canvas',
      markdownDocumentName: null,
      markdownDocumentText: '',
      canvasAuthoringTurn: null,
      workspaceGraphMutationBlockUntilMs: 0,
      markdownWorkspaceIndexingInFlight: false,
      workspaceGraphMutationLayoutLockActive: false,
      documentStructureBaselineLock: false,
    })

    // 1. Intent classification separates NL diagrams from Storyboard widget cards & explicit local syntax.
    assert.equal(isCanvasDrawingRequest('Diagram an OAuth2 login flow'), true)
    assert.equal(isCanvasDrawingRequest('Draw an OAuth2 login flow'), true)
    assert.equal(isCanvasDrawingRequest('Create a flowchart for order checkout and fraud review'), true)
    assert.equal(isCanvasDrawingRequest('Generate a sequence diagram for OAuth2 PKCE'), true)
    assert.equal(isCanvasDrawingRequest('Create a bounded comparison card for the selected evidence.'), false)
    assert.equal(isExplicitLocalCanvasSyntax('Diagram Draft → Review → Publish'), true)
    assert.equal(isExplicitLocalCanvasSyntax('Diagram an OAuth2 login flow'), false)
    assert.equal(isStructuredDiagramAuthoringPrompt('Draw a platypus'), false)
    assert.equal(isStructuredDiagramAuthoringPrompt('Sketch a robot pair-programming with a human'), false)
    assert.equal(isStructuredDiagramAuthoringPrompt('Draw an OAuth2 login flow'), true)
    assert.equal(isStructuredDiagramAuthoringPrompt('Diagram an OAuth2 login flow'), true)

    // Bare figure sketches ('Draw a platypus') fail locally with a 'Try …' hint instead of calling remote LLM spec synthesis.
    let sketchMessages: ChatMessage[] = []
    let sketchInput = 'Draw a platypus'
    await submitCanvasProjection(
      {
        input: sketchInput,
        historyKey: 'nl-bare-sketch-test',
        abortRef: { current: new AbortController() },
        setMessages: next => { sketchMessages = typeof next === 'function' ? next(sketchMessages) : next },
        setInput: next => { sketchInput = typeof next === 'function' ? next(sketchInput) : next },
      },
      useGraphStore.getState(),
      new AbortController(),
      async () => { throw new Error('generatePaths should not run for bare NL sketch') },
      async () => { throw new Error('generateSpec should not run for bare NL sketch') },
    )
    assert.equal(sketchMessages.at(-1)?.canvasOutcome, 'failed')
    assert.ok(String(sketchMessages.at(-1)?.content || '').includes('Try'))

    // 2. Plain NL "Diagram an OAuth2 login flow" invokes LLM spec synthesis (not a 1-node whole-sentence box)
    // and persists untitled diagrams into workspaceFs.
    let llmCalls = 0
    let messages: ChatMessage[] = []
    let input = 'Diagram an OAuth2 login flow'
    await submitCanvasProjection(
      {
        input,
        historyKey: 'nl-diagram-test',
        abortRef: { current: new AbortController() },
        setMessages: next => { messages = typeof next === 'function' ? next(messages) : next },
        setInput: next => { input = typeof next === 'function' ? next(input) : next },
      },
      useGraphStore.getState(),
      new AbortController(),
      undefined,
      async (prompt, turnState) => {
        llmCalls += 1
        assert.equal(prompt, 'Diagram an OAuth2 login flow')
        assert.equal(turnState.graphData?.nodes.length ?? 0, 0)
        return {
          mode: 'replace',
          format: 'flow',
          title: 'OAuth2 Login Flow',
          nodes: [
            { id: 'n-client', label: 'Client App', type: 'Actor', groupId: 'sg-auth' },
            { id: 'n-auth', label: 'Auth Server', type: 'Service', groupId: 'sg-auth' },
            { id: 'n-token', label: 'Token Exchange', type: 'Process', groupId: 'sg-auth' },
          ],
          edges: [
            { id: 'e-1', source: 'n-client', target: 'n-auth', label: 'authorize' },
            { id: 'e-2', source: 'n-auth', target: 'n-token', label: 'code' },
          ],
        }
      },
    )
    assert.equal(llmCalls, 1)
    assert.equal(useGraphStore.getState().graphData?.nodes.length, 3)
    assert.equal(useGraphStore.getState().graphData?.edges.length, 2)
    await new Promise(resolve => setTimeout(resolve, 25))
    const fs = await getWorkspaceFs()
    const untitledSaved = String((await fs.readFileText(UNTITLED_CANVAS_WORKSPACE_PATH)) || '')
    assert.ok(untitledSaved.includes('n-auth'), 'expected untitled diagram to persist to workspaceFs')

    // 3. Multi-turn conversational refinement preserves existing node IDs and coordinates without wiping.
    const refinePrompt = 'Add a node MFA Check and connect Auth Server to MFA Check'
    assert.equal(isCanvasDiagramRefinementRequest(refinePrompt, true), true)
    const beforeAuthNode = useGraphStore.getState().graphData!.nodes.find(n => n.id === 'n-auth')!
    input = refinePrompt
    await submitCanvasProjection(
      {
        input,
        historyKey: 'nl-diagram-test',
        abortRef: { current: new AbortController() },
        setMessages: next => { messages = typeof next === 'function' ? next(messages) : next },
        setInput: next => { input = typeof next === 'function' ? next(input) : next },
      },
      useGraphStore.getState(),
      new AbortController(),
      undefined,
      async (_prompt, turnState) => {
        llmCalls += 1
        assert.equal(turnState.graphData?.nodes.length, 3)
        return {
          mode: 'patch',
          format: 'flow',
          nodes: [{ id: 'n-mfa', label: 'MFA Check', type: 'Decision', shape: 'diamond' }],
          edges: [{ source: 'n-auth', target: 'n-mfa', label: 'challenge' }],
        }
      },
    )
    const afterGraph = useGraphStore.getState().graphData!
    assert.equal(afterGraph.nodes.length, 4)
    assert.equal(afterGraph.edges.length, 3)
    const preservedAuth = afterGraph.nodes.find(n => n.id === 'n-auth')!
    assert.equal(preservedAuth.x, beforeAuthNode.x)
    assert.equal(preservedAuth.y, beforeAuthNode.y)

    // 4. Mermaid-owned active documents refine cleanly without throwing 'Choose the Markdown source'.
    useGraphStore.setState({
      markdownDocumentName: '/diagrams/seq.md',
      markdownDocumentText: '---\ntitle: Seq\n---\n\n```mermaid\nsequenceDiagram\n  Alice->>Bob: Hello\n```\n',
      graphData: {
        type: 'Graph',
        nodes: [{ id: 'mermaid-alice', label: 'Alice', type: 'Participant', x: 10, y: 20, properties: {} }],
        edges: [],
      },
    })
    const patchedFromMermaid = stageDiagramAuthoringSpec(useGraphStore.getState(), {
      mode: 'patch',
      format: 'flow',
      nodes: [{ id: 'n-audit', label: 'Audit Log', type: 'Database' }],
      edges: [{ source: 'mermaid-alice', target: 'n-audit', label: 'logs' }],
    })
    assert.equal(patchedFromMermaid.graph.nodes.length, 2)
    assert.equal(useGraphStore.getState().markdownDocumentName, '/diagrams/seq.md')

    // 5. Provider-agnostic fenced JSON + <think> stripping, offline fallback & /canvas.project strict paths schema.
    const nonOpenAiSpec = parseProviderDiagramSpec('<think>planning</think>\n```json\n{"mode":"replace","format":"flow","paths":[["Start","Verify","Finish"]]}\n```')
    assert.deepEqual(nonOpenAiSpec.paths, [['Start', 'Verify', 'Finish']])
    const offlineSpec = await generateCanvasDiagramSpec(
      buildSubmitArgsFixture({ chatProvider: 'openai', chatAuthMode: 'byok', chatApiKey: '', chatModel: '' }),
      useGraphStore.getState(),
      new AbortController(),
      'Create a sequence diagram for API login',
    )
    assert.equal(offlineSpec.offlineFallback, true)
    assert.equal(offlineSpec.format, 'mermaid')

    const prevFetch = globalThis.fetch
    let capturedResponsesBody: Record<string, unknown> | null = null
    try {
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedResponsesBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
        return new Response(JSON.stringify({ output_text: JSON.stringify({ paths: [['Alpha', 'Beta', 'Gamma']] }) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch
      const paths = await generateCanvasDiagramPaths(
        buildSubmitArgsFixture({
          chatProvider: 'openai',
          chatAuthMode: 'serverManaged',
          chatEndpointUrl: 'https://api.openai.com/v1/responses',
          chatModel: 'gpt-5-nano',
        }),
        new AbortController(),
        'Sketch a release approval pipeline',
      )
      assert.deepEqual(paths, [['Alpha', 'Beta', 'Gamma']])
      const textFormat = (capturedResponsesBody?.text as { format?: { type?: string; strict?: boolean; schema?: { required?: string[] } } } | undefined)?.format
      assert.equal(textFormat?.type, 'json_schema')
      assert.equal(textFormat?.strict, true)
      assert.deepEqual(textFormat?.schema?.required, ['paths'])
      assert.equal((capturedResponsesBody?.reasoning as { effort?: string } | undefined)?.effort, 'minimal')
    } finally {
      globalThis.fetch = prevFetch
    }
  } finally {
    useGraphStore.setState(previous, true)
  }
}

export async function testChatToolCallsLoopAndAiGatewayStreamRateLimitContracts() {
  const previous = useGraphStore.getState()
  try {
    useGraphStore.setState({
      graphData: emptyGraph,
      history: [],
      historyIndex: -1,
      sourceFiles: [],
      markdownDocumentName: '/diagrams/active.md',
      markdownDocumentText: '',
      canvasAuthoringTurn: null,
      workspaceGraphMutationBlockUntilMs: 0,
      markdownWorkspaceIndexingInFlight: false,
      workspaceGraphMutationLayoutLockActive: false,
    })

    // 1. Stream chunk accumulation & execution of author_diagram tool_calls.
    const chunk1 = extractAssistantStreamDelta({
      choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_diag_1', function: { name: 'author_diagram', arguments: '{"mode":"replace","format":"flow",' } }] } }],
    })
    const chunk2 = extractAssistantStreamDelta({
      choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"nodes":[{"id":"a","label":"API"},{"id":"b","label":"DB"}],"edges":[{"source":"a","target":"b","label":"queries"}]}' } }] }, finish_reason: 'tool_calls' }],
    })
    let calls = accumulateAssistantToolCalls([], chunk1.toolCallDeltas ?? [])
    calls = accumulateAssistantToolCalls(calls, chunk2.toolCallDeltas ?? [])
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.name, 'author_diagram')
    const execResult = await executeAssistantDiagramToolCalls(calls, new AbortController())
    assert.equal(execResult.executedCount, 1)
    assert.equal(execResult.appliedDiagram, true)
    assert.equal(useGraphStore.getState().graphData?.nodes.length, 2)
    assert.equal(useGraphStore.getState().markdownDocumentName, '/diagrams/active.md')

    // 2. AI Gateway config enabled on chatAgenticGraph + chatStream=false respected on OpenAI.
    const gatewayCfg = buildChatSubmitAiGatewayConfig({
      chatProvider: 'byteplus-modelark',
      chatAuthMode: 'serverManaged',
      chatStorageTarget: 'chatAgenticGraph',
      chatContextScope: 'workspace',
      workspaceContextCacheKey: 'ctx:1',
      clientRequestId: 'req-1',
      requestSurface: 'chat-completions',
    })
    assert.equal(gatewayCfg?.route, 'dynamic/draft')
    let sentBody: Record<string, unknown> | null = null
    const sender = createChatSubmitRequestSender({
      submitArgs: buildSubmitArgsFixture({ chatProvider: 'openai', chatStream: false, chatStorageTarget: 'chatAgenticGraph' }),
      requestUrl: '/__chat_proxy/v1/chat/completions',
      controller: new AbortController(),
      fetchFn: async (_url, init) => {
        sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
        return new Response('{}', { status: 200 })
      },
    })
    await sender('gpt-4.1-mini', [{ role: 'user', content: 'hi' }], 'max_completion_tokens')
    assert.equal(sentBody?.stream, false)

    // 3. HTTP 429 Retry-After backoff & friendly quota/429 error UX.
    assert.equal(parseRetryAfterDelayMs('0.05'), 50)
    let attempts = 0
    const transportResult = await executeChatSubmitTransportAttempt({
      effectiveModel: 'gpt-4.1-mini',
      tokenLimitKey: 'max_completion_tokens',
      controller: new AbortController(),
      sendChat: async () => {
        attempts += 1
        if (attempts === 1) {
          return new Response(JSON.stringify({ error: 'rate limit' }), { status: 429, headers: { 'retry-after': '0.03' } })
        }
        return new Response(JSON.stringify({ choices: [] }), { status: 200 })
      },
      parseErrorBody: async res => await res.text(),
      providerModelOptions: ['gpt-4.1-mini'],
      loadFallbackModelIds: async () => [],
    })
    assert.equal(attempts, 2)
    assert.equal(transportResult.response.status, 200)
    const rateMsg = resolveSubmitRuntimeFriendlyMessage({
      raw: 'HTTP 429 Too Many Requests',
      endpointUrl: '/__chat_proxy/v1/chat/completions',
      chatProvider: 'openai',
      chatAuthMode: 'serverManaged',
    })
    assert.match(rateMsg, /rate limit or quota/i)
  } finally {
    useGraphStore.setState(previous, true)
  }
}

export async function testPagesChatProxyAllProvidersAndStorageRelayQuotaSse() {
  const originalFetch = globalThis.fetch
  try {
    const seenUrls: Array<{ url: string; headers: Headers }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrls.push({ url: String(input), headers: new Headers(init?.headers) })
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    // 1. Pages runtime-chat-proxy allows Gemini, Qwen, SEA-LION, Google Cloud AND deduplicates full endpoint paths.
    for (const [provider, keyHeader, expectedUrlPrefix] of [
      ['sealion', 'sk-sealion', 'https://api.sea-lion.ai/v1/chat/completions'],
      ['qwen', 'sk-qwen', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions'],
      ['gemini', 'sk-gemini', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'],
      ['google-cloud', 'ya29.vertex', 'https://us-central1-aiplatform.googleapis.com/v1/chat/completions'],
    ] as const) {
      seenUrls.length = 0
      const res = await chatProxyOnRequest({
        request: new Request('https://airvio.co/__chat_proxy/v1/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-kg-chat-provider': provider, 'x-kg-chat-api-key': keyHeader },
          body: JSON.stringify({ model: 'm' }),
        }),
        env: {},
      })
      assert.equal(res.status, 200, `expected ${provider} to pass Pages host allowlist`)
      assert.equal(seenUrls[0]?.url, expectedUrlPrefix)
    }

    // Verify full upstream endpoint URL is NEVER path-doubled (/v1/responses stays /v1/responses).
    seenUrls.length = 0
    const dedupRes = await chatProxyOnRequest({
      request: new Request('https://airvio.co/__chat_proxy/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-kg-chat-provider': 'openai',
          'x-kg-chat-upstream': 'https://api.openai.com/v1/responses',
        },
        body: JSON.stringify({ model: 'gpt-5-nano', input: [] }),
      }),
      env: { AGENTIC_OS_CHAT_PROXY_OPENAI_API_KEY: 'op-key' },
    })
    assert.equal(dedupRes.status, 200)
    assert.equal(seenUrls[0]?.url, 'https://api.openai.com/v1/responses')

    // 2. Storage Worker Chat Relay enforces D1 monthly_request_limit and supports SSE stream:true passthrough.
    const env = createFakeAgenticGraphStorageWorkerEnv() as ReturnType<typeof createFakeAgenticGraphStorageWorkerEnv> & {
      AGENTIC_OS_STORAGE_CHAT_PROXY_BASE_URL?: string
    }
    env.AGENTIC_OS_STORAGE_CHAT_PROXY_BASE_URL = 'https://airvio.co'
    const db = env.DB as FakeAgenticGraphStorageD1Database
    const nowIso = new Date().toISOString()
    const token = 'relay-session-token-1234567890123456'
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    const sessionHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('')
    db.workspaces.set('ws:q', { id: 'ws:q', slug: 'ws:q', title: 'ws:q', visibility: 'private', created_at: nowIso, updated_at: nowIso })
    db.users.set('u:1', { id: 'u:1', email: 'a@b.c', display_name: 'A', status: 'active', created_at: nowIso, updated_at: nowIso })
    db.authSessions.set('s:1', { id: 's:1', user_id: 'u:1', session_hash: sessionHash, expires_at: '2030-01-01T00:00:00.000Z', revoked_at: null, created_at: nowIso, updated_at: nowIso })
    db.workspaceMemberships.set('m:1', { id: 'm:1', workspace_id: 'ws:q', user_id: 'u:1', role: 'editor', status: 'active', invited_by_user_id: null, created_at: nowIso, updated_at: nowIso })
    db.workspaceProviderPolicies.set('p:openai', {
      id: 'p:openai', workspace_id: 'ws:q', provider_id: 'openai', allow_server_managed: 1, allow_byok: 1,
      monthly_request_limit: 1, monthly_token_limit: null, monthly_spend_limit_cents: null, default_model: 'gpt-5-nano',
      created_at: nowIso, updated_at: nowIso,
    })

    globalThis.fetch = (async () => new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    })) as typeof fetch

    const workerFetch = (storageWorker as unknown as { fetch: (req: Request, e: never) => Promise<Response> }).fetch
      || (storageWorker as unknown as { default: { fetch: (req: Request, e: never) => Promise<Response> } }).default.fetch

    // First request streams SSE successfully (allowed count becomes 1).
    const sseRelayRes = await workerFetch(new Request(`https://example.com${buildAgenticGraphStorageChatRelayPath()}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        apiVersion: AGENTIC_OS_STORAGE_API_VERSION, workspaceId: 'ws:q', providerId: 'openai',
        authMode: 'serverManaged', model: 'gpt-5-nano', messages: [{ role: 'user', content: 'hi' }], stream: true,
      }),
    }), env as never)
    assert.equal(sseRelayRes.status, 200)
    assert.ok(String(sseRelayRes.headers.get('content-type') || '').includes('text/event-stream'))

    // Second request exceeds monthly_request_limit=1 and fails closed with HTTP 429 + Retry-After.
    const quotaBlockedRes = await workerFetch(new Request(`https://example.com${buildAgenticGraphStorageChatRelayPath()}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        apiVersion: AGENTIC_OS_STORAGE_API_VERSION, workspaceId: 'ws:q', providerId: 'openai',
        authMode: 'serverManaged', model: 'gpt-5-nano', messages: [{ role: 'user', content: 'second' }], stream: false,
      }),
    }), env as never)
    assert.equal(quotaBlockedRes.status, 429)
    assert.equal(quotaBlockedRes.headers.get('retry-after'), '60')
  } finally {
    globalThis.fetch = originalFetch
  }
}
