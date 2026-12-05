import paymentWorkerModule from '../../../cloudflare/workers/agentic-graph-payment/index.ts'
import { createFakeAgenticGraphStorageWorkerEnv } from '@/__tests__/helpers/fake-agentic-graph-storage-d1'
import {
  AGENTIC_COMMERCE_ROUTE_PATHS,
  AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY,
} from 'grph-shared/payments/agenticCommerceSsot'
import {
  STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID,
  STRIPE_CHECKOUT_METADATA_WORKSPACE_ID,
  STRIPE_PAYMENT_WEBHOOK_API_VERSION,
} from 'grph-shared/payments/stripePaymentSsot'

export const worker = (
  typeof (paymentWorkerModule as { fetch?: unknown }).fetch === 'function'
    ? paymentWorkerModule
    : (paymentWorkerModule as unknown as { default: typeof paymentWorkerModule }).default
) as typeof paymentWorkerModule

export const TEST_WEB3_DEPOSIT_ADDRESS = '0x2222222222222222222222222222222222222222'

export const createCommerceEnv = () => {
  const env = createFakeAgenticGraphStorageWorkerEnv() as ReturnType<typeof createFakeAgenticGraphStorageWorkerEnv> & Record<string, unknown>
  env.SELLER_ID = 'seller-neutral'
  env.CHECKOUT_BASE_URL = 'https://commerce.example'
  env.WEB3_ENABLED = 'true'
  env.OPENBOX_API_URL = 'https://openbox.example/risk'
  env.OPENBOX_API_KEY = 'openbox_test_key'
  return env
}

export type CommerceTestEnv = ReturnType<typeof createCommerceEnv>

export const readPaymentRequiredHeader = (
  response: Response,
): { x402Version?: number; resource?: { url?: string }; accepts?: Array<Record<string, unknown>> } | null => {
  const headerValue = response.headers.get('payment-required')
  if (!headerValue) return null
  try {
    return JSON.parse(Buffer.from(headerValue, 'base64').toString('utf8')) as {
      x402Version?: number
      resource?: { url?: string }
      accepts?: Array<Record<string, unknown>>
    }
  } catch {
    return null
  }
}

export const createCheckoutSession = async (
  env: CommerceTestEnv,
  overrides: Record<string, unknown> = {},
) => {
  const response = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': String(overrides.idempotencyKey || 'checkout-idempotency-1'),
      },
      body: JSON.stringify({
        amount_total: 2500,
        currency: 'usd',
        buyer: { email: 'buyer@example.com' },
        ...overrides,
      }),
    }),
    env as never,
  )
  if (!response.ok) throw new Error(`expected session create ok, received ${response.status}: ${await response.text()}`)
  return await response.json() as {
    session: { id: string; status: string; idempotency_key: string; deposit_address?: string | null }
  }
}

export const createHostedStripeAcpSessionForTest = async (
  env: CommerceTestEnv,
  args: {
    idempotencyKey: string
    workspaceId: string
    amountTotal?: number
    currency?: string
  },
) => {
  const response = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
      method: 'POST',
      headers: {
        origin: 'https://commerce.example',
        'content-type': 'application/json',
        'idempotency-key': args.idempotencyKey,
      },
      body: JSON.stringify({
        amount_total: args.amountTotal ?? 2500,
        currency: args.currency ?? 'usd',
        buyer: { email: 'buyer@example.com' },
        [AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY]: {
          success_url: 'https://commerce.example/agentic-graph?stripeCheckout=success',
          cancel_url: 'https://commerce.example/agentic-graph?stripeCheckout=cancel',
          workspace_id: args.workspaceId,
        },
      }),
    }),
    env as never,
  )
  if (!response.ok) throw new Error(`expected hosted Stripe ACP session response ok, received ${response.status}: ${await response.text()}`)
  const body = await response.json() as { session?: { id?: string; stripe_checkout?: { id?: string } } }
  const sessionId = String(body.session?.id || '')
  if (!sessionId) throw new Error(`expected hosted Stripe ACP session id, got ${JSON.stringify(body)}`)
  return { body, sessionId }
}

export const encodeErc20TransferInput = (recipient: string, amount: number): string => {
  const address = recipient.toLowerCase().replace(/^0x/, '').padStart(64, '0')
  const amountHex = BigInt(amount).toString(16).padStart(64, '0')
  return `0xa9059cbb${address}${amountHex}`
}

export const buildStripeSignatureHeader = async (
  payload: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
): Promise<string> => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${payload}`))
  const hex = Array.from(new Uint8Array(signature))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
  return `t=${timestamp},v1=${hex}`
}

export const postSignedStripeWebhook = async (
  env: CommerceTestEnv,
  payload: string,
  secret = 'whsec_',
): Promise<Response> => worker.fetch(
  new Request('https://commerce.example/api/payments/stripe/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': await buildStripeSignatureHeader(payload, secret),
    },
    body: payload,
  }),
  env as never,
)

export async function testAgenticCommerceStripePaidWebhookCannotSettleCancelledAcpSession() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  env.STRIPE_WEBHOOK_SECRET = 'whsec_'
  let acpSessionId = ''
  let openboxCalls = 0
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target === 'https://openbox.example/risk') {
        openboxCalls += 1
        return new Response(JSON.stringify({ score: 0.11, action: 'authorized' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (target !== 'https://api.stripe.com/v1/checkout/sessions') {
        throw new Error(`unexpected fetch target ${target}`)
      }
      const params = new URLSearchParams(String(init?.body || ''))
      acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
      return new Response(JSON.stringify({
        id: 'cs_agentic_cancelled_late_paid_1',
        url: 'https://checkout.stripe.com/c/pay/agentic_cancelled_late_paid_1',
        status: 'open',
        payment_status: 'unpaid',
        mode: 'payment',
        amount_total: 2500,
        currency: 'usd',
        client_reference_id: acpSessionId,
        metadata: {
          [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
          [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-cancelled-late-paid',
        },
        created: 1_777_500_450,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const { sessionId } = await createHostedStripeAcpSessionForTest(env, {
      idempotencyKey: 'cancelled-late-paid-idempotency-1',
      workspaceId: 'workspace-agentic-cancelled-late-paid',
    })
    const cancelResponse = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${sessionId}/cancel`, {
        method: 'POST',
      }),
      env as never,
    )
    if (!cancelResponse.ok) throw new Error(`expected cancel response ok, received ${cancelResponse.status}: ${await cancelResponse.text()}`)

    const payload = JSON.stringify({
      id: 'evt_agentic_cancelled_late_paid_1',
      api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: 'cs_agentic_cancelled_late_paid_1',
          status: 'complete',
          payment_status: 'paid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: sessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: sessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-cancelled-late-paid',
          },
          created: 1_777_500_450,
        },
      },
    })
    const webhookResponse = await postSignedStripeWebhook(env, payload)
    if (!webhookResponse.ok) throw new Error(`expected late paid Stripe webhook to be acknowledged, received ${webhookResponse.status}: ${await webhookResponse.text()}`)

    const sessionRow = env.DB.agenticCommerceSessions.get(sessionId)
    if (sessionRow?.status !== 'cancelled' || sessionRow.completed_at) {
      throw new Error(`expected late paid Stripe webhook to leave cancelled ACP session terminal, got ${JSON.stringify(sessionRow)}`)
    }
    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_cancelled_late_paid_1')
    if (stripeRow?.payment_status !== 'paid' || !stripeRow.completed_at) {
      throw new Error(`expected Stripe row to store late paid status for audit, got ${JSON.stringify(stripeRow)}`)
    }
    if (env.DB.agenticCommerceProofs.size !== 0 || openboxCalls !== 0) {
      throw new Error(`expected late paid terminal webhook to avoid proof and OpenBOX, got proofs=${env.DB.agenticCommerceProofs.size} openboxCalls=${openboxCalls}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceStripeWebhookSettlesAcpSession() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  env.STRIPE_WEBHOOK_SECRET = 'whsec_'
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({
      openbox_risk: { score: 0.31, action: 'manual_review' },
    }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    const created = await createCheckoutSession(env, { idempotencyKey: 'webhook-idempotency-1' })
    const payload = JSON.stringify({
      id: 'evt_agentic_commerce_1',
      api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: 'cs_agentic_commerce_1',
          status: 'complete',
          payment_status: 'paid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: created.session.id,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: created.session.id,
          },
          created: 1_777_500_200,
        },
      },
    })
    const response = await postSignedStripeWebhook(env, payload)
    if (!response.ok) throw new Error(`expected Stripe webhook to settle ACP session, received ${response.status}: ${await response.text()}`)
    const sessionRow = env.DB.agenticCommerceSessions.get(created.session.id)
    if (sessionRow?.status !== 'complete' || !String(sessionRow.risk_signals_json || '').includes('manual_review')) {
      throw new Error(`expected completed ACP session from Stripe webhook, got ${JSON.stringify(sessionRow)}`)
    }
    const proofRows = Array.from(env.DB.agenticCommerceProofs.values())
    if (proofRows.length !== 1 || !String(proofRows[0].proof_json || '').includes('openbox_risk')) {
      throw new Error(`expected commerce proof from Stripe webhook, got ${JSON.stringify(proofRows)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceStripeWebhookDuplicateEventSkipsSettlement() {
  const env = createCommerceEnv()
  env.STRIPE_WEBHOOK_SECRET = 'whsec_'
  let openboxCalls = 0
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target === 'https://openbox.example/risk') {
        openboxCalls += 1
        return new Response(JSON.stringify({ score: 0.05, action: 'authorized' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      throw new Error(`unexpected fetch target ${target}`)
    }) as typeof fetch

    const created = await createCheckoutSession(env, { idempotencyKey: 'webhook-duplicate-idempotency-1' })
    const buildPayload = (paymentStatus: 'unpaid' | 'paid') => JSON.stringify({
      id: 'evt_agentic_duplicate_1',
      api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: 'cs_agentic_duplicate_1',
          status: 'complete',
          payment_status: paymentStatus,
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: created.session.id,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: created.session.id,
          },
          created: 1_777_500_205,
        },
      },
    })

    const firstPayload = buildPayload('unpaid')
    const firstResponse = await postSignedStripeWebhook(env, firstPayload)
    if (!firstResponse.ok) throw new Error(`expected first Stripe webhook to be acknowledged, received ${firstResponse.status}: ${await firstResponse.text()}`)

    const replayResponse = await postSignedStripeWebhook(env, firstPayload)
    if (!replayResponse.ok) throw new Error(`expected duplicate Stripe webhook to be acknowledged, received ${replayResponse.status}: ${await replayResponse.text()}`)
    const replayBody = await replayResponse.json() as { duplicate?: boolean }
    if (replayBody.duplicate !== true) {
      throw new Error(`expected duplicate webhook response to flag duplicate delivery, got ${JSON.stringify(replayBody)}`)
    }

    const sessionRow = env.DB.agenticCommerceSessions.get(created.session.id)
    if (sessionRow?.status !== 'open' || sessionRow.completed_at) {
      throw new Error(`expected duplicate webhook replay to leave ACP session open, got ${JSON.stringify(sessionRow)}`)
    }
    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_duplicate_1')
    if (stripeRow?.payment_status !== 'unpaid' || stripeRow.completed_at) {
      throw new Error(`expected duplicate webhook replay not to rewrite Stripe audit row, got ${JSON.stringify(stripeRow)}`)
    }
    if (env.DB.agenticCommerceProofs.size !== 0 || openboxCalls !== 0) {
      throw new Error(`expected duplicate webhook replay to avoid proof and OpenBOX, got proofs=${env.DB.agenticCommerceProofs.size} openboxCalls=${openboxCalls}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}
