import {
  AGENTIC_COMMERCE_ROUTE_PATHS,
  AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY,
} from 'grph-shared/payments/agenticCommerceSsot'
import {
  STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID,
  STRIPE_CHECKOUT_METADATA_WORKSPACE_ID,
  STRIPE_PAYMENT_ROUTE_PATHS,
  STRIPE_PAYMENT_WEBHOOK_API_VERSION,
} from 'grph-shared/payments/stripePaymentSsot'
import {
  createCheckoutSession,
  createCommerceEnv,
  createHostedStripeAcpSessionForTest,
  postSignedStripeWebhook,
  worker,
} from './agenticCommerceWorker.helpers'

export async function testAgenticCommerceStripeStatusRefreshSettlesAcpSessionBeforeWebhook() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  let acpSessionId = ''
  const fetchTargets: string[] = []
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      fetchTargets.push(target)
      if (target === 'https://api.stripe.com/v1/checkout/sessions') {
        const params = new URLSearchParams(String(init?.body || ''))
        acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
        return new Response(JSON.stringify({
          id: 'cs_agentic_status_return_1',
          url: 'https://checkout.stripe.com/c/pay/agentic_status_return_1',
          status: 'open',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: acpSessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-return',
          },
          created: 1_777_500_310,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (target === 'https://api.stripe.com/v1/checkout/sessions/cs_agentic_status_return_1') {
        return new Response(JSON.stringify({
          id: 'cs_agentic_status_return_1',
          status: 'complete',
          payment_status: 'paid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          customer: 'cus_agentic_status_return',
          client_reference_id: acpSessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-return',
          },
          created: 1_777_500_310,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (target === 'https://openbox.example/risk') {
        return new Response(JSON.stringify({ score: 0.27, action: 'authorized' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      throw new Error(`unexpected fetch target ${target}`)
    }) as typeof fetch

    const createResponse = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
        method: 'POST',
        headers: {
          origin: 'https://commerce.example',
          'content-type': 'application/json',
          'idempotency-key': 'status-refresh-idempotency-1',
        },
        body: JSON.stringify({
          amount_total: 2500,
          currency: 'usd',
          buyer: { email: 'buyer@example.com' },
          [AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY]: {
            success_url: 'https://commerce.example/agentic-graph?stripeCheckout=success',
            cancel_url: 'https://commerce.example/agentic-graph?stripeCheckout=cancel',
            workspace_id: 'workspace-agentic-return',
          },
        }),
      }),
      env as never,
    )
    if (!createResponse.ok) throw new Error(`expected hosted Stripe ACP session response ok, received ${createResponse.status}: ${await createResponse.text()}`)
    const createdBody = await createResponse.json() as { session?: { id?: string; stripe_checkout?: { id?: string } } }
    const sessionId = String(createdBody.session?.id || '')
    if (!sessionId || acpSessionId !== sessionId || createdBody.session?.stripe_checkout?.id !== 'cs_agentic_status_return_1') {
      throw new Error(`expected ACP session id to own hosted Stripe checkout, got ${JSON.stringify(createdBody)}`)
    }

    const statusResponse = await worker.fetch(
      new Request(`https://commerce.example${STRIPE_PAYMENT_ROUTE_PATHS.checkoutSession}?session_id=cs_agentic_status_return_1`),
      env as never,
    )
    if (!statusResponse.ok) throw new Error(`expected Stripe status refresh to settle ACP session, received ${statusResponse.status}: ${await statusResponse.text()}`)
    const statusBody = await statusResponse.json() as { liveVerified?: boolean; session?: Record<string, unknown> & { paymentStatus?: string } }
    if (statusBody.liveVerified !== true || statusBody.session?.paymentStatus !== 'paid') {
      throw new Error(`expected live Stripe retrieve to return paid ACP checkout status, got ${JSON.stringify(statusBody)}`)
    }
    if ('workspaceId' in (statusBody.session || {}) || 'metadata' in (statusBody.session || {})) {
      throw new Error(`expected public Stripe status payload to omit ACP workspace metadata, got ${JSON.stringify(statusBody)}`)
    }

    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_status_return_1')
    if (stripeRow?.payment_status !== 'paid' || !stripeRow.completed_at || stripeRow.workspace_id !== 'workspace-agentic-return') {
      throw new Error(`expected Stripe checkout row to refresh to paid, got ${JSON.stringify(stripeRow)}`)
    }
    const sessionRow = env.DB.agenticCommerceSessions.get(sessionId)
    if (sessionRow?.status !== 'complete' || !String(sessionRow.risk_signals_json || '').includes('authorized')) {
      throw new Error(`expected paid Stripe status refresh to settle ACP session, got ${JSON.stringify(sessionRow)}`)
    }
    const proofRows = Array.from(env.DB.agenticCommerceProofs.values())
    if (proofRows.length !== 1 || !String(proofRows[0].proof_json || '').includes('openbox_risk')) {
      throw new Error(`expected ACP proof from Stripe status refresh, got ${JSON.stringify(proofRows)}`)
    }
    if (!fetchTargets.includes('https://api.stripe.com/v1/checkout/sessions/cs_agentic_status_return_1')) {
      throw new Error(`expected status route to retrieve Checkout Session from Stripe, got ${JSON.stringify(fetchTargets)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceStripeExpiredStatusRefreshCancelsAcpSessionBeforeWebhook() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  let acpSessionId = ''
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target === 'https://api.stripe.com/v1/checkout/sessions') {
        const params = new URLSearchParams(String(init?.body || ''))
        acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
        return new Response(JSON.stringify({
          id: 'cs_agentic_status_expired_1',
          url: 'https://checkout.stripe.com/c/pay/agentic_status_expired_1',
          status: 'open',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: acpSessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-expired-return',
          },
          created: 1_777_500_420,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (target === 'https://api.stripe.com/v1/checkout/sessions/cs_agentic_status_expired_1') {
        return new Response(JSON.stringify({
          id: 'cs_agentic_status_expired_1',
          status: 'expired',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: acpSessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-expired-return',
          },
          created: 1_777_500_420,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      throw new Error(`unexpected fetch target ${target}`)
    }) as typeof fetch

    const { body, sessionId } = await createHostedStripeAcpSessionForTest(env, {
      idempotencyKey: 'status-expired-idempotency-1',
      workspaceId: 'workspace-agentic-expired-return',
    })
    if (acpSessionId !== sessionId || body.session?.stripe_checkout?.id !== 'cs_agentic_status_expired_1') {
      throw new Error(`expected ACP session id to own hosted Stripe checkout, got ${JSON.stringify(body)}`)
    }

    const statusResponse = await worker.fetch(
      new Request(`https://commerce.example${STRIPE_PAYMENT_ROUTE_PATHS.checkoutSession}?session_id=cs_agentic_status_expired_1`),
      env as never,
    )
    if (!statusResponse.ok) throw new Error(`expected expired Stripe status refresh to be acknowledged, received ${statusResponse.status}: ${await statusResponse.text()}`)
    const statusBody = await statusResponse.json() as { liveVerified?: boolean; session?: { status?: string; paymentStatus?: string } }
    if (statusBody.liveVerified !== true || statusBody.session?.status !== 'expired' || statusBody.session.paymentStatus !== 'unpaid') {
      throw new Error(`expected live Stripe retrieve to return expired unpaid status, got ${JSON.stringify(statusBody)}`)
    }

    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_status_expired_1')
    if (stripeRow?.status !== 'expired' || stripeRow.payment_status !== 'unpaid' || stripeRow.completed_at) {
      throw new Error(`expected expired Stripe checkout row to stay unsettled, got ${JSON.stringify(stripeRow)}`)
    }
    const sessionRow = env.DB.agenticCommerceSessions.get(sessionId)
    if (sessionRow?.status !== 'cancelled' || !sessionRow.cancelled_at || sessionRow.completed_at) {
      throw new Error(`expected expired Stripe status refresh to cancel ACP session without proof completion, got ${JSON.stringify(sessionRow)}`)
    }
    const responseJson = JSON.parse(String(sessionRow.response_json || '{}')) as { status?: string; stripe_checkout?: { status?: string; payment_status?: string } }
    if (responseJson.status !== 'cancelled' || responseJson.stripe_checkout?.status !== 'expired' || responseJson.stripe_checkout.payment_status !== 'unpaid') {
      throw new Error(`expected ACP response_json to reflect expired Stripe status, got ${JSON.stringify(responseJson)}`)
    }
    if (env.DB.agenticCommerceProofs.size !== 0) {
      throw new Error(`expected expired Stripe Checkout to avoid proof writes, got ${JSON.stringify(Array.from(env.DB.agenticCommerceProofs.values()))}`)
    }
    const traceTypes = Array.from(env.DB.agenticCommerceTraceEvents.values()).map(row => row.event_type)
    if (!traceTypes.includes('agentic-graph.commerce.checkout_expired')) {
      throw new Error(`expected expired Stripe checkout trace event, got ${JSON.stringify(traceTypes)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceStripeExpiredWebhookCancelsAcpSession() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  env.STRIPE_WEBHOOK_SECRET = 'whsec_'
  let acpSessionId = ''
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target !== 'https://api.stripe.com/v1/checkout/sessions') {
        throw new Error(`unexpected fetch target ${target}`)
      }
      const params = new URLSearchParams(String(init?.body || ''))
      acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
      return new Response(JSON.stringify({
        id: 'cs_agentic_expired_webhook_1',
        url: 'https://checkout.stripe.com/c/pay/agentic_expired_webhook_1',
        status: 'open',
        payment_status: 'unpaid',
        mode: 'payment',
        amount_total: 2500,
        currency: 'usd',
        client_reference_id: acpSessionId,
        metadata: {
          [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
          [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-expired-webhook',
        },
        created: 1_777_500_430,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const { body, sessionId } = await createHostedStripeAcpSessionForTest(env, {
      idempotencyKey: 'expired-webhook-idempotency-1',
      workspaceId: 'workspace-agentic-expired-webhook',
    })
    if (acpSessionId !== sessionId || body.session?.stripe_checkout?.id !== 'cs_agentic_expired_webhook_1') {
      throw new Error(`expected ACP session id to own hosted Stripe checkout, got ${JSON.stringify(body)}`)
    }

    const payload = JSON.stringify({
      id: 'evt_agentic_expired_webhook_1',
      api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
      type: 'checkout.session.expired',
      livemode: false,
      data: {
        object: {
          id: 'cs_agentic_expired_webhook_1',
          status: 'expired',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: sessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: sessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-expired-webhook',
          },
          created: 1_777_500_430,
        },
      },
    })
    const webhookResponse = await postSignedStripeWebhook(env, payload)
    if (!webhookResponse.ok) throw new Error(`expected expired Stripe webhook to be acknowledged, received ${webhookResponse.status}: ${await webhookResponse.text()}`)

    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_expired_webhook_1')
    if (stripeRow?.status !== 'expired' || stripeRow.payment_status !== 'unpaid' || stripeRow.completed_at) {
      throw new Error(`expected expired Stripe checkout row to stay unsettled, got ${JSON.stringify(stripeRow)}`)
    }
    const sessionRow = env.DB.agenticCommerceSessions.get(sessionId)
    if (sessionRow?.status !== 'cancelled' || !sessionRow.cancelled_at || sessionRow.completed_at) {
      throw new Error(`expected expired Stripe webhook to cancel ACP session without proof completion, got ${JSON.stringify(sessionRow)}`)
    }
    if (env.DB.agenticCommerceProofs.size !== 0) {
      throw new Error(`expected expired Stripe webhook to avoid proof writes, got ${JSON.stringify(Array.from(env.DB.agenticCommerceProofs.values()))}`)
    }
    const traceTypes = Array.from(env.DB.agenticCommerceTraceEvents.values()).map(row => row.event_type)
    if (!traceTypes.includes('agentic-graph.commerce.checkout_expired')) {
      throw new Error(`expected expired Stripe checkout trace event, got ${JSON.stringify(traceTypes)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceStripeAsyncPaymentFailedWebhookMarksAcpPaymentFailed() {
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
        return new Response(JSON.stringify({ score: 0.17, action: 'authorized' }), {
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
        id: 'cs_agentic_async_failed_1',
        url: 'https://checkout.stripe.com/c/pay/agentic_async_failed_1',
        status: 'open',
        payment_status: 'unpaid',
        mode: 'payment',
        amount_total: 2500,
        currency: 'usd',
        client_reference_id: acpSessionId,
        metadata: {
          [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
          [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-failed',
        },
        created: 1_777_500_410,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const { body: createdBody, sessionId } = await createHostedStripeAcpSessionForTest(env, {
      idempotencyKey: 'async-failed-idempotency-1',
      workspaceId: 'workspace-agentic-failed',
    })
    if (acpSessionId !== sessionId || createdBody.session?.stripe_checkout?.id !== 'cs_agentic_async_failed_1') {
      throw new Error(`expected ACP session id to own hosted Stripe checkout, got ${JSON.stringify(createdBody)}`)
    }

    const payload = JSON.stringify({
      id: 'evt_agentic_async_failed_1',
      api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
      type: 'checkout.session.async_payment_failed',
      livemode: false,
      data: {
        object: {
          id: 'cs_agentic_async_failed_1',
          status: 'complete',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: sessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: sessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-failed',
          },
          created: 1_777_500_410,
        },
      },
    })
    const webhookResponse = await postSignedStripeWebhook(env, payload)
    if (!webhookResponse.ok) throw new Error(`expected async failed Stripe webhook to be acknowledged, received ${webhookResponse.status}: ${await webhookResponse.text()}`)

    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_async_failed_1')
    if (stripeRow?.status !== 'complete' || stripeRow.payment_status !== 'unpaid' || stripeRow.completed_at) {
      throw new Error(`expected failed Stripe checkout row to stay unsettled, got ${JSON.stringify(stripeRow)}`)
    }
    const sessionRow = env.DB.agenticCommerceSessions.get(sessionId)
    if (sessionRow?.status !== 'payment_failed' || sessionRow.completed_at) {
      throw new Error(`expected ACP session to be payment_failed without proof completion, got ${JSON.stringify(sessionRow)}`)
    }
    const responseJson = JSON.parse(String(sessionRow.response_json || '{}')) as { status?: string; stripe_checkout?: { status?: string; payment_status?: string } }
    if (responseJson.status !== 'payment_failed' || responseJson.stripe_checkout?.status !== 'complete' || responseJson.stripe_checkout.payment_status !== 'unpaid') {
      throw new Error(`expected ACP response_json to reflect failed Stripe status, got ${JSON.stringify(responseJson)}`)
    }
    if (env.DB.agenticCommerceProofs.size !== 0) {
      throw new Error(`expected failed Stripe payment to avoid proof writes, got ${JSON.stringify(Array.from(env.DB.agenticCommerceProofs.values()))}`)
    }
    const traceTypes = Array.from(env.DB.agenticCommerceTraceEvents.values()).map(row => row.event_type)
    if (!traceTypes.includes('agentic-graph.commerce.payment_failed')) {
      throw new Error(`expected failed Stripe payment trace event, got ${JSON.stringify(traceTypes)}`)
    }

    const latePaidPayload = JSON.stringify({
      id: 'evt_agentic_async_failed_late_paid_1',
      api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: 'cs_agentic_async_failed_1',
          status: 'complete',
          payment_status: 'paid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: sessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: sessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-failed',
          },
          created: 1_777_500_410,
        },
      },
    })
    const latePaidResponse = await postSignedStripeWebhook(env, latePaidPayload)
    if (!latePaidResponse.ok) throw new Error(`expected late paid Stripe webhook to be acknowledged, received ${latePaidResponse.status}: ${await latePaidResponse.text()}`)
    const sessionRowAfterLatePaid = env.DB.agenticCommerceSessions.get(sessionId)
    if (sessionRowAfterLatePaid?.status !== 'payment_failed' || sessionRowAfterLatePaid.completed_at) {
      throw new Error(`expected late paid Stripe webhook to leave payment_failed ACP session terminal, got ${JSON.stringify(sessionRowAfterLatePaid)}`)
    }
    if (env.DB.agenticCommerceProofs.size !== 0 || openboxCalls !== 0) {
      throw new Error(`expected late paid failed webhook to avoid proof and OpenBOX, got proofs=${env.DB.agenticCommerceProofs.size} openboxCalls=${openboxCalls}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceStripeWebhookRejectsMismatchedAcpAmount() {
  const env = createCommerceEnv()
  env.STRIPE_WEBHOOK_SECRET = 'whsec_'
  const created = await createCheckoutSession(env, { idempotencyKey: 'webhook-mismatch-idempotency-1' })
  const payload = JSON.stringify({
    id: 'evt_agentic_commerce_mismatch_1',
    api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
    type: 'checkout.session.completed',
    livemode: false,
    data: {
      object: {
        id: 'cs_agentic_commerce_mismatch_1',
        status: 'complete',
        payment_status: 'paid',
        mode: 'payment',
        amount_total: 1200,
        currency: 'usd',
        client_reference_id: created.session.id,
        metadata: { [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: created.session.id },
        created: 1_777_500_201,
      },
    },
  })
  const response = await postSignedStripeWebhook(env, payload)
  if (!response.ok) throw new Error(`expected mismatched Stripe webhook to be acknowledged, received ${response.status}: ${await response.text()}`)
  const sessionRow = env.DB.agenticCommerceSessions.get(created.session.id)
  if (sessionRow?.status !== 'open') {
    throw new Error(`expected mismatched Stripe amount to avoid ACP settlement, got ${JSON.stringify(sessionRow)}`)
  }
  if (env.DB.agenticCommerceProofs.size !== 0) {
    throw new Error(`expected mismatched Stripe amount to avoid proof writes, got ${JSON.stringify(Array.from(env.DB.agenticCommerceProofs.values()))}`)
  }
}

export async function testAgenticCommerceStripeWebhookRejectsMissingAcpCurrency() {
  const env = createCommerceEnv()
  env.STRIPE_WEBHOOK_SECRET = 'whsec_'
  const created = await createCheckoutSession(env, { idempotencyKey: 'webhook-missing-currency-idempotency-1' })
  const payload = JSON.stringify({
    id: 'evt_agentic_commerce_missing_currency_1',
    api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
    type: 'checkout.session.completed',
    livemode: false,
    data: {
      object: {
        id: 'cs_agentic_commerce_missing_currency_1',
        status: 'complete',
        payment_status: 'paid',
        mode: 'payment',
        amount_total: 2500,
        client_reference_id: created.session.id,
        metadata: { [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: created.session.id },
        created: 1_777_500_202,
      },
    },
  })
  const response = await postSignedStripeWebhook(env, payload)
  if (!response.ok) throw new Error(`expected missing-currency Stripe webhook to be acknowledged, received ${response.status}: ${await response.text()}`)
  const sessionRow = env.DB.agenticCommerceSessions.get(created.session.id)
  if (sessionRow?.status !== 'open' || sessionRow.completed_at) {
    throw new Error(`expected missing Stripe currency to avoid ACP settlement, got ${JSON.stringify(sessionRow)}`)
  }
  const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_commerce_missing_currency_1')
  if (stripeRow?.payment_status !== 'paid' || !stripeRow.completed_at) {
    throw new Error(`expected Stripe audit row to persist paid status even when ACP settlement is skipped, got ${JSON.stringify(stripeRow)}`)
  }
  if (env.DB.agenticCommerceProofs.size !== 0) {
    throw new Error(`expected missing Stripe currency to avoid proof writes, got ${JSON.stringify(Array.from(env.DB.agenticCommerceProofs.values()))}`)
  }
}

export async function testAgenticCommerceStripeWebhookRejectsMismatchedClientReference() {
  const env = createCommerceEnv()
  env.STRIPE_WEBHOOK_SECRET = 'whsec_'
  const created = await createCheckoutSession(env, { idempotencyKey: 'webhook-mismatched-client-reference-idempotency-1' })
  const payload = JSON.stringify({
    id: 'evt_agentic_commerce_mismatched_client_reference_1',
    api_version: STRIPE_PAYMENT_WEBHOOK_API_VERSION,
    type: 'checkout.session.completed',
    livemode: false,
    data: {
      object: {
        id: 'cs_agentic_commerce_mismatched_client_reference_1',
        status: 'complete',
        payment_status: 'paid',
        mode: 'payment',
        amount_total: 2500,
        currency: 'usd',
        client_reference_id: 'acp_other_checkout_session',
        metadata: { [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: created.session.id },
        created: 1_777_500_203,
      },
    },
  })
  const response = await postSignedStripeWebhook(env, payload)
  if (!response.ok) throw new Error(`expected mismatched-client-reference Stripe webhook to be acknowledged, received ${response.status}: ${await response.text()}`)
  const sessionRow = env.DB.agenticCommerceSessions.get(created.session.id)
  if (sessionRow?.status !== 'open' || sessionRow.completed_at) {
    throw new Error(`expected mismatched Stripe client_reference_id to avoid ACP settlement, got ${JSON.stringify(sessionRow)}`)
  }
  const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_commerce_mismatched_client_reference_1')
  if (stripeRow?.payment_status !== 'paid' || !stripeRow.completed_at) {
    throw new Error(`expected Stripe audit row to persist paid status even when ACP settlement is skipped, got ${JSON.stringify(stripeRow)}`)
  }
  if (env.DB.agenticCommerceProofs.size !== 0) {
    throw new Error(`expected mismatched Stripe client_reference_id to avoid proof writes, got ${JSON.stringify(Array.from(env.DB.agenticCommerceProofs.values()))}`)
  }
}
