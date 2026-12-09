import { known, readRunTrace, record, type RunTrace } from './missionControlProjection'

export const ADK_EVENT_TRACE_MAX_BYTES = 16 * 1024 * 1024
export const ADK_EVENT_TRACE_MAX_EVENTS = 2048
export const adkEventTraceSchemas = new Set(['adk.event-trace/v2', 'agentic-graph/adk-event-trace/v1'])

export type AdkSharedStatePolicy = 'reject' | 'strip'
export type AdkEventImportOptions = {
  fileName?: string
  importedAt?: number
  runId?: string
  sharedStatePolicy?: AdkSharedStatePolicy
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const SHARED_STATE_PREFIX = /^(?:app|user):/i
const str = (value: unknown, max = 240): string => (typeof value === 'string' ? value.trim().slice(0, max) : '')

function boundedValue(value: unknown, maxBytes = 4096): unknown {
  if (value === undefined) return null
  const encoded = JSON.stringify(value)
  if (!encoded) return null
  return new TextEncoder().encode(encoded).byteLength <= maxBytes
    ? JSON.parse(encoded)
    : { truncated: true, preview: encoded.slice(0, 512) }
}

function normalizeStringList(value: unknown): string[] {
  const items = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
  const seen = new Set<string>()
  for (const item of items) {
    const clean = typeof item === 'string' ? str(item, 160) : str(record(item).target || record(item).node || record(item).id, 160)
    if (clean && !seen.has(clean)) seen.add(clean)
  }
  return [...seen].slice(0, 32)
}

function sanitizeStateDelta(sources: unknown[], policy: AdkSharedStatePolicy, stripped: Set<string>): string[] {
  const admitted = new Set<string>()
  for (const source of sources) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue
    for (const key of Object.keys(source as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) throw Error(`Invalid ADK state key: ${key}`)
      const trimmed = key.trim().slice(0, 120)
      if (SHARED_STATE_PREFIX.test(trimmed)) {
        if (policy === 'reject') throw Error(`Unauthenticated ADK shared state write rejected: ${trimmed}`)
        stripped.add(trimmed)
      } else if (trimmed) admitted.add(trimmed)
    }
  }
  return [...admitted].slice(0, 64)
}

function normalizeEpochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value < 1e11 ? Math.round(value * 1000) : Math.round(value)
  const parsed = typeof value === 'string' && value.trim() ? Date.parse(value) : NaN
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function resolveSpanKind(nodeInfo: Record<string, unknown>, requestedInput: unknown, rawEvent: Record<string, unknown>): string {
  if (requestedInput !== null) return 'human-review'
  const rawKind = str(nodeInfo.kind || nodeInfo.type || rawEvent.kind, 64).toLowerCase()
  if (rawKind === 'tool' || rawKind === 'function' || rawKind === 'mcp') return 'tool'
  if (rawKind === 'human-review' || rawKind === 'hitl' || rawKind === 'input') return 'human-review'
  return ['node', 'deterministic', 'fn', 'router'].includes(rawKind) || nodeInfo.deterministic === true ? 'workflow-node' : 'agent'
}

/** Pure-JSON, zero-dep ADK 2.0 Event trace normalizer; rejects/strips unauthenticated app:/user: state writes. */
export function readAdkEventTraceImport(input: string | unknown, options: AdkEventImportOptions = {}): RunTrace {
  const policy: AdkSharedStatePolicy = options.sharedStatePolicy === 'strip' ? 'strip' : 'reject'
  const importedAt = options.importedAt ?? Date.now()
  if (!Number.isFinite(importedAt) || importedAt < 0) throw Error('Import time is unavailable.')
  const rawText = typeof input === 'string' ? input : JSON.stringify(input)
  if (typeof rawText !== 'string' || new TextEncoder().encode(rawText).byteLength > ADK_EVENT_TRACE_MAX_BYTES) {
    throw Error('ADK event trace exceeds 16 MiB.')
  }
  let parsed: unknown
  try { parsed = typeof input === 'string' ? JSON.parse(input) : JSON.parse(rawText) } catch { throw Error('ADK event trace is not valid JSON.') }
  const envelope = Array.isArray(parsed) ? {} : record(parsed)
  if (!Array.isArray(parsed) && envelope.schema !== undefined && !adkEventTraceSchemas.has(String(envelope.schema))) {
    throw Error('ADK event trace schema is unsupported.')
  }
  const events = Array.isArray(parsed) ? parsed : Array.isArray(envelope.events) ? envelope.events : null
  if (!events || events.length < 1 || events.length > ADK_EVENT_TRACE_MAX_EVENTS) throw Error('ADK event trace must contain 1 to 2,048 events.')

  const strippedKeys = new Set<string>()
  sanitizeStateDelta([envelope.stateDelta, envelope.state_delta, record(envelope.actions).stateDelta, record(envelope.actions).state_delta], policy, strippedKeys)
  const firstEvent = record(events[0])
  const inv = str(options.runId || envelope.runId || envelope.invocationId || envelope.invocation_id || firstEvent.invocationId || firstEvent.invocation_id, 120) || 'adk-invocation'
  const runId = inv.startsWith('adk-') ? inv : `adk-${inv}`
  const nodeFirstSpan = new Map<string, string>()
  const pendingRoutes = new Map<string, string[]>()
  const timestamps = events.map(item => normalizeEpochMs(record(item).timestamp ?? record(item).createdAt))
  const baseTs = timestamps.find((ts): ts is number => ts !== null) ?? importedAt
  let partialStream = false
  let waitingForInput = false

  const rawSpans = events.map((entry, index) => {
    const ev = record(entry), actions = record(ev.actions), nodeInfo = record(ev.nodeInfo ?? ev.node_info)
    const stateKeys = sanitizeStateDelta([ev.stateDelta, ev.state_delta, actions.stateDelta, actions.state_delta], policy, strippedKeys)
    const spanId = str(ev.id || ev.eventId || ev.event_id, 120) || `event-${index + 1}`
    const nodeId = str(nodeInfo.id || nodeInfo.name || ev.author || spanId, 120)
    if (!nodeFirstSpan.has(nodeId)) nodeFirstSpan.set(nodeId, spanId)

    const rawIso = ev.isolationScope ?? ev.isolation_scope ?? nodeInfo.isolationScope ?? nodeInfo.isolation_scope
    const isolationScope = typeof rawIso === 'string' ? str(rawIso, 120) : str(record(rawIso).scope || record(rawIso).id, 120)
    const rawReq = ev.requestedInput ?? ev.requested_input ?? ev.RequestedInput ?? actions.requestedInput ?? actions.requested_input ?? actions.RequestedInput
    const requestedInput = rawReq !== undefined && rawReq !== null ? boundedValue(rawReq, 2048) : null
    const rawOut = ev.output !== undefined ? ev.output : ev.Output !== undefined ? ev.Output : undefined
    const output = rawOut !== undefined ? boundedValue(rawOut, 4096) : null
    const routes = normalizeStringList(ev.route ?? ev.routes ?? ev.Routes ?? actions.route ?? actions.routes ?? actions.Routes)
    if (routes.length) pendingRoutes.set(spanId, routes)
    if (ev.partial === true) partialStream = true

    const explicit = str(ev.status || nodeInfo.status, 64).toLowerCase()
    const status = ev.errorCode || ev.errorMessage || explicit === 'failed' || explicit === 'error'
      ? 'failed'
      : requestedInput !== null && explicit !== 'completed' && explicit !== 'resolved'
        ? (waitingForInput = true, 'waiting_for_input')
        : explicit || 'completed'
    const usage = record(ev.usageMetadata ?? ev.usage_metadata)
    const prompt = known(usage.promptTokenCount ?? usage.inputTokens ?? usage.prompt_tokens)
    const completion = known(usage.candidatesTokenCount ?? usage.outputTokens ?? usage.completion_tokens)
    const totalTokens = prompt !== null && completion !== null ? prompt + completion : known(usage.totalTokenCount ?? usage.total_tokens)
    const durationMs = known(ev.durationMs ?? ev.duration_ms ?? nodeInfo.durationMs ?? nodeInfo.duration_ms)

    return {
      spanId,
      parentSpanId: str(ev.parentId || ev.parent_id || nodeInfo.parentId || nodeInfo.parent_id, 120) || null,
      kind: resolveSpanKind(nodeInfo, requestedInput, ev),
      operation: str(nodeInfo.operation || nodeInfo.name || nodeId, 160) || 'adk.event',
      taskId: nodeId,
      attempt: known(nodeInfo.attempt ?? ev.attempt),
      status,
      component: { id: str(ev.author || nodeId, 120) || 'adk-node', revision: str(ev.modelVersion || ev.model || 'adk-2.0', 120), digest: '' },
      model: str(ev.model || ev.modelVersion, 120) || null,
      ...(totalTokens !== null ? { resources: { cpuMs: null, peakMemoryBytes: null, tokens: totalTokens, costUsd: null } } : {}),
      links: [] as { spanId: string; kind: string }[],
      timing: { startOffsetMs: timestamps[index] !== null ? Math.max(0, timestamps[index]! - baseTs) : index, inclusiveMs: durationMs, exclusiveObservedMs: durationMs, ...(isolationScope ? { scope: isolationScope } : {}), basis: 'adk-event-trace' },
      evaluation: {
        status: status === 'failed' ? 'failed' : 'observed',
        reasonCode: requestedInput !== null ? 'requested_input' : routes.length ? 'route_selected' : '',
        evidence: {
          ...(output !== null ? { output } : {}),
          ...(routes.length ? { routes } : {}),
          ...(isolationScope ? { isolationScope } : {}),
          ...(requestedInput !== null ? { requestedInput } : {}),
          ...(Object.keys(nodeInfo).length ? { nodeInfo: boundedValue(nodeInfo, 1024) } : {}),
          ...(stateKeys.length ? { stateKeys } : {}),
        },
      },
    }
  })

  const spanIds = new Set(rawSpans.map(s => s.spanId))
  for (const span of rawSpans) {
    for (const target of pendingRoutes.get(span.spanId) ?? []) {
      const targetSpanId = spanIds.has(target) ? target : nodeFirstSpan.get(target)
      if (targetSpanId && targetSpanId !== span.spanId) span.links.push({ spanId: targetSpanId, kind: 'routes-to' })
    }
  }
  const traceStatus = rawSpans.some(s => s.status === 'failed') ? 'failed' : waitingForInput ? 'waiting_for_input' : 'completed'
  const wireBase = {
    schema: 'agent-toolkit-run/v1', authority: false, runId, status: traceStatus, observedAt: importedAt, expiresAt: importedAt + 60_000,
    profile: { workflow: true, adkEventImport: { authority: false, sharedStatePolicy: policy, strippedSharedStateKeys: [...strippedKeys], eventCount: rawSpans.length } },
    coverage: { partial: partialStream, expectedSpans: rawSpans.length },
    page: { total: rawSpans.length, offset: 0, nextCursor: null },
  }
  const trace = readRunTrace({ ...wireBase, spans: rawSpans.slice(0, 32) }, runId)
  for (let offset = 32; offset < rawSpans.length; offset += 32) trace.spans.push(...readRunTrace({ ...wireBase, spans: rawSpans.slice(offset, offset + 32) }, runId).spans)
  if (new Set(trace.spans.map(s => s.spanId)).size !== trace.spans.length) throw Error('Duplicate ADK event identity.')
  trace.localImport = { fileName: (options.fileName ?? 'adk-events.json').slice(0, 240), importedAt }
  trace.nextCursor = null
  return trace
}
