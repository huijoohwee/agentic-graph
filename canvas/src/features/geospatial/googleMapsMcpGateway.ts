import { discoverProviderProfiles } from 'agentic-gateway/provider-profiles'
import * as gatewayProviderProfiles from 'agentic-gateway/provider-profiles'
import {
  GOOGLE_MAPS_MCP_CLOUD_SERVICE,
  GOOGLE_MAPS_MCP_OAUTH_SCOPE,
  GOOGLE_MAPS_MCP_PROVIDER_ID,
  GOOGLE_MAPS_MCP_REMOTE_URL,
  validateGoogleMapsMcpToolCall,
  type GoogleMapsMcpSkuTier,
  type GoogleMapsMcpToolName,
} from '@/features/integrations/googleMapsMcpSsot'

export const GOOGLE_MAPS_GATEWAY_PROFILE_ID = 'geo/google-maps-mcp'
export const GOOGLE_MAPS_HOST_FACT_ZERO_COST_CAP = 'zero-cost-cap'
export const GOOGLE_MAPS_HOST_FACT_API_KEY = 'google-maps-api-key'
export const GOOGLE_MAPS_HOST_FACT_OAUTH = 'google-maps-oauth'

export type GoogleMapsAuthMode = 'api-key' | 'oauth-bearer'

export type GoogleMapsReservationEffect = Readonly<{
  provider: string
  scope: string
  endpoint: string
  tool: string
  skuTier?: GoogleMapsMcpSkuTier
  argumentsJson: string
}>

export type GoogleMapsReservationGrant = Readonly<{
  effect: GoogleMapsReservationEffect
  freeTier: boolean
  providerHardCapUsd: number
  reservedCalls: number
  expiresAt: number
  apiKey?: string
  bearerToken?: string
  oauthScope?: string
  userProject?: string
  allowProSku?: boolean
}>

export type HostedMcpGatewayClient = Readonly<{
  callTool: (req: Record<string, unknown>, opts?: { signal?: AbortSignal }) => Promise<unknown>
}>

export type CreateHostedMcpGatewayFn = (
  bindings: ReadonlyArray<Record<string, unknown>>,
  opts?: Readonly<{ fetchImpl?: typeof globalThis.fetch }>,
) => Promise<HostedMcpGatewayClient>

type GatewayProviderProfilesModule = Readonly<{
  discoverProviderProfiles: typeof discoverProviderProfiles
  createHostedMcpGateway?: CreateHostedMcpGatewayFn
}>

export type GoogleMapsGatewayHostConfig = Readonly<{
  projectId?: string
  userProject?: string
  authMode?: GoogleMapsAuthMode
  allowProSku?: boolean
  reserve: (effect: GoogleMapsReservationEffect) => Promise<GoogleMapsReservationGrant>
  fetchImpl?: typeof globalThis.fetch
  nowMs?: () => number
  gatewayOverrides?: Readonly<{
    discoverProviderProfiles?: typeof discoverProviderProfiles
    createHostedMcpGateway?: CreateHostedMcpGatewayFn
  }>
}>

export type GoogleMapsDiscoveredRoute = Readonly<{
  route: string
  available: boolean
  missing: readonly string[]
}>

export type GoogleMapsGatewayDiscoveryResult = Readonly<{
  profilePresentInPinnedGateway: boolean
  routes: readonly GoogleMapsDiscoveredRoute[]
  availableRoutes: readonly string[]
  status: 'ready' | 'missing_host_facts' | 'provider_profile_pending_release'
}>

export type GoogleMapsGatewayCallOutcome =
  | Readonly<{
      ok: true
      tool: GoogleMapsMcpToolName
      skuTier: GoogleMapsMcpSkuTier
      result: unknown
    }>
  | Readonly<{
      ok: false
      code: 'provider_profile_pending_release'
      tool: GoogleMapsMcpToolName
      skuTier: GoogleMapsMcpSkuTier
      message: string
    }>

const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
const BEARER_TOKEN_PATTERN = /^[A-Za-z0-9._~+/-]+=*$/
const API_KEY_PATTERN = /^[A-Za-z0-9._-]{8,256}$/

const failGateway = (code: string, message: string): never => {
  throw Object.assign(new Error(`${code}: ${message}`), { code })
}

const assertProjectId = (value: string, label: string): string => {
  if (!PROJECT_ID_PATTERN.test(value) || value.trim() !== value) {
    failGateway('MCP_PROJECT_REQUIRED', `${label} must be a valid Google Cloud project ID`)
  }
  return value
}

export function assertGoogleMapsZeroCostGrant(
  effect: GoogleMapsReservationEffect,
  grant: GoogleMapsReservationGrant,
  options: {
    authMode?: GoogleMapsAuthMode
    userProject?: string
    skuTier: GoogleMapsMcpSkuTier
    nowMs?: () => number
  },
): GoogleMapsReservationGrant {
  if (
    !grant
    || grant.effect !== effect
    || grant.freeTier !== true
    || grant.providerHardCapUsd !== 0
    || grant.reservedCalls !== 1
  ) {
    failGateway(
      'MCP_ZERO_COST_RESERVATION_REQUIRED',
      'Host reservation must bind exact effect with freeTier=true, providerHardCapUsd=0, and reservedCalls=1',
    )
  }
  const now = (options.nowMs ?? Date.now)()
  if (!Number.isSafeInteger(grant.expiresAt) || grant.expiresAt - now <= 0) {
    failGateway('MCP_RESERVATION_EXPIRED', 'Host reservation grant is missing or expired')
  }
  if (options.skuTier === 'pro' && grant.allowProSku === false) {
    failGateway('MCP_PRO_SKU_UNAPPROVED', 'Grant explicitly disallows Maps Grounding Pro SKU')
  }

  const hasApiKey = typeof grant.apiKey !== 'undefined'
  const hasBearer = typeof grant.bearerToken !== 'undefined'
  if (hasApiKey && hasBearer) {
    failGateway('MCP_AMBIGUOUS_CREDENTIALS', 'Grant must not supply both apiKey and bearerToken')
  }
  if (!hasApiKey && !hasBearer) {
    failGateway('MCP_CREDENTIAL_REQUIRED', 'Grant must supply exactly one of apiKey or bearerToken')
  }

  if (hasApiKey) {
    if (options.authMode === 'oauth-bearer') {
      failGateway('MCP_CREDENTIAL_MISMATCH', 'apiKey grant conflicts with oauth-bearer authMode')
    }
    if (typeof grant.oauthScope !== 'undefined') {
      failGateway('MCP_AMBIGUOUS_CREDENTIALS', 'oauthScope cannot accompany an apiKey grant')
    }
    if (typeof grant.apiKey !== 'string' || !API_KEY_PATTERN.test(grant.apiKey) || grant.apiKey.includes('?key=')) {
      failGateway('MCP_API_KEY_REQUIRED', 'Invalid X-Goog-Api-Key grant format')
    }
  } else {
    if (options.authMode === 'api-key') {
      failGateway('MCP_CREDENTIAL_MISMATCH', 'bearerToken grant conflicts with api-key authMode')
    }
    if (typeof grant.bearerToken !== 'string' || !BEARER_TOKEN_PATTERN.test(grant.bearerToken)) {
      failGateway('MCP_BEARER_REQUIRED', 'Invalid OAuth 2.0 Bearer token grant format')
    }
    if (typeof grant.oauthScope !== 'undefined' && grant.oauthScope !== GOOGLE_MAPS_MCP_OAUTH_SCOPE) {
      failGateway('MCP_INVALID_OAUTH_SCOPE', `OAuth scope must equal ${GOOGLE_MAPS_MCP_OAUTH_SCOPE}`)
    }
  }

  if (typeof grant.userProject !== 'undefined') {
    const validatedProject = assertProjectId(grant.userProject, 'grant.userProject')
    if (options.userProject && options.userProject !== validatedProject) {
      failGateway('MCP_SCOPE_CONFLICT', 'grant.userProject conflicts with binding userProject')
    }
  }

  return grant
}

export function discoverGoogleMapsMcpProfile(
  hostFacts: readonly string[],
  overrides?: Readonly<{ discoverProviderProfiles?: typeof discoverProviderProfiles }>,
): GoogleMapsGatewayDiscoveryResult {
  const discover = overrides?.discoverProviderProfiles ?? discoverProviderProfiles
  const discovered = discover([...hostFacts])
  const entry = discovered.find(
    (item: { manifest?: { id?: string }; routes?: Array<{ route: string; available: boolean; missing?: string[] } | string> }) =>
      item?.manifest?.id === GOOGLE_MAPS_GATEWAY_PROFILE_ID,
  )
  if (!entry) {
    return Object.freeze({
      profilePresentInPinnedGateway: false,
      routes: Object.freeze([]),
      availableRoutes: Object.freeze([]),
      status: 'provider_profile_pending_release',
    })
  }
  const normalizedRoutes: GoogleMapsDiscoveredRoute[] = (entry.routes ?? []).map(
    (r: { route: string; available: boolean; missing?: string[] } | string) =>
      typeof r === 'string'
        ? Object.freeze({ route: r, available: true, missing: Object.freeze([]) })
        : Object.freeze({
            route: String(r.route),
            available: Boolean(r.available),
            missing: Object.freeze([...(r.missing ?? [])]),
          }),
  )
  const availableRoutes = normalizedRoutes.filter(r => r.available).map(r => r.route)
  return Object.freeze({
    profilePresentInPinnedGateway: true,
    routes: Object.freeze(normalizedRoutes),
    availableRoutes: Object.freeze(availableRoutes),
    status: availableRoutes.length > 0 ? 'ready' : 'missing_host_facts',
  })
}

export async function callGoogleMapsMcpViaGateway(
  host: GoogleMapsGatewayHostConfig,
  request: Readonly<{
    tool: string
    arguments?: Record<string, unknown>
    signal?: AbortSignal
    referenceLocalDateTime?: { year: number; month: number; day: number; hour?: number }
  }>,
): Promise<GoogleMapsGatewayCallOutcome> {
  if (!host || typeof host.reserve !== 'function') {
    failGateway('MCP_RESERVATION_REQUIRED', 'Host must supply a reserve(effect) callback')
  }
  const allowProSku = host.allowProSku === true
  const projectId = typeof host.projectId === 'undefined'
    ? undefined
    : assertProjectId(host.projectId, 'host.projectId')
  const userProject = typeof host.userProject === 'undefined'
    ? undefined
    : assertProjectId(host.userProject, 'host.userProject')

  const validated = validateGoogleMapsMcpToolCall(request.tool, request.arguments ?? {}, {
    allowProUnderZeroCapProof: allowProSku,
    referenceLocalDateTime: request.referenceLocalDateTime,
    nowMs: host.nowMs?.(),
  })

  const createGateway =
    host.gatewayOverrides && 'createHostedMcpGateway' in host.gatewayOverrides
      ? host.gatewayOverrides.createHostedMcpGateway
      : (gatewayProviderProfiles as unknown as GatewayProviderProfilesModule).createHostedMcpGateway
  if (typeof createGateway !== 'function') {
    return Object.freeze({
      ok: false,
      code: 'provider_profile_pending_release',
      tool: validated.tool,
      skuTier: validated.skuTier,
      message: `Installed agentic-gateway pin does not yet expose createHostedMcpGateway for "${GOOGLE_MAPS_MCP_PROVIDER_ID}" (${GOOGLE_MAPS_MCP_CLOUD_SERVICE}); fail closed with zero direct network calls.`,
    })
  }

  const guardedReserve = async (effect: GoogleMapsReservationEffect): Promise<GoogleMapsReservationGrant> => {
    if (effect.endpoint !== GOOGLE_MAPS_MCP_REMOTE_URL) {
      failGateway('MCP_ENDPOINT_MISMATCH', `Expected ${GOOGLE_MAPS_MCP_REMOTE_URL}`)
    }
    const grant = await host.reserve(effect)
    return assertGoogleMapsZeroCostGrant(effect, grant, {
      authMode: host.authMode,
      userProject,
      skuTier: validated.skuTier,
      nowMs: host.nowMs,
    })
  }

  const binding: Record<string, unknown> = {
    provider: GOOGLE_MAPS_MCP_PROVIDER_ID,
    allowProSku,
    reserve: guardedReserve,
    ...(projectId ? { projectId } : {}),
    ...(userProject ? { userProject } : {}),
    ...(host.authMode ? { authMode: host.authMode } : {}),
  }

  let gateway: HostedMcpGatewayClient
  try {
    gateway = await createGateway(
      [binding],
      host.fetchImpl ? { fetchImpl: host.fetchImpl } : undefined,
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message === 'MCP_UNKNOWN_PROVIDER') {
      return Object.freeze({
        ok: false,
        code: 'provider_profile_pending_release',
        tool: validated.tool,
        skuTier: validated.skuTier,
        message: `Installed agentic-gateway pin does not yet expose provider "${GOOGLE_MAPS_MCP_PROVIDER_ID}" (${GOOGLE_MAPS_MCP_CLOUD_SERVICE}); fail closed with zero direct network calls.`,
      })
    }
    throw error
  }

  const callPayload: Record<string, unknown> = {
    provider: GOOGLE_MAPS_MCP_PROVIDER_ID,
    tool: validated.tool,
    arguments: validated.arguments,
    ...(projectId ? { projectId } : {}),
  }
  const result = await gateway.callTool(
    callPayload,
    request.signal ? { signal: request.signal } : undefined,
  )
  return Object.freeze({
    ok: true,
    tool: validated.tool,
    skuTier: validated.skuTier,
    result,
  })
}
