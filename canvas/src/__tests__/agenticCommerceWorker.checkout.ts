import {
  AGENTIC_COMMERCE_ROUTE_PATHS,
  AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY,
} from 'grph-shared/payments/agenticCommerceSsot'
import {
  STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID,
  STRIPE_CHECKOUT_METADATA_EXPECTED_AMOUNT_TOTAL,
  STRIPE_CHECKOUT_METADATA_EXPECTED_CURRENCY,
  STRIPE_CHECKOUT_METADATA_WORKSPACE_ID,
  STRIPE_CHECKOUT_SESSION_ID_TOKEN,
} from 'grph-shared/payments/stripePaymentSsot'
import {
  createCheckoutSession,
  createCommerceEnv,
  createHostedStripeAcpSessionForTest,
  worker,
} from './agenticCommerceWorker.helpers'

export async function testAgenticCommerceCheckoutSessionCanCreateHostedStripeCheckoutHandoff() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = []
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ url: String(url), init })
      const params = new URLSearchParams(String(init?.body || ''))
      const acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
      return new Response(JSON.stringify({
        id: 'cs_agentic_hosted_1',
        url: 'https://checkout.stripe.com/c/pay/agentic_hosted_1',
        status: 'open',
        payment_status: 'unpaid',
        mode: 'payment',
        amount_total: 2500,
        currency: 'usd',
        client_reference_id: acpSessionId,
        metadata: {
          [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
          [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic',
        },
        created: 1_777_500_000,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const response = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
        method: 'POST',
        headers: {
          origin: 'https://commerce.example',
          'content-type': 'application/json',
          'idempotency-key': 'hosted-stripe-idempotency-1',
        },
        body: JSON.stringify({
          amount_total: 2500,
          currency: 'usd',
          buyer: { email: 'buyer@example.com' },
          [AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY]: {
            success_url: 'https://commerce.example/agentic-graph?stripeCheckout=success',
            cancel_url: 'https://commerce.example/agentic-graph?stripeCheckout=cancel',
            workspace_id: 'workspace-agentic',
          },
        }),
      }),
      env as never,
    )
    if (!response.ok) throw new Error(`expected hosted Stripe ACP session response ok, received ${response.status}: ${await response.text()}`)
    const body = await response.json() as {
      session?: {
        id?: string
        status?: string
        stripe_checkout?: { id?: string; url?: string; payment_status?: string }
      }
    }
    const session = body.session
    const sessionId = String(session?.id || '')
    if (!session || session.status !== 'open' || session.stripe_checkout?.id !== 'cs_agentic_hosted_1') {
      throw new Error(`expected ACP session response with hosted Stripe checkout, got ${JSON.stringify(body)}`)
    }
    if (!String(session.stripe_checkout.url || '').includes('checkout.stripe.com')) {
      throw new Error(`expected hosted Checkout url, got ${JSON.stringify(session.stripe_checkout)}`)
    }
    const params = new URLSearchParams(String(fetchCalls[0]?.init?.body || ''))
    if (params.get('client_reference_id') !== sessionId) {
      throw new Error(`expected ACP session id to own Stripe client_reference_id, got ${params.toString()}`)
    }
    const headers = new Headers(fetchCalls[0]?.init?.headers)
    if (headers.get('Idempotency-Key') !== sessionId) {
      throw new Error(`expected ACP session id to own Stripe Idempotency-Key, got ${headers.get('Idempotency-Key')}`)
    }
    if (params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) !== sessionId) {
      throw new Error(`expected Stripe Checkout metadata to include ACP session id, got ${params.toString()}`)
    }
    if (params.get(`metadata[${STRIPE_CHECKOUT_METADATA_WORKSPACE_ID}]`) !== 'workspace-agentic') {
      throw new Error(`expected Stripe Checkout metadata to include workspace id, got ${params.toString()}`)
    }
    if (
      params.get(`metadata[${STRIPE_CHECKOUT_METADATA_EXPECTED_AMOUNT_TOTAL}]`) !== '2500'
      || params.get(`metadata[${STRIPE_CHECKOUT_METADATA_EXPECTED_CURRENCY}]`) !== 'usd'
    ) {
      throw new Error(`expected Stripe Checkout metadata to include ACP expected total, got ${params.toString()}`)
    }
    if (!String(params.get('success_url') || '').includes(STRIPE_CHECKOUT_SESSION_ID_TOKEN)) {
      throw new Error(`expected hosted checkout success_url to preserve Stripe Session id, got ${params.toString()}`)
    }
    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_hosted_1')
    if (stripeRow?.workspace_id !== 'workspace-agentic' || !String(stripeRow.metadata_json || '').includes(sessionId)) {
      throw new Error(`expected hosted Stripe Checkout row with ACP metadata, got ${JSON.stringify(stripeRow)}`)
    }
    const traceTypes = Array.from(env.DB.agenticCommerceTraceEvents.values()).map(row => row.event_type)
    if (!traceTypes.includes('agentic-graph.commerce.stripe_checkout_session')) {
      throw new Error(`expected hosted Stripe checkout trace event, got ${JSON.stringify(traceTypes)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceHostedStripeCheckoutExpiresWhenAcpPersistenceFails() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  const originalPrepare = env.DB.prepare.bind(env.DB)
  env.DB.prepare = ((sql: string) => {
    if (String(sql || '').toLowerCase().includes('insert into agentic_commerce_sessions')) {
      const statement = {
        bind: () => statement,
        run: async () => { throw new Error('injected ACP session persistence failure') },
        all: async () => ({ results: [] }),
      }
      return statement
    }
    return originalPrepare(sql)
  }) as typeof env.DB.prepare
  const fetchTargets: string[] = []
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      fetchTargets.push(target)
      if (target === 'https://api.stripe.com/v1/checkout/sessions') {
        const params = new URLSearchParams(String(init?.body || ''))
        const acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
        return new Response(JSON.stringify({
          id: 'cs_agentic_persistence_failure_1',
          url: 'https://checkout.stripe.com/c/pay/agentic_persistence_failure_1',
          status: 'open',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          client_reference_id: acpSessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-persistence-failure',
          },
          created: 1_777_500_000,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (target === 'https://api.stripe.com/v1/checkout/sessions/cs_agentic_persistence_failure_1/expire') {
        return new Response(JSON.stringify({
          id: 'cs_agentic_persistence_failure_1',
          status: 'expired',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 2500,
          currency: 'usd',
          metadata: { [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-persistence-failure' },
          created: 1_777_500_000,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      throw new Error(`unexpected Stripe fetch target ${target}`)
    }) as typeof fetch

    const response = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
        method: 'POST',
        headers: {
          origin: 'https://commerce.example',
          'content-type': 'application/json',
          'idempotency-key': 'hosted-stripe-persistence-failure-1',
        },
        body: JSON.stringify({
          amount_total: 2500,
          currency: 'usd',
          buyer: { email: 'buyer@example.com' },
          [AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY]: {
            success_url: 'https://commerce.example/agentic-graph?stripeCheckout=success',
            cancel_url: 'https://commerce.example/agentic-graph?stripeCheckout=cancel',
            workspace_id: 'workspace-agentic-persistence-failure',
          },
        }),
      }),
      env as never,
    )

    const body = await response.json() as { error?: string }
    if (response.status !== 500 || !String(body.error || '').includes('Failed to persist ACP checkout session')) {
      throw new Error(`expected ACP persistence failure to fail closed, received ${response.status}: ${JSON.stringify(body)}`)
    }
    if (!String(body.error || '').includes('hosted Stripe Checkout Session was expired')) {
      throw new Error(`expected ACP persistence failure to report Stripe expiry cleanup, got ${JSON.stringify(body)}`)
    }
    if (!fetchTargets.includes('https://api.stripe.com/v1/checkout/sessions/cs_agentic_persistence_failure_1/expire')) {
      throw new Error(`expected hosted Stripe Session to be expired after ACP persistence failure, got ${JSON.stringify(fetchTargets)}`)
    }
    if (env.DB.agenticCommerceSessions.size !== 0 || env.DB.agenticCommerceTraceEvents.size !== 0) {
      throw new Error('expected failed ACP persistence to avoid ACP session and trace rows')
    }
    const stripeRow = env.DB.stripeCheckoutSessions.get('cs_agentic_persistence_failure_1')
    if (stripeRow?.status !== 'expired' || stripeRow.payment_status !== 'unpaid') {
      throw new Error(`expected Stripe audit row to refresh to expired after cleanup, got ${JSON.stringify(stripeRow)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceHostedStripeCheckoutExpiresMismatchedStripeTotal() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  const fetchTargets: string[] = []
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      fetchTargets.push(target)
      if (target === 'https://api.stripe.com/v1/checkout/sessions') {
        const params = new URLSearchParams(String(init?.body || ''))
        const acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
        return new Response(JSON.stringify({
          id: 'cs_agentic_mismatched_total_1',
          url: 'https://checkout.stripe.com/c/pay/agentic_mismatched_total_1',
          status: 'open',
          payment_status: 'unpaid',
          mode: 'payment',
          amount_total: 1200,
          currency: 'usd',
          client_reference_id: acpSessionId,
          metadata: {
            [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
            [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-mismatch',
          },
          created: 1_777_500_000,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (target === 'https://api.stripe.com/v1/checkout/sessions/cs_agentic_mismatched_total_1/expire') {
        return new Response(JSON.stringify({
          id: 'cs_agentic_mismatched_total_1',
          status: 'expired',
          payment_status: 'unpaid',
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      throw new Error(`unexpected Stripe fetch target ${target}`)
    }) as typeof fetch

    const response = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
        method: 'POST',
        headers: {
          origin: 'https://commerce.example',
          'content-type': 'application/json',
          'idempotency-key': 'hosted-stripe-mismatched-total-1',
        },
        body: JSON.stringify({
          amount_total: 2500,
          currency: 'usd',
          buyer: { email: 'buyer@example.com' },
          [AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY]: {
            success_url: 'https://commerce.example/agentic-graph?stripeCheckout=success',
            cancel_url: 'https://commerce.example/agentic-graph?stripeCheckout=cancel',
            workspace_id: 'workspace-agentic-mismatch',
          },
        }),
      }),
      env as never,
    )

    const body = await response.json() as { error?: string }
    if (response.status !== 409 || !String(body.error || '').includes('amount/currency')) {
      throw new Error(`expected mismatched Stripe total to fail closed, received ${response.status}: ${JSON.stringify(body)}`)
    }
    if (!fetchTargets.includes('https://api.stripe.com/v1/checkout/sessions/cs_agentic_mismatched_total_1/expire')) {
      throw new Error(`expected mismatched Stripe Session to be expired, got ${JSON.stringify(fetchTargets)}`)
    }
    if (env.DB.agenticCommerceSessions.size !== 0 || env.DB.stripeCheckoutSessions.size !== 0) {
      throw new Error('expected mismatched hosted Stripe handoff to avoid writing ACP or Stripe checkout rows')
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceHostedStripeCheckoutRejectsInlinePriceMismatchBeforeStripe() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_CURRENCY = 'usd'
  env.STRIPE_CHECKOUT_UNIT_AMOUNT = '1200'
  env.STRIPE_CHECKOUT_PRODUCT_NAME = 'agentic-graph ACP Checkout'
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => {
      throw new Error('inline ACP price mismatch must fail before Stripe API calls')
    }) as typeof fetch

    const response = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
        method: 'POST',
        headers: {
          origin: 'https://commerce.example',
          'content-type': 'application/json',
          'idempotency-key': 'hosted-stripe-inline-mismatch-1',
        },
        body: JSON.stringify({
          amount_total: 2500,
          currency: 'usd',
          buyer: { email: 'buyer@example.com' },
          [AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY]: {
            success_url: 'https://commerce.example/agentic-graph?stripeCheckout=success',
            cancel_url: 'https://commerce.example/agentic-graph?stripeCheckout=cancel',
            workspace_id: 'workspace-agentic-inline-mismatch',
          },
        }),
      }),
      env as never,
    )

    const body = await response.json() as { error?: string }
    if (response.status !== 422 || !String(body.error || '').includes('server-owned checkout price authority')) {
      throw new Error(`expected inline price mismatch to fail before Stripe, received ${response.status}: ${JSON.stringify(body)}`)
    }
    if (env.DB.agenticCommerceSessions.size !== 0 || env.DB.stripeCheckoutSessions.size !== 0) {
      throw new Error('expected inline mismatched hosted Stripe handoff to avoid writing ACP or Stripe checkout rows')
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceHostedStripeCheckoutRejectsCallerOwnedReturnUrls() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => {
      throw new Error('caller-owned ACP Stripe return URLs must fail before Stripe API calls')
    }) as typeof fetch

    const response = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}`, {
        method: 'POST',
        headers: {
          origin: 'https://attacker.example',
          'content-type': 'application/json',
          'idempotency-key': 'hosted-stripe-attacker-origin-1',
        },
        body: JSON.stringify({
          amount_total: 2500,
          currency: 'usd',
          buyer: { email: 'buyer@example.com' },
          [AGENTIC_COMMERCE_STRIPE_CHECKOUT_KEY]: {
            success_url: 'https://attacker.example/agentic-graph?stripeCheckout=success',
            cancel_url: 'https://attacker.example/agentic-graph?stripeCheckout=cancel',
            workspace_id: 'workspace-agentic',
          },
        }),
      }),
      env as never,
    )

    const body = await response.json() as { error?: string }
    if (response.status !== 400 || !String(body.error || '').includes('server return origin')) {
      throw new Error(`expected ACP caller-owned return URLs to fail closed, received ${response.status}: ${JSON.stringify(body)}`)
    }
    if (env.DB.agenticCommerceSessions.size !== 0) {
      throw new Error('expected rejected hosted Stripe ACP handoff to avoid writing an ACP session')
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceHostedStripeCheckoutRejectsDelegateTokenCompletion() {
  const env = createCommerceEnv()
  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_CHECKOUT_PRICE_ID = 'price_accept_payment'
  env.STRIPE_DELEGATE_PAYMENT_URL = 'https://stripe.example/delegate'
  const fetchTargets: string[] = []
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url)
      fetchTargets.push(target)
      if (target !== 'https://api.stripe.com/v1/checkout/sessions') {
        throw new Error(`hosted Stripe completion must not call delegate endpoint, got ${target}`)
      }
      const params = new URLSearchParams(String(init?.body || ''))
      const acpSessionId = String(params.get(`metadata[${STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID}]`) || '')
      return new Response(JSON.stringify({
        id: 'cs_agentic_hosted_no_delegate_1',
        url: 'https://checkout.stripe.com/c/pay/agentic_hosted_no_delegate_1',
        status: 'open',
        payment_status: 'unpaid',
        mode: 'payment',
        amount_total: 2500,
        currency: 'usd',
        client_reference_id: acpSessionId,
        metadata: {
          [STRIPE_CHECKOUT_METADATA_AGENTIC_COMMERCE_SESSION_ID]: acpSessionId,
          [STRIPE_CHECKOUT_METADATA_WORKSPACE_ID]: 'workspace-agentic-no-delegate',
        },
        created: 1_777_500_440,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const { sessionId } = await createHostedStripeAcpSessionForTest(env, {
      idempotencyKey: 'hosted-no-delegate-idempotency-1',
      workspaceId: 'workspace-agentic-no-delegate',
    })
    const completeResponse = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${sessionId}/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vault_token: 'vlt_must_not_bypass_hosted_checkout' }),
      }),
      env as never,
    )
    if (completeResponse.status !== 409) {
      throw new Error(`expected hosted Stripe ACP session to reject delegate completion, received ${completeResponse.status}: ${await completeResponse.text()}`)
    }
    const body = await completeResponse.json() as { error?: string }
    if (!String(body.error || '').includes('Hosted Stripe')) {
      throw new Error(`expected hosted Stripe ownership error, got ${JSON.stringify(body)}`)
    }
    const sessionRow = env.DB.agenticCommerceSessions.get(sessionId)
    if (sessionRow?.status !== 'open' || env.DB.agenticCommerceProofs.size !== 0) {
      throw new Error(`expected hosted Stripe ACP session to stay open without proof, got ${JSON.stringify(sessionRow)}`)
    }
    if (fetchTargets.some(target => target === 'https://stripe.example/delegate')) {
      throw new Error(`expected delegate endpoint not to be called, got ${JSON.stringify(fetchTargets)}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testAgenticCommerceTerminalFiatSessionsRejectDelegateCompletion() {
  const env = createCommerceEnv()
  const cancelled = await createCheckoutSession(env, { idempotencyKey: 'terminal-cancelled-idempotency-1' })
  const cancelResponse = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${cancelled.session.id}/cancel`, {
      method: 'POST',
    }),
    env as never,
  )
  if (!cancelResponse.ok) throw new Error(`expected cancel response ok, received ${cancelResponse.status}: ${await cancelResponse.text()}`)
  const cancelledComplete = await worker.fetch(
    new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${cancelled.session.id}/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vault_token: 'vlt_after_cancel' }),
    }),
    env as never,
  )
  if (cancelledComplete.status !== 409) {
    throw new Error(`expected cancelled ACP session to reject completion, received ${cancelledComplete.status}: ${await cancelledComplete.text()}`)
  }

  env.STRIPE_RESTRICTED_KEY = 'rk_'
  env.STRIPE_DELEGATE_PAYMENT_URL = 'https://stripe.example/delegate'
  const originalFetch = globalThis.fetch
  let delegateCalls = 0
  try {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = url instanceof Request ? url.url : String(url)
      if (target !== 'https://stripe.example/delegate') throw new Error(`unexpected fetch target ${target}`)
      delegateCalls += 1
      return new Response(JSON.stringify({ error: 'declined' }), {
        status: 402,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch

    const failed = await createCheckoutSession(env, { idempotencyKey: 'terminal-failed-idempotency-1' })
    const failedAttempt = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${failed.session.id}/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vault_token: 'vlt_declined' }),
      }),
      env as never,
    )
    if (failedAttempt.status !== 422) {
      throw new Error(`expected delegate payment failure to mark session failed, received ${failedAttempt.status}: ${await failedAttempt.text()}`)
    }
    const failedCancel = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${failed.session.id}/cancel`, {
        method: 'POST',
      }),
      env as never,
    )
    if (failedCancel.status !== 409) {
      throw new Error(`expected payment_failed ACP session to reject cancellation, received ${failedCancel.status}: ${await failedCancel.text()}`)
    }
    const retry = await worker.fetch(
      new Request(`https://commerce.example${AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions}/${failed.session.id}/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vault_token: 'vlt_retry_after_failed_terminal' }),
      }),
      env as never,
    )
    if (retry.status !== 409) {
      throw new Error(`expected payment_failed ACP session to reject completion retry, received ${retry.status}: ${await retry.text()}`)
    }
    if (delegateCalls !== 1) {
      throw new Error(`expected terminal retry to avoid delegate payment call, got ${delegateCalls}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }

  if (env.DB.agenticCommerceProofs.size !== 0) {
    throw new Error(`expected terminal rejected completions to avoid proof writes, got ${JSON.stringify(Array.from(env.DB.agenticCommerceProofs.values()))}`)
  }
}
