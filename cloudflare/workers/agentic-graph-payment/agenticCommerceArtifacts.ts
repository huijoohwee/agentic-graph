import {
  AGENTIC_COMMERCE_API_VERSION,
  type AgenticCommerceEnvLike,
} from '../../../grph-shared/src/payments/agenticCommerceSsot'
import { AGENTIC_COMMERCE_SOLANA_PAY_KEY } from '../../../grph-shared/src/payments/agenticCommerceSolanaPaySsot'
import type { D1DatabaseLike } from '../shared/d1'
import { errorJson, json, readRequestJson, type HeadersRecord } from './agenticCommerceHttp'
import { ingestOpenboxProof } from './agenticCommerceIntegrations'
import {
  asRecord,
  parseJson,
  readProofRows,
  readRecordString,
  readSession,
  readTraceRows,
  stableJson,
  writeTraceEvent,
} from './agenticCommercePersistence'
import { settleAgenticCommerceSession } from './agenticCommerceSettlement'

const readArtifactSessionId = (request: Request): string | null => {
  const value = new URL(request.url).searchParams.get('session_id')
  const sessionId = String(value || '').trim()
  return sessionId || null
}

const readProofSessionId = (value: unknown): string => {
  const record = asRecord(value)
  if (!record) return ''
  const direct = readRecordString(record, 'session_id')
  if (direct) return direct
  const commerce = Array.isArray(record.commerce) ? record.commerce : []
  for (const entry of commerce) {
    const entryRecord = asRecord(entry)
    const sessionId = entryRecord ? readRecordString(entryRecord, 'session_id') : ''
    if (sessionId) return sessionId
  }
  return ''
}

export const handleProofArtifact = async (
  request: Request,
  db: D1DatabaseLike,
  corsHeaders: HeadersRecord,
): Promise<Response> => {
  const rows = await readProofRows(db, readArtifactSessionId(request))
  return json(200, {
    schema: 'agentic-graph-commerce-proof/v1',
    apiVersion: AGENTIC_COMMERCE_API_VERSION,
    commerce: rows.map(row => parseJson(row.proof_json, {
      proof_id: row.id,
      session_id: row.session_id,
    })),
  }, corsHeaders)
}

export const handleTraceArtifact = async (
  request: Request,
  db: D1DatabaseLike,
  corsHeaders: HeadersRecord,
): Promise<Response> => {
  const rows = await readTraceRows(db, readArtifactSessionId(request))
  const body = rows
    .map(row => stableJson({
      event: row.event_type,
      session_id: row.session_id,
      created_at: row.created_at,
      payload: parseJson(row.payload_json, {}),
    }))
    .join('\n')
  return new Response(body ? `${body}\n` : '', {
    status: 200,
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      ...corsHeaders,
    },
  })
}

export const handleOpenboxIngest = async (
  request: Request,
  env: AgenticCommerceEnvLike,
  db: D1DatabaseLike,
  corsHeaders: HeadersRecord,
): Promise<Response> => {
  const payload = await readRequestJson(request)
  if (!payload) return errorJson(400, 'OpenBOX ingest body must be JSON.', corsHeaders)
  const result = await ingestOpenboxProof(env, payload)
  if (!result) return errorJson(503, 'OPENBOX_INGEST_URL is required for OpenBOX ingest.', corsHeaders)
  const sessionId = readProofSessionId(payload)
  if (sessionId && await readSession(db, sessionId)) {
    await writeTraceEvent(db, {
      sessionId,
      eventType: 'agentic-graph.commerce.openbox_ingest',
      payload: {
        tool: 'agentic-graph.commerce.openbox_ingest',
        session_id: sessionId,
        ok: result.ok,
        status: result.status,
        error: result.ok ? null : result.error,
      },
      createdAt: new Date().toISOString(),
    })
  }
  if (!result.ok) return errorJson(result.status, result.error, corsHeaders)
  return json(200, {
    ok: true,
    apiVersion: AGENTIC_COMMERCE_API_VERSION,
    status: result.status,
  }, corsHeaders)
}

export const handleCommerceWebhook = async (
  request: Request,
  env: AgenticCommerceEnvLike,
  db: D1DatabaseLike,
  corsHeaders: HeadersRecord,
): Promise<Response> => {
  const payload = asRecord(await readRequestJson(request))
  const sessionId = payload ? readRecordString(payload, 'session_id') : ''
  if (!sessionId) return errorJson(400, 'session_id is required.', corsHeaders)
  const session = await readSession(db, sessionId)
  if (!session) return errorJson(404, 'ACP checkout session not found.', corsHeaders)
  if (session.payment_rail === AGENTIC_COMMERCE_SOLANA_PAY_KEY) {
    return errorJson(409, 'Solana Pay sessions settle only through verified Solana Pay signature routes.', corsHeaders)
  }
  const settled = await settleAgenticCommerceSession(db, env, sessionId, {
    txHash: payload ? readRecordString(payload, 'tx_hash') || null : null,
    attestationUid: payload ? readRecordString(payload, 'attestation_uid') || null : null,
  })
  if (!settled) return errorJson(404, 'ACP checkout session not found.', corsHeaders)
  return json(200, {
    ok: true,
    apiVersion: AGENTIC_COMMERCE_API_VERSION,
    received: true,
    session: settled.session,
    proof: settled.proof,
  }, corsHeaders)
}
