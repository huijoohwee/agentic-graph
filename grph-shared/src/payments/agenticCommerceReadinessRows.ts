import { STRIPE_PAYMENT_ROUTE_PATHS } from './stripePaymentSsot.js'
import { buildAgenticCommerceSemanticKey } from './agenticCommerceSemanticKey.js'
import { AGENTIC_COMMERCE_SOLANA_PAY_SETTLE_PATH } from './agenticCommerceSolanaPaySsot.js'

export const AGENTIC_COMMERCE_API_VERSION = '2026-01-30'

export const AGENTIC_COMMERCE_ROUTE_PATHS = {
  acpDiscovery: '/.well-known/acp.json',
  acpConfig: '/.well-known/acp-config',
  ucpProfile: '/.well-known/ucp',
  mppOpenApi: '/openapi.json',
  x402ApiRoot: '/api',
  x402ApiV1: '/api/v1',
  checkoutSessions: '/checkout/sessions',
  x402PaymentRequired: '/api/payments/commerce/x402',
  commerceWebhook: '/api/payments/commerce/webhook',
  commerceProofArtifact: '/api/payments/commerce/harness-proof.json',
  commerceTraceArtifact: '/api/payments/commerce/trace.jsonl',
  openboxIngest: '/api/payments/commerce/openbox/ingest',
  web3Settle: '/api/payments/commerce/web3/settle',
  solanaPaySettle: AGENTIC_COMMERCE_SOLANA_PAY_SETTLE_PATH,
} as const

export type AgenticCommerceMainPanelReadinessRow = {
  id: string
  label: string
  value: string
  path: string | null
  semanticKey: string
}

export type AgenticCommerceMainPanelReadinessSection = {
  id: string
  title: string
  rows: AgenticCommerceMainPanelReadinessRow[]
}

export type AgenticCommerceMainPanelReadiness = {
  surface: 'mainpanel-commerce'
  semanticKey: string
  sections: AgenticCommerceMainPanelReadinessSection[]
  routePaths: string[]
  routeCount: number
  signals: string[]
}

const buildAgenticCommerceMainPanelReadinessRow = (
  sectionId: string,
  id: string,
  label: string,
  value: string,
  path: string | null = value.startsWith('/') ? value : null,
): AgenticCommerceMainPanelReadinessRow => ({
  id,
  label,
  value,
  path,
  semanticKey: buildAgenticCommerceSemanticKey('mainpanel-commerce-readiness-row', [
    sectionId,
    id,
    label,
    value,
    path || '',
  ]),
})

const buildAgenticCommerceMainPanelReadinessSection = (
  id: string,
  title: string,
  rows: AgenticCommerceMainPanelReadinessRow[],
): AgenticCommerceMainPanelReadinessSection => ({
  id,
  title,
  rows,
})

export const buildAgenticCommerceMainPanelReadiness = (): AgenticCommerceMainPanelReadiness => {
  const sections = [
    buildAgenticCommerceMainPanelReadinessSection('overview', 'Overview', [
      buildAgenticCommerceMainPanelReadinessRow(
        'overview',
        'acp-discovery',
        'ACP discovery',
        `GET ${AGENTIC_COMMERCE_ROUTE_PATHS.acpDiscovery}`,
        AGENTIC_COMMERCE_ROUTE_PATHS.acpDiscovery,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'overview',
        'acp-config',
        'ACP config',
        `GET ${AGENTIC_COMMERCE_ROUTE_PATHS.acpConfig}`,
        AGENTIC_COMMERCE_ROUTE_PATHS.acpConfig,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'overview',
        'api-version',
        'API version',
        AGENTIC_COMMERCE_API_VERSION,
        null,
      ),
    ]),
    buildAgenticCommerceMainPanelReadinessSection('discovery', 'Discovery', [
      buildAgenticCommerceMainPanelReadinessRow(
        'discovery',
        'ucp-profile',
        'UCP profile',
        AGENTIC_COMMERCE_ROUTE_PATHS.ucpProfile,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'discovery',
        'mpp-openapi',
        'MPP OpenAPI',
        AGENTIC_COMMERCE_ROUTE_PATHS.mppOpenApi,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'discovery',
        'x402-payment-required',
        'x402 payment required',
        AGENTIC_COMMERCE_ROUTE_PATHS.x402PaymentRequired,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'discovery',
        'x402-api-root',
        'x402 API root',
        AGENTIC_COMMERCE_ROUTE_PATHS.x402ApiRoot,
      ),
    ]),
    buildAgenticCommerceMainPanelReadinessSection('sessions', 'Sessions', [
      buildAgenticCommerceMainPanelReadinessRow(
        'sessions',
        'checkout-sessions',
        'Checkout sessions',
        AGENTIC_COMMERCE_ROUTE_PATHS.checkoutSessions,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'sessions',
        'stripe-webhook',
        'Stripe webhook',
        STRIPE_PAYMENT_ROUTE_PATHS.webhook,
      ),
    ]),
    buildAgenticCommerceMainPanelReadinessSection('web3', 'Web3', [
      buildAgenticCommerceMainPanelReadinessRow('web3', 'settle', 'Settle', AGENTIC_COMMERCE_ROUTE_PATHS.web3Settle),
      buildAgenticCommerceMainPanelReadinessRow('web3', 'solana-pay-settle', 'Solana Pay settle', AGENTIC_COMMERCE_ROUTE_PATHS.solanaPaySettle),
      buildAgenticCommerceMainPanelReadinessRow('web3', 'signals', 'Signals', 'Base RPC + Solana RPC confirmation', null),
    ]),
    buildAgenticCommerceMainPanelReadinessSection('governance', 'Governance', [
      buildAgenticCommerceMainPanelReadinessRow(
        'governance',
        'openbox-ingest',
        'OpenBOX ingest',
        AGENTIC_COMMERCE_ROUTE_PATHS.openboxIngest,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'governance',
        'risk-source',
        'Risk source',
        'OpenBOX risk signal',
        null,
      ),
    ]),
    buildAgenticCommerceMainPanelReadinessSection('proofs', 'Proofs', [
      buildAgenticCommerceMainPanelReadinessRow(
        'proofs',
        'harness-proof',
        'Harness proof',
        AGENTIC_COMMERCE_ROUTE_PATHS.commerceProofArtifact,
      ),
      buildAgenticCommerceMainPanelReadinessRow(
        'proofs',
        'trace-artifact',
        'Trace artifact',
        AGENTIC_COMMERCE_ROUTE_PATHS.commerceTraceArtifact,
      ),
    ]),
  ]
  const rows = sections.flatMap(section => section.rows)
  const routePaths = rows
    .map(row => row.path || '')
    .filter(path => path.length > 0)
  const signals = rows
    .filter(row => !row.path)
    .map(row => `${row.label}: ${row.value}`)

  return {
    surface: 'mainpanel-commerce',
    semanticKey: buildAgenticCommerceSemanticKey('mainpanel-commerce-readiness', [
      AGENTIC_COMMERCE_API_VERSION,
      ...rows.map(row => row.semanticKey),
    ]),
    sections,
    routePaths,
    routeCount: routePaths.length,
    signals,
  }
}

export const AGENTIC_COMMERCE_MAIN_PANEL_READINESS: AgenticCommerceMainPanelReadiness =
  buildAgenticCommerceMainPanelReadiness()
