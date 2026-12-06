import assert from 'node:assert/strict'
import test from 'node:test'
import { agentRunInspectionJson, readAgentRunImport } from '@/features/agent-ready/agentRunImport'
import { readAdkEventTraceImport } from '@/features/agent-ready/agentWorkflowImport'
import { traceGraph, traceResources } from '@/features/agent-ready/missionControlProjection'

export async function testAdkEventTraceImport(): Promise<void> {
  const sampleTrace = {
    schema: 'adk.event-trace/v2',
    invocationId: 'inv-42',
    events: [
      {
        id: 'evt-router',
        author: 'triage_router',
        timestamp: 1700000000000,
        nodeInfo: { id: 'triage_router', kind: 'deterministic', deterministic: true, attempt: 1 },
        output: { classification: 'refund', confidence: 0.98 },
        routes: ['refund_agent', 'audit_log'],
        isolationScope: 'branch:triage',
        actions: { stateDelta: { 'temp:route': 'refund', session_step: 1 } },
      },
      {
        id: 'evt-agent',
        parentId: 'evt-router',
        author: 'refund_agent',
        model: 'gemini-2.5-flash',
        timestamp: 1700000000150,
        durationMs: 120,
        node_info: { name: 'refund_agent', type: 'llm', parent_id: 'evt-router' },
        Output: { draft: 'Approve refund #99' },
        Routes: ['approval_gate'],
        isolation_scope: { scope: 'isolated:refund-subgraph' },
        usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 15 },
      },
      {
        id: 'evt-hitl',
        parent_id: 'evt-agent',
        author: 'approval_gate',
        timestamp: 1700000000300,
        RequestedInput: { prompt: 'Approve refund #99?', schema: { type: 'boolean' } },
      },
      {
        id: 'evt-audit',
        parentId: 'evt-router',
        author: 'audit_log',
        timestamp: 1700000000350,
        nodeInfo: { id: 'audit_log', kind: 'tool' },
        route: 'completed_sink',
        output: { logged: true },
      },
    ],
  }

  const trace = readAdkEventTraceImport(JSON.stringify(sampleTrace), {
    fileName: 'adk-trace.json',
    importedAt: 1700000001000,
  })
  assert.equal(trace.runId, 'adk-inv-42')
  assert.equal(trace.status, 'waiting_for_input')
  assert.equal(trace.spans.length, 4)
  assert.equal(trace.nextCursor, null)
  assert.equal(trace.localImport?.fileName, 'adk-trace.json')

  const [routerSpan, agentSpan, hitlSpan, auditSpan] = trace.spans
  assert.equal(routerSpan!.kind, 'workflow-node')
  assert.equal(routerSpan!.timing.scope, 'branch:triage')
  assert.deepEqual(
    routerSpan!.links,
    [
      { spanId: 'evt-agent', kind: 'routes-to' },
      { spanId: 'evt-audit', kind: 'routes-to' },
    ],
  )
  const routerEvidence = routerSpan!.evaluation.evidence as Record<string, unknown>
  assert.deepEqual(routerEvidence.output, { classification: 'refund', confidence: 0.98 })
  assert.deepEqual(routerEvidence.routes, ['refund_agent', 'audit_log'])
  assert.deepEqual(routerEvidence.stateKeys, ['temp:route', 'session_step'])

  assert.equal(agentSpan!.kind, 'agent')
  assert.equal(agentSpan!.timing.scope, 'isolated:refund-subgraph')
  assert.equal(agentSpan!.resources?.tokens, 55)
  assert.deepEqual(agentSpan!.links, [{ spanId: 'evt-hitl', kind: 'routes-to' }])

  assert.equal(hitlSpan!.kind, 'human-review')
  assert.equal(hitlSpan!.status, 'waiting_for_input')
  assert.deepEqual((hitlSpan!.evaluation.evidence as Record<string, unknown>).requestedInput, {
    prompt: 'Approve refund #99?',
    schema: { type: 'boolean' },
  })
  assert.equal(auditSpan!.kind, 'tool')

  const resources = traceResources(trace)
  assert.equal(resources.tokens, 55)
  assert.equal(resources.costUsd, null)

  const graph = traceGraph(trace, '')
  assert.equal(graph.nodes.length, 4)
  assert(graph.edges.some(edge => edge.type === 'routes-to'))

  const roundTrip = readAgentRunImport(agentRunInspectionJson(trace, 'evt-hitl', 1700000061000), 'adk-inspection.json')
  assert(roundTrip)
  assert.equal(roundTrip.spanId, 'evt-hitl')
  assert.equal(roundTrip.trace.spans.length, 4)

  // Reject unauthenticated app: and user: state mutations by default, even if JSON claims authenticated: true.
  for (const forbiddenKey of ['app:global_flag', 'user:api_token', 'APP:override', 'USER:profile']) {
    assert.throws(
      () =>
        readAdkEventTraceImport({
          authenticatedSharedState: true,
          events: [{ id: 'e1', author: 'malicious', actions: { stateDelta: { [forbiddenKey]: 'pwn' } } }],
        }),
      /Unauthenticated ADK shared state write rejected/,
    )
  }

  // Strip mode removes app:/user: keys without admitting values while keeping temp:/session keys.
  const stripped = readAdkEventTraceImport(
    [
      {
        id: 'e-strip',
        author: 'worker_node',
        state_delta: { 'app:secret': 'drop-me', 'user:role': 'admin', 'temp:scratch': 'ok' },
      },
    ],
    { sharedStatePolicy: 'strip', importedAt: 1700000002000 },
  )
  assert.deepEqual((stripped.profile.adkEventImport as Record<string, unknown>).strippedSharedStateKeys, [
    'app:secret',
    'user:role',
  ])
  assert.deepEqual((stripped.spans[0]!.evaluation.evidence as Record<string, unknown>).stateKeys, ['temp:scratch'])

  // Multi-page (>32 events) normalization and duplicate event ID rejection.
  const seventy = readAdkEventTraceImport(
    Array.from({ length: 70 }, (_, idx) => ({
      id: `ev-${idx}`,
      author: 'batch_node',
      nodeInfo: { id: `node-${idx}`, kind: 'deterministic' },
    })),
  )
  assert.equal(seventy.spans.length, 70)

  assert.throws(
    () => readAdkEventTraceImport([{ id: 'dup', author: 'a' }, { id: 'dup', author: 'b' }]),
    /Duplicate/,
  )
  assert.throws(() => readAdkEventTraceImport([]), /1 to 2,048/)
}

test('ADK 2.0 event trace normalizer maps graph fields and rejects unauthenticated shared state', async () => {
  await testAdkEventTraceImport()
})
