import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  AGENTIC_COMMERCE_ROUTE_PATHS,
  AGENTIC_COMMERCE_X402_FALLBACK_PAY_TO_ADDRESS,
  AGENTIC_COMMERCE_X402_PLACEHOLDER_PAY_TO_ADDRESS,
  buildAgenticCommerceDepositAddress,
} from 'grph-shared/payments/agenticCommerceSsot'
import { AGENTIC_COMMERCE_SOLANA_PAY_KEY } from 'grph-shared/payments/agenticCommerceSolanaPaySsot'
import { confirmAgenticCommerceSolanaPayTransfer } from '../../../cloudflare/workers/agentic-graph-payment/agenticCommerceSolanaPay'
import {
  TEST_WEB3_DEPOSIT_ADDRESS,
  createCheckoutSession,
  createCommerceEnv,
  encodeErc20TransferInput,
  readPaymentRequiredHeader,
  worker,
} from './agenticCommerceWorker.helpers'

export async function testAgenticCommerceAcpConfigExposesNeutralRoutes() {
  const env = createCommerceEnv()
  const response = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.acpConfig}`),
    env as never,
  )
  if (!response.ok) throw new Error(`expected acp config response ok, received ${response.status}`)
  const body = await response.json() as {
    api_version?: string
    seller?: { id?: string }
    endpoints?: { create_session?: string; complete_session?: string }
    payment_methods?: string[]
    capabilities?: { web3?: boolean; risk_signals?: boolean }
    extensions?: string[]
  }
  if (body.api_version !== '2026-01-30' || body.seller?.id !== 'seller-neutral') {
    throw new Error(`expected configured ACP seller and version, got ${JSON.stringify(body)}`)
  }
  if (body.endpoints?.create_session !== 'https://commerce.example/checkout/sessions') {
    throw new Error(`expected neutral checkout endpoint, got ${JSON.stringify(body.endpoints)}`)
  }
  if (!body.payment_methods?.includes('stripe_delegate_token') || !body.payment_methods.includes('erc20')) {
    throw new Error(`expected fiat and web3 payment methods, got ${JSON.stringify(body.payment_methods)}`)
  }
  if (body.capabilities?.web3 !== true || body.capabilities?.risk_signals !== true || !body.extensions?.includes('x-web3')) {
    throw new Error(`expected ACP commerce capabilities, got ${JSON.stringify(body)}`)
  }
}

export async function testAgenticCommerceX402RouteReturnsPaymentRequired() {
  const env = createCommerceEnv()
  for (const payTo of [
    undefined,
    AGENTIC_COMMERCE_X402_PLACEHOLDER_PAY_TO_ADDRESS,
    AGENTIC_COMMERCE_X402_FALLBACK_PAY_TO_ADDRESS,
  ]) {
    env.X402_PAY_TO_ADDRESS = payTo
    const unavailable = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.x402PaymentRequired}`),
      env as never,
    )
    if (unavailable.status !== 503 || unavailable.headers.has('payment-required')) {
      throw new Error(`expected unconfigured payee to fail closed with 503, got ${unavailable.status}`)
    }
  }

  // Missing X402_NETWORK / X402_ASSET / X402_AMOUNT must also fail closed (zero hardcoded Base/USDC defaults).
  env.X402_PAY_TO_ADDRESS = '0x1111111111111111111111111111111111111111'
  delete env.X402_NETWORK
  delete env.X402_ASSET
  delete env.X402_AMOUNT
  const missingParams = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.x402PaymentRequired}`),
    env as never,
  )
  if (missingParams.status !== 503 || missingParams.headers.has('payment-required')) {
    throw new Error(`expected unconfigured x402 network/asset/amount to fail closed with 503, got ${missingParams.status}`)
  }

  const networkMatrix = [
    {
      network: 'eip155:8453',
      payTo: '0x1111111111111111111111111111111111111111',
      asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      amount: '1500',
    },
    {
      network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      payTo: '3cUh3LBCi9PKYfJmE1vDLteA94ppWKqhzyap5mpQxb38',
      asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      amount: '2500',
    },
  ]

  for (const config of networkMatrix) {
    env.X402_NETWORK = config.network
    env.X402_PAY_TO_ADDRESS = config.payTo
    env.X402_ASSET = config.asset
    env.X402_AMOUNT = config.amount
    env.X402_FACILITATOR_URL = 'https://facilitator.example'
    for (const path of [AGENTIC_COMMERCE_ROUTE_PATHS.x402PaymentRequired, AGENTIC_COMMERCE_ROUTE_PATHS.x402ApiRoot]) {
      const response = await worker.fetch(new Request(`https://commerce.example${path}`), env as never)
      if (response.status !== 402) throw new Error(`expected ${path} to return HTTP 402, received ${response.status}`)
      const exposed = String(response.headers.get('access-control-expose-headers') || '').toLowerCase()
      if (!exposed.includes('payment-required') || !exposed.includes('payment-response')) {
        throw new Error(`expected CORS expose headers on 402 response, got ${exposed}`)
      }
      const headerPayload = readPaymentRequiredHeader(response)
      if (headerPayload?.x402Version !== 2) {
        throw new Error(`expected x402 v2 payment-required header, got ${JSON.stringify(headerPayload)}`)
      }
      if (!headerPayload.accepts?.some(entry => (
        entry.scheme === 'exact'
        && entry.payTo === config.payTo
        && entry.network === config.network
        && entry.asset === config.asset
        && entry.amount === config.amount
      ))) {
        throw new Error(`expected neutral x402 payment requirements for ${config.network}, got ${JSON.stringify(headerPayload)}`)
      }
    }
  }

  // Verify paid request settlement with bounded zero-@x402 facilitator adapter.
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target === 'https://facilitator.example/verify') {
        return new Response(JSON.stringify({ isValid: true, payer: '3cUh3LBCi9PKYfJmE1vDLteA94ppWKqhzyap5mpQxb38' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (target === 'https://facilitator.example/settle') {
        return new Response(JSON.stringify({
          success: true,
          transaction: '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7',
          network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      throw new Error(`unexpected facilitator fetch ${target}`)
    }) as typeof fetch

    const paymentPayload = {
      x402Version: 2,
      resource: { url: `https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.x402PaymentRequired}` },
      accepted: {
        scheme: 'exact',
        network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        amount: '2500',
        payTo: '3cUh3LBCi9PKYfJmE1vDLteA94ppWKqhzyap5mpQxb38',
        maxTimeoutSeconds: 300,
        extra: {},
      },
      payload: { signature: 'sig_solana_1' },
    }
    const signatureHeader = Buffer.from(JSON.stringify(paymentPayload), 'utf8').toString('base64')
    const settled = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.x402PaymentRequired}`, {
        headers: { 'payment-signature': signatureHeader },
      }),
      env as never,
    )
    if (settled.status !== 200 || !settled.headers.get('payment-response')) {
      throw new Error(`expected verified x402 payment to return 200 with payment-response header, got ${settled.status}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceCheckoutLifecyclePersistsProofAndTrace() {
  const env = createCommerceEnv()
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) !== 'https://openbox.example/risk') throw new Error(`unexpected fetch target ${String(url)}`)
      const headers = new Headers(init?.headers)
      if (headers.get('authorization') !== 'Bearer openbox_test_key') throw new Error('expected OpenBOX bearer token')
      const requestBody = JSON.parse(String(init?.body || '{}')) as { session_id?: string; action?: string }
      return new Response(JSON.stringify({
        score: 0.18,
        action: 'authorized',
        session_id: requestBody.session_id,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const created = await createCheckoutSession(env)
    if (created.session.status !== 'open' || created.session.idempotency_key !== 'checkout-idempotency-1') {
      throw new Error(`expected open idempotent session, got ${JSON.stringify(created)}`)
    }
    const storedBefore = env.DB.agenticCommerceSessions.get(created.session.id)
    if (!storedBefore || String(storedBefore.request_json).includes('vault_token')) {
      throw new Error(`expected create payload to be stored without payment token, got ${JSON.stringify(storedBefore)}`)
    }

    const completeResponse = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${created.session.id}/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vault_token: 'vlt_never_persist' }),
      }),
      env as never,
    )
    if (!completeResponse.ok) throw new Error(`expected complete response ok, received ${completeResponse.status}: ${await completeResponse.text()}`)
    const completed = await completeResponse.json() as {
      session?: { status?: string; risk_signals?: Array<{ source?: string; score?: number; action?: string }> }
      proof?: { session_id?: string; openbox_risk?: { score?: number; action?: string; session_id?: string } }
    }
    if (completed.session?.status !== 'complete' || completed.proof?.session_id !== created.session.id) {
      throw new Error(`expected completed session and proof, got ${JSON.stringify(completed)}`)
    }
    if (completed.proof?.openbox_risk?.score !== 0.18 || completed.proof.openbox_risk.action !== 'authorized') {
      throw new Error(`expected OpenBOX risk proof block, got ${JSON.stringify(completed.proof)}`)
    }
    const storedAfter = env.DB.agenticCommerceSessions.get(created.session.id)
    if (String(storedAfter?.request_json || '').includes('vlt_never_persist') || String(storedAfter?.response_json || '').includes('vlt_never_persist')) {
      throw new Error('expected delegate payment token to avoid D1 persistence')
    }
    const proofRows = Array.from(env.DB.agenticCommerceProofs.values())
    if (proofRows.length !== 1 || !String(proofRows[0].proof_json || '').includes('openbox_risk')) {
      throw new Error(`expected one commerce proof with OpenBOX risk, got ${JSON.stringify(proofRows)}`)
    }
    const traceRows = Array.from(env.DB.agenticCommerceTraceEvents.values())
    const traceTypes = traceRows.map(row => row.event_type)
    if (!traceTypes.includes('agentic-graph.commerce.delegate_payment') || !traceTypes.includes('agentic-graph.commerce.settle')) {
      throw new Error(`expected settle trace event, got ${JSON.stringify(traceRows)}`)
    }
    const proofArtifactResponse = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.commerceProofArtifact}?session_id=${created.session.id}`),
      env as never,
    )
    if (!proofArtifactResponse.ok) throw new Error(`expected harness-proof artifact ok, received ${proofArtifactResponse.status}`)
    const proofArtifact = await proofArtifactResponse.json() as { commerce?: Array<{ session_id?: string; openbox_risk?: unknown }> }
    if (proofArtifact.commerce?.[0]?.session_id !== created.session.id || !proofArtifact.commerce[0].openbox_risk) {
      throw new Error(`expected harness-proof commerce entry with OpenBOX risk, got ${JSON.stringify(proofArtifact)}`)
    }
    const traceArtifactResponse = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.commerceTraceArtifact}?session_id=${created.session.id}`),
      env as never,
    )
    if (!traceArtifactResponse.ok) throw new Error(`expected trace artifact ok, received ${traceArtifactResponse.status}`)
    const traceArtifact = await traceArtifactResponse.text()
    if (!traceArtifact.includes('agentic-graph.commerce.settle') || !traceArtifact.includes(created.session.id)) {
      throw new Error(`expected trace.jsonl settle entry, got ${traceArtifact}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceWeb3CheckoutReturnsDeterministicDepositAddress() {
  const env = createCommerceEnv()
  // Critical funds-safety invariant: never synthesize a hash-derived burn address when WEB3_DEPOSIT_ADDRESS is unset/invalid.
  for (const badDeposit of [
    '',
    'not-an-address',
    AGENTIC_COMMERCE_X402_PLACEHOLDER_PAY_TO_ADDRESS,
    AGENTIC_COMMERCE_X402_FALLBACK_PAY_TO_ADDRESS,
  ]) {
    if (buildAgenticCommerceDepositAddress({ WEB3_DEPOSIT_ADDRESS: badDeposit }, 'acp_test') !== null) {
      throw new Error(`expected buildAgenticCommerceDepositAddress to return null for ${badDeposit}`)
    }
    env.WEB3_DEPOSIT_ADDRESS = badDeposit
    const rejected = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `web3-unconfigured-${badDeposit || 'empty'}`,
        },
        body: JSON.stringify({
          amount_total: 2500,
          currency: 'usdc',
          'x-web3': { payment_method: 'erc20', payer_did: 'did:debox:0xabc' },
        }),
      }),
      env as never,
    )
    const rejectedBody = await rejected.json() as { code?: string }
    if (rejected.status !== 503 || rejectedBody.code !== 'web3_deposit_address_unconfigured') {
      throw new Error(`expected unconfigured ERC-20 checkout to fail closed with 503, got ${rejected.status}: ${JSON.stringify(rejectedBody)}`)
    }
  }

  env.WEB3_DEPOSIT_ADDRESS = TEST_WEB3_DEPOSIT_ADDRESS
  const created = await createCheckoutSession(env, {
    idempotencyKey: 'web3-idempotency-1',
    currency: 'usdc',
    'x-web3': {
      payment_method: 'erc20',
      payer_did: 'did:debox:0xabc',
    },
  })
  if (created.session.status !== 'pending_onchain' || created.session.deposit_address !== TEST_WEB3_DEPOSIT_ADDRESS) {
    throw new Error(`expected pending_onchain web3 session with configured operator deposit address, got ${JSON.stringify(created)}`)
  }
  const repeated = await createCheckoutSession(env, {
    idempotencyKey: 'web3-idempotency-1',
    currency: 'usdc',
    'x-web3': {
      payment_method: 'erc20',
      payer_did: 'did:debox:0xabc',
    },
  })
  if (repeated.session.id !== created.session.id || repeated.session.deposit_address !== TEST_WEB3_DEPOSIT_ADDRESS) {
    throw new Error(`expected idempotent web3 session reuse, got ${JSON.stringify({ created, repeated })}`)
  }

  // Verify u64 Solana Pay lamport balances above Number.MAX_SAFE_INTEGER settle without precision loss.
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({
      result: {
        meta: {
          err: null,
          preBalances: ['9007199254740993'],
          postBalances: ['9007199254741993'],
        },
        transaction: {
          message: {
            accountKeys: [
              '3cUh3LBCi9PKYfJmE1vDLteA94ppWKqhzyap5mpQxb38',
              'Ref1111111111111111111111111111111111111111',
            ],
            instructions: [{ program: 'spl-memo', parsed: 'agentic-graph:acp_sol_1' }],
          },
        },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch

    const confirmed = await confirmAgenticCommerceSolanaPayTransfer(
      { SOLANA_PAY_RPC_URL: 'https://solana.example/rpc' },
      {
        id: 'acp_sol_1',
        response_json: JSON.stringify({
          [AGENTIC_COMMERCE_SOLANA_PAY_KEY]: {
            url: 'solana:3cUh3LBCi9PKYfJmE1vDLteA94ppWKqhzyap5mpQxb38?amount=0.000001',
            recipient: '3cUh3LBCi9PKYfJmE1vDLteA94ppWKqhzyap5mpQxb38',
            amount: '0.000001',
            reference: 'Ref1111111111111111111111111111111111111111',
            memo: 'agentic-graph:acp_sol_1',
            label: 'agentic-graph',
            message: 'test',
            network: 'mainnet',
          },
        }),
      } as never,
      '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7',
    )
    if (!confirmed.ok || confirmed.details.lamports_delta !== 1000) {
      throw new Error(`expected lossless BigInt lamports delta above 2^53, got ${JSON.stringify(confirmed)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceWeb3SettlementWritesProofNode() {
  const env = createCommerceEnv()
  env.WEB3_DEPOSIT_ADDRESS = TEST_WEB3_DEPOSIT_ADDRESS
  delete env.OPENBOX_API_URL
  const created = await createCheckoutSession(env, {
    idempotencyKey: 'web3-settle-idempotency-1',
    currency: 'usdc',
    'x-web3': {
      payment_method: 'erc20',
      payer_did: 'did:debox:0xdef',
    },
  })
  const completeResponse = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${created.session.id}/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tx_hash: '0xabc123',
        attestation_uid: 'eas_attestation_123',
      }),
    }),
    env as never,
  )
  if (!completeResponse.ok) throw new Error(`expected web3 complete response ok, received ${completeResponse.status}: ${await completeResponse.text()}`)
  const body = await completeResponse.json() as {
    session?: { status?: string }
    proof?: { attestation_uid?: string; canvas_node?: { type?: string; tx_hash?: string; attestation_uid?: string } }
  }
  if (body.session?.status !== 'complete' || body.proof?.attestation_uid !== 'eas_attestation_123') {
    throw new Error(`expected web3 session to complete with attestation UID, got ${JSON.stringify(body)}`)
  }
  if (
    body.proof?.canvas_node?.type !== '@node:proof'
    || body.proof.canvas_node.tx_hash !== '0xabc123'
    || body.proof.canvas_node.attestation_uid !== 'eas_attestation_123'
  ) {
    throw new Error(`expected @node:proof canvas payload, got ${JSON.stringify(body.proof)}`)
  }
  const proofRows = Array.from(env.DB.agenticCommerceProofs.values())
  if (proofRows.length !== 1 || !String(proofRows[0].proof_json || '').includes('@node:proof')) {
    throw new Error(`expected stored proof node payload, got ${JSON.stringify(proofRows)}`)
  }
}

export async function testAgenticCommerceWeb3SettleRouteConfirmsBaseRpcAndAttests() {
  const env = createCommerceEnv()
  env.WEB3_DEPOSIT_ADDRESS = TEST_WEB3_DEPOSIT_ADDRESS
  delete env.OPENBOX_API_URL
  env.BASE_RPC_URL = 'https://base.example/rpc'
  env.EAS_ATTEST_URL = 'https://eas.example/attest'
  const created = await createCheckoutSession(env, {
    idempotencyKey: 'web3-rpc-settle-idempotency-1',
    currency: 'usdc',
    'x-web3': {
      payment_method: 'erc20',
      payer_did: 'did:debox:0x987',
    },
  })
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target === 'https://base.example/rpc') {
        const requestBody = JSON.parse(String(init?.body || '{}')) as { method?: string }
        if (requestBody.method !== 'eth_getTransactionByHash') throw new Error(`unexpected RPC method ${requestBody.method}`)
        return new Response(JSON.stringify({
          result: {
            to: '0x0000000000000000000000000000000000000001',
            value: '0x0',
            input: encodeErc20TransferInput(String(created.session.deposit_address), 2500),
            blockNumber: '0x10',
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (target === 'https://eas.example/attest') {
        return new Response(JSON.stringify({ attestation_uid: 'eas_rpc_123' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      throw new Error(`unexpected fetch target ${target}`)
    }) as typeof fetch

    const response = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.web3Settle}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session_id: created.session.id, tx_hash: '0xabc123' }),
      }),
      env as never,
    )
    if (!response.ok) throw new Error(`expected web3 settle route ok, received ${response.status}: ${await response.text()}`)
    const body = await response.json() as {
      session?: { status?: string }
      proof?: { attestation_uid?: string; canvas_node?: { tx_hash?: string; attestation_uid?: string } }
    }
    if (body.session?.status !== 'complete' || body.proof?.attestation_uid !== 'eas_rpc_123') {
      throw new Error(`expected Base RPC + EAS settlement proof, got ${JSON.stringify(body)}`)
    }
    const canvasNode = body.proof?.canvas_node
    if (canvasNode?.tx_hash !== '0xabc123' || canvasNode.attestation_uid !== 'eas_rpc_123') {
      throw new Error(`expected @node:proof tx and attestation, got ${JSON.stringify(body.proof)}`)
    }
    const traceTypes = Array.from(env.DB.agenticCommerceTraceEvents.values()).map(row => row.event_type)
    if (!traceTypes.includes('agentic-graph.commerce.web3_confirm') || !traceTypes.includes('agentic-graph.commerce.attest')) {
      throw new Error(`expected Web3 confirmation and attest trace events, got ${JSON.stringify(traceTypes)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceOpenboxIngestRoutePostsProofArtifact() {
  const env = createCommerceEnv()
  env.OPENBOX_INGEST_URL = 'https://openbox.example/ingest'
  const created = await createCheckoutSession(env, { idempotencyKey: 'openbox-ingest-idempotency-1' })
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target !== 'https://openbox.example/ingest') throw new Error(`unexpected fetch target ${target}`)
      const headers = new Headers(init?.headers)
      if (headers.get('authorization') !== 'Bearer openbox_test_key') throw new Error('expected OpenBOX ingest bearer token')
      const requestBody = JSON.parse(String(init?.body || '{}')) as { commerce?: Array<{ session_id?: string }> }
      if (requestBody.commerce?.[0]?.session_id !== created.session.id) throw new Error(`expected posted proof artifact, got ${JSON.stringify(requestBody)}`)
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const response = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.openboxIngest}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          schema: 'agentic-graph-commerce-proof/v1',
          commerce: [{ session_id: created.session.id, proof_id: 'proof_ingest_route' }],
        }),
      }),
      env as never,
    )
    if (!response.ok) throw new Error(`expected OpenBOX ingest route ok, received ${response.status}: ${await response.text()}`)
    const traceTypes = Array.from(env.DB.agenticCommerceTraceEvents.values()).map(row => row.event_type)
    if (!traceTypes.includes('agentic-graph.commerce.openbox_ingest')) {
      throw new Error(`expected OpenBOX ingest trace event, got ${JSON.stringify(traceTypes)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceBearerTokenProtectsDbBackedRoutes() {
  const env = createCommerceEnv()
  env.ACP_BEARER_TOKEN = 'acp_secret'
  const configResponse = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.acpConfig}`),
    env as never,
  )
  if (!configResponse.ok) throw new Error(`expected public ACP config with bearer configured, received ${configResponse.status}`)
  const blocked = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_total: 2500, currency: 'usd' }),
    }),
    env as never,
  )
  if (blocked.status !== 401) throw new Error(`expected unauthenticated checkout to be blocked, received ${blocked.status}`)
  const allowed = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer acp_secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ amount_total: 2500, currency: 'usd', idempotency_key: 'bearer-idempotency-1' }),
    }),
    env as never,
  )
  if (!allowed.ok) throw new Error(`expected authenticated checkout to pass, received ${allowed.status}: ${await allowed.text()}`)
}

export function testAgenticCommerceWorkerUsesSharedSemanticKeyHelper() {
  const workerText = readFileSync(resolve(process.cwd(), '../cloudflare/workers/agentic-graph-payment/agenticCommerce.ts'), 'utf8')
  const sharedText = readFileSync(resolve(process.cwd(), '../grph-shared/src/payments/agenticCommerceSemanticKey.ts'), 'utf8')
  if (!workerText.includes('buildAgenticCommerceSemanticKey')) {
    throw new Error('expected commerce worker to use the shared agentic commerce semantic-key helper')
  }
  if (!sharedText.includes("hashSignatureParts(['agentic-commerce'")) {
    throw new Error('expected commerce semantic-key helper to be rooted in the shared hash signature helper')
  }
}

export function testAgenticCommerceSharedSsotUsesCurrentCapabilityNames() {
  const sharedText = readFileSync(resolve(process.cwd(), '../grph-shared/src/payments/agenticCommerceSsot.ts'), 'utf8')
  if (sharedText.includes('legacyCapabilities')) {
    throw new Error('expected shared agentic commerce SSOT to remove stale legacy capability owner naming')
  }
  if (!sharedText.includes('const commerceCapabilities')) {
    throw new Error('expected shared agentic commerce SSOT to keep current commerce capability owner naming')
  }
}
