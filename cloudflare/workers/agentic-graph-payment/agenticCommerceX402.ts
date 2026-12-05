import {
  AGENTIC_COMMERCE_API_VERSION,
  AGENTIC_COMMERCE_ROUTE_PATHS,
  AGENTIC_COMMERCE_X402_ASSET_PATTERN,
  AGENTIC_COMMERCE_X402_CANONICAL_AMOUNT_PATTERN,
  AGENTIC_COMMERCE_X402_NETWORK_PATTERN,
  AGENTIC_COMMERCE_X402_ROUTE_PATHS,
  isAgenticCommerceValidX402PayToAddress,
  readAgenticCommerceX402Amount,
  readAgenticCommerceX402Asset,
  readAgenticCommerceX402FacilitatorUrl,
  readAgenticCommerceX402Network,
  readAgenticCommerceX402PayToAddress,
  type AgenticCommerceEnvLike,
} from '../../../grph-shared/src/payments/agenticCommerceSsot'
import {
  PAYMENT_SIGNATURE_HEADER_CHARS,
  boundedFetchJson,
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
  isPlainRecord,
  parsePaymentPayload,
  type FetchLike,
  type Network,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
  type SettleResponse,
} from './agenticCommerceX402Wire'

type HeadersRecord = Record<string, string>

const EXPOSED_X402_HEADERS = 'payment-required, payment-response, x-payment-response, x-a2a-extensions'
const FACILITATOR_TIMEOUT_MS = 15_000
const FACILITATOR_MAX_BYTES = 480_000

const mergeExposedHeaders = (existing: string | null): string => {
  const values = new Set(
    String(existing || '')
      .split(',')
      .map(entry => entry.trim().toLowerCase())
      .filter(Boolean),
  )
  for (const required of EXPOSED_X402_HEADERS.split(',').map(entry => entry.trim())) {
    values.add(required)
  }
  return [...values].join(', ')
}

const jsonResponse = (
  status: number,
  body: unknown,
  corsHeaders: HeadersRecord,
  extraHeaders: HeadersRecord = {},
): Response => {
  const headers = new Headers()
  headers.set('content-type', 'application/json; charset=utf-8')
  headers.set('cache-control', 'no-store')
  for (const [key, value] of Object.entries(corsHeaders)) headers.set(key, value)
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value)
  headers.set('access-control-expose-headers', mergeExposedHeaders(headers.get('access-control-expose-headers')))
  return new Response(JSON.stringify(body), { status, headers })
}

const readX402Config = (request: Request, env: AgenticCommerceEnvLike) => {
  const url = new URL(request.url)
  const pathname = AGENTIC_COMMERCE_X402_ROUTE_PATHS.includes(url.pathname as never)
    ? url.pathname
    : AGENTIC_COMMERCE_ROUTE_PATHS.x402PaymentRequired
  const resourceUrl = `${url.origin}${pathname}`
  const payTo = readAgenticCommerceX402PayToAddress(env)
  const network = readAgenticCommerceX402Network(env)
  const asset = readAgenticCommerceX402Asset(env)
  const amount = readAgenticCommerceX402Amount(env)
  const facilitatorUrl = readAgenticCommerceX402FacilitatorUrl(env)
  return {
    amount,
    asset,
    facilitatorUrl,
    network,
    pathname,
    payTo,
    resourceUrl,
  }
}

const buildRoutePaymentRequired = (config: {
  amount: string
  asset: string
  facilitatorUrl: string | null
  network: Network
  payTo: string
  resourceUrl: string
}): { paymentRequired: PaymentRequired; requirements: PaymentRequirements } => {
  const requirements: PaymentRequirements = {
    scheme: 'exact',
    network: config.network,
    amount: config.amount,
    asset: config.asset,
    payTo: config.payTo,
    maxTimeoutSeconds: 300,
    extra: {
      version: '2',
      resourceUrl: config.resourceUrl,
      ...(config.facilitatorUrl ? { facilitatorUrl: config.facilitatorUrl } : {}),
    },
  }
  const paymentRequired: PaymentRequired = {
    x402Version: 2,
    error: 'Payment required',
    resource: {
      url: config.resourceUrl,
      description: 'agentic-graph commerce paid-resource readiness probe',
      mimeType: 'application/json',
    },
    accepts: [requirements],
  }
  return { paymentRequired, requirements }
}

const challengeResponse = (
  paymentRequired: PaymentRequired,
  corsHeaders: HeadersRecord,
): Response => jsonResponse(402, paymentRequired, corsHeaders, {
  'payment-required': encodePaymentRequiredHeader(paymentRequired),
})

const matchesSixTuple = (
  payload: PaymentPayload,
  requirements: PaymentRequirements,
  resourceUrl: string,
): boolean => {
  const accepted = payload.accepted
  if (
    accepted.scheme !== requirements.scheme
    || accepted.network !== requirements.network
    || accepted.asset !== requirements.asset
    || accepted.payTo !== requirements.payTo
    || accepted.amount !== requirements.amount
  ) {
    return false
  }
  if (payload.resource && payload.resource.url !== resourceUrl) return false
  return true
}

export const handleAgenticCommerceX402Route = async (
  request: Request,
  env: AgenticCommerceEnvLike,
  corsHeaders: HeadersRecord,
  options: { fetchFn?: FetchLike } = {},
): Promise<Response> => {
  const config = readX402Config(request, env)
  if (!config.payTo || !isAgenticCommerceValidX402PayToAddress(config.payTo)) {
    return jsonResponse(503, {
      ok: false,
      apiVersion: AGENTIC_COMMERCE_API_VERSION,
      code: 'x402_payee_unconfigured',
    }, corsHeaders)
  }
  if (
    !config.network || !AGENTIC_COMMERCE_X402_NETWORK_PATTERN.test(config.network)
    || !config.asset || !AGENTIC_COMMERCE_X402_ASSET_PATTERN.test(config.asset)
    || !config.amount || !AGENTIC_COMMERCE_X402_CANONICAL_AMOUNT_PATTERN.test(config.amount)
  ) {
    return jsonResponse(503, {
      ok: false,
      apiVersion: AGENTIC_COMMERCE_API_VERSION,
      code: 'x402_unconfigured',
    }, corsHeaders)
  }

  const { paymentRequired, requirements } = buildRoutePaymentRequired({
    amount: config.amount,
    asset: config.asset,
    facilitatorUrl: config.facilitatorUrl,
    network: config.network as Network,
    payTo: config.payTo,
    resourceUrl: config.resourceUrl,
  })

  const signatureHeader = request.headers.get('payment-signature')
    ?? request.headers.get('x-payment')
  if (!signatureHeader) {
    return challengeResponse(paymentRequired, corsHeaders)
  }
  if (signatureHeader.length > PAYMENT_SIGNATURE_HEADER_CHARS) {
    return challengeResponse(paymentRequired, corsHeaders)
  }

  let paymentPayload: PaymentPayload
  try {
    const parsed = parsePaymentPayload(decodePaymentSignatureHeader(signatureHeader))
    if (!parsed.success) return challengeResponse(paymentRequired, corsHeaders)
    paymentPayload = parsed.data
  } catch {
    return challengeResponse(paymentRequired, corsHeaders)
  }

  if (!matchesSixTuple(paymentPayload, requirements, config.resourceUrl)) {
    return challengeResponse(paymentRequired, corsHeaders)
  }
  if (!config.facilitatorUrl) {
    return jsonResponse(503, {
      ok: false,
      apiVersion: AGENTIC_COMMERCE_API_VERSION,
      code: 'x402_facilitator_unconfigured',
    }, corsHeaders)
  }

  const fetchFn = options.fetchFn ?? fetch
  const facilitatorBody = JSON.stringify({
    x402Version: paymentPayload.x402Version,
    paymentPayload,
    paymentRequirements: requirements,
  })
  const verifyResult = await boundedFetchJson(
    `${config.facilitatorUrl}/verify`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: facilitatorBody,
    },
    FACILITATOR_TIMEOUT_MS,
    FACILITATOR_MAX_BYTES,
    fetchFn,
  )
  if (!verifyResult || !isPlainRecord(verifyResult.body) || typeof verifyResult.body.isValid !== 'boolean') {
    return jsonResponse(503, {
      ok: false,
      apiVersion: AGENTIC_COMMERCE_API_VERSION,
      code: 'x402_facilitator_unavailable',
    }, corsHeaders)
  }
  if (!verifyResult.response.ok) {
    return verifyResult.response.status >= 500 || verifyResult.response.status === 408 || verifyResult.response.status === 429
      ? jsonResponse(503, {
          ok: false,
          apiVersion: AGENTIC_COMMERCE_API_VERSION,
          code: 'x402_facilitator_unavailable',
        }, corsHeaders)
      : challengeResponse(paymentRequired, corsHeaders)
  }
  if (verifyResult.body.isValid !== true) {
    return challengeResponse(paymentRequired, corsHeaders)
  }

  const settleResult = await boundedFetchJson(
    `${config.facilitatorUrl}/settle`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: facilitatorBody,
    },
    FACILITATOR_TIMEOUT_MS,
    FACILITATOR_MAX_BYTES,
    fetchFn,
  )
  if (!settleResult || !settleResult.response.ok || !isPlainRecord(settleResult.body)) {
    return jsonResponse(503, {
      ok: false,
      apiVersion: AGENTIC_COMMERCE_API_VERSION,
      code: 'x402_settlement_unknown',
    }, corsHeaders)
  }
  if (
    settleResult.body.success !== true
    || typeof settleResult.body.transaction !== 'string'
    || !settleResult.body.transaction.trim()
    || settleResult.body.network !== requirements.network
  ) {
    return settleResult.body.success === false && settleResult.body.settlementAttempted === false
      ? challengeResponse(paymentRequired, corsHeaders)
      : jsonResponse(503, {
          ok: false,
          apiVersion: AGENTIC_COMMERCE_API_VERSION,
          code: 'x402_settlement_unknown',
        }, corsHeaders)
  }

  const settlement: SettleResponse = {
    success: true,
    transaction: settleResult.body.transaction,
    network: requirements.network,
    amount: requirements.amount,
    ...(typeof settleResult.body.payer === 'string' && settleResult.body.payer ? { payer: settleResult.body.payer } : {}),
  }
  const encodedSettlement = encodePaymentResponseHeader(settlement)
  return jsonResponse(200, {
    ok: true,
    apiVersion: AGENTIC_COMMERCE_API_VERSION,
    protocol: 'x402',
    resource: config.resourceUrl,
    settlement,
  }, corsHeaders, {
    'payment-response': encodedSettlement,
    'x-payment-response': encodedSettlement,
  })
}
