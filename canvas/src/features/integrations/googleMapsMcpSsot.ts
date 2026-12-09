import { decodePolyline6ToLngLatPairs } from 'agentic-geo/routes'

export const GOOGLE_MAPS_MCP_DOC_AREA = 'Google Maps Experience MCP Configuration'
export const GOOGLE_MAPS_MCP_DOCS_URL = 'https://developers.google.com/maps/ai/maps-experience-agent-tools/reference/mcp'
export const GOOGLE_MAPS_MCP_OVERVIEW_URL = 'https://developers.google.com/maps/ai/maps-experience-agent-tools'
export const GOOGLE_MAPS_MCP_DEMO_KEY_URL = 'https://developers.google.com/maps/demo-key'
export const GOOGLE_MAPS_MCP_TERMS_URL = 'https://cloud.google.com/maps-platform/terms'
export const GOOGLE_MAPS_MCP_REMOTE_URL = 'https://mapstools.googleapis.com/mcp'
export const GOOGLE_MAPS_MCP_REST_BASE_URL = 'https://mapstools.googleapis.com/v1'
export const GOOGLE_MAPS_MCP_CLOUD_SERVICE = 'mapstools.googleapis.com'
export const GOOGLE_MAPS_MCP_OAUTH_SCOPE = 'https://www.googleapis.com/auth/maps-platform.mapstools'
export const GOOGLE_MAPS_MCP_API_KEY_HEADER = 'X-Goog-Api-Key'
export const GOOGLE_MAPS_MCP_AUTH_HEADER = 'Authorization'
export const GOOGLE_MAPS_MCP_USER_PROJECT_HEADER = 'x-goog-user-project'
export const GOOGLE_MAPS_MCP_SERVER_KEY = 'google-maps-mcp'
export const GOOGLE_MAPS_MCP_PROVIDER_ID = 'google-maps'
export const GOOGLE_MAPS_MCP_PROVIDER_ID_ALIASES = ['google-maps', 'google-maps-mcp', 'google_maps', 'mapstools'] as const
export const GOOGLE_MAPS_MCP_PROTOCOL_VERSION = '2026-07-28'
export const GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT = 'Google Maps'
export const GOOGLE_MAPS_MCP_WALKING_BETA_WARNING =
  'Walking directions are in beta. Use caution—this route may be missing sidewalks or pedestrian paths.'
export const GOOGLE_MAPS_MCP_PLACEHOLDER_API_KEY_ENV = 'GOOGLE_MAPS_MCP_API_KEY'
export const GOOGLE_MAPS_MCP_PLACEHOLDER_BEARER_ENV = 'GOOGLE_MAPS_MCP_ACCESS_TOKEN'

export const GOOGLE_MAPS_MCP_FREE_IDS_ONLY_TOOLS = ['resolve_names', 'resolve_maps_urls'] as const
export const GOOGLE_MAPS_MCP_ESSENTIALS_TOOLS = ['search_places', 'compute_routes', 'lookup_weather'] as const
export const GOOGLE_MAPS_MCP_PRO_ONLY_TOOLS = ['search_along_route'] as const
export const GOOGLE_MAPS_MCP_TOOL_NAMES = [
  'search_places',
  'search_along_route',
  'compute_routes',
  'lookup_weather',
  'resolve_names',
  'resolve_maps_urls',
] as const

export type GoogleMapsMcpToolName = (typeof GOOGLE_MAPS_MCP_TOOL_NAMES)[number]
export type GoogleMapsMcpSkuTier = 'free_ids_only' | 'essentials' | 'pro'

export const GOOGLE_MAPS_MCP_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
})

export const GOOGLE_MAPS_MCP_SKU_CATALOG = Object.freeze({
  free_ids_only: Object.freeze({
    skuName: 'Places API Text Search Essentials (IDs Only)',
    skuIds: Object.freeze({ global: '635D-A9DD-C520', india: '9C44-5A2D-4E06' }),
    qpmPerTool: 600,
    monthlyFreeRequests: 'unlimited' as const,
    overageUsdPer1000: 0,
  }),
  essentials: Object.freeze({
    skuName: 'Maps Grounding Essentials',
    skuIds: Object.freeze({ global: '8CD0-1602-5324', india: 'E1E0-C20B-1C60' }),
    qpmPerTool: 300,
    monthlyFreeRequests: 10_000,
    overageUsdPer1000: 7,
  }),
  pro: Object.freeze({
    skuName: 'Maps Grounding Pro',
    skuIds: Object.freeze({ global: '9A04-4753-07E4', india: 'AE33-0324-9314' }),
    qpmPerTool: 300,
    monthlyFreeRequests: 5_000,
    overageUsdPer1000: 14,
  }),
})

export type ValidatedGoogleMapsMcpToolCall = Readonly<{
  tool: GoogleMapsMcpToolName
  arguments: Readonly<Record<string, unknown>>
  skuTier: GoogleMapsMcpSkuTier
}>

const REGION_CODE_PATTERN = /^[A-Z]{2}$/
const LANGUAGE_CODE_PATTERN = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/
const PLACE_ID_PATTERN = /^[A-Za-z0-9_+=-]{1,512}$/
const RFC3339_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
const COMPUTE_ROUTES_MODES = new Set(['DRIVE', 'WALK', 'BICYCLE', 'TRANSIT', 'ROUTE_TRAVEL_MODE_UNSPECIFIED'])
const ALONG_ROUTE_MODES = new Set(['DRIVE', 'WALK', 'BICYCLE', 'ROUTE_TRAVEL_MODE_UNSPECIFIED'])
const ROUTING_PREFERENCES = new Set([
  'ROUTING_PREFERENCE_UNSPECIFIED',
  'ROUTING_PREFERENCE_TRAFFIC_UNAWARE',
  'ROUTING_PREFERENCE_TRAFFIC_AWARE_OPTIMAL',
])
const WEATHER_CAPABILITIES = new Set(['WEATHER', 'AIR_QUALITY', 'POLLEN'])
const UNITS_SYSTEMS = new Set(['UNITS_SYSTEM_UNSPECIFIED', 'METRIC', 'IMPERIAL'])
const GOOGLE_MAPS_REGIONAL_HOST_PATTERN = /^(?:www\.|maps\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/
const EARLIEST_LOCAL_HORIZON_OFFSET_MS = 14 * 3_600_000

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))

function fail(code: string, message: string): never {
  throw Object.assign(new Error(`${code}: ${message}`), { code })
}

const assertAllowedKeys = (record: Record<string, unknown>, allowed: readonly string[], label: string): void => {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      fail('MAPS_MCP_UNEXPECTED_FIELD', `${label} contains unsupported field ${JSON.stringify(key)}`)
    }
  }
}

const assertLatLng = (value: unknown, label: string): { latitude: number; longitude: number } => {
  if (!isPlainRecord(value)) fail('MAPS_MCP_INVALID_LATLNG', `${label} must be { latitude, longitude }`)
  assertAllowedKeys(value, ['latitude', 'longitude'], label)
  const { latitude, longitude } = value
  if (
    typeof latitude !== 'number' || typeof longitude !== 'number'
    || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
  ) {
    fail('MAPS_MCP_INVALID_LATLNG', `${label} coordinates must be finite WGS84 degrees`)
  }
  return { latitude: latitude === 0 ? 0 : latitude, longitude: longitude === 0 ? 0 : longitude }
}

const assertNonEmptyText = (value: unknown, label: string, maxLength = 2048): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    fail('MAPS_MCP_INVALID_STRING', `${label} must be a non-empty bounded string`)
  }
  return value.trim()
}

const assertWaypoint = (value: unknown, label: string): Record<string, unknown> => {
  if (!isPlainRecord(value)) fail('MAPS_MCP_INVALID_WAYPOINT', `${label} must be an object`)
  assertAllowedKeys(value, ['address', 'place_id', 'lat_lng'], label)
  const present = ['address', 'place_id', 'lat_lng'].filter(key => typeof value[key] !== 'undefined')
  if (present.length !== 1) {
    fail('MAPS_MCP_INVALID_WAYPOINT', `${label} must set exactly one of address, place_id, or lat_lng`)
  }
  const key = present[0]!
  if (key === 'lat_lng') return { lat_lng: assertLatLng(value.lat_lng, `${label}.lat_lng`) }
  if (key === 'place_id') {
    if (typeof value.place_id !== 'string' || !PLACE_ID_PATTERN.test(value.place_id)) {
      fail('MAPS_MCP_INVALID_WAYPOINT', `${label}.place_id must be a bare Google Maps Place ID`)
    }
    return { place_id: value.place_id }
  }
  return { address: assertNonEmptyText(value.address, `${label}.address`, 512) }
}

const assertRegionCode = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !REGION_CODE_PATTERN.test(value)) {
    fail('MAPS_MCP_INVALID_REGION', `${label} must be a 2-letter CLDR ISO 3166-1 alpha-2 code`)
  }
  return value
}

const assertLanguageCode = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !LANGUAGE_CODE_PATTERN.test(value)) {
    fail('MAPS_MCP_INVALID_LANGUAGE', `${label} must be a valid BCP-47 language code`)
  }
  return value
}

const assertBoolean = (value: unknown, label: string): boolean => {
  if (typeof value !== 'boolean') fail('MAPS_MCP_INVALID_BOOLEAN', `${label} must be a boolean`)
  return value
}

const isValidGoogleMapsPlaceUrl = (raw: unknown): raw is string => {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return false
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
  const host = parsed.hostname.toLowerCase()
  if (host === 'maps.app.goo.gl') return parsed.pathname.length > 1
  if (host === 'goo.gl') return parsed.pathname.startsWith('/maps/') && parsed.pathname.length > '/maps/'.length
  if (!GOOGLE_MAPS_REGIONAL_HOST_PATTERN.test(host)) return false
  if (host.startsWith('maps.google.')) {
    return parsed.pathname.length > 1 || parsed.search.length > 1
  }
  return parsed.pathname.startsWith('/maps') && (parsed.pathname.length > '/maps'.length || parsed.search.length > 1)
}

const assertValidE5Polyline = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || value.length < 2 || value.length > 65_536 || /\s/.test(value)) {
    fail('MAPS_MCP_INVALID_POLYLINE', `${label} must be a non-empty E5 encoded polyline string`)
  }
  let scaled6: Array<[number, number]>
  try {
    scaled6 = decodePolyline6ToLngLatPairs(value, { strict: true }) as Array<[number, number]>
  } catch {
    fail('MAPS_MCP_INVALID_POLYLINE', `${label} is not a valid encoded polyline`)
  }
  if (!Array.isArray(scaled6) || scaled6.length < 2) {
    fail('MAPS_MCP_INVALID_POLYLINE', `${label} must contain at least 2 route vertices`)
  }
  for (const [lng6, lat6] of scaled6) {
    const lng = Math.round(lng6 * 1e6) / 1e5
    const lat = Math.round(lat6 * 1e6) / 1e5
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
      fail('MAPS_MCP_INVALID_POLYLINE', `${label} vertex falls outside WGS84 bounds`)
    }
  }
  return value
}

const assertCivilDate = (value: unknown, label: string): { year: number; month: number; day: number } => {
  if (!isPlainRecord(value)) fail('MAPS_MCP_INVALID_DATE', `${label} must be { year, month, day }`)
  assertAllowedKeys(value, ['year', 'month', 'day'], label)
  const { year, month, day } = value
  if (
    typeof year !== 'number' || typeof month !== 'number' || typeof day !== 'number'
    || !Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)
    || year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31
  ) {
    fail('MAPS_MCP_INVALID_DATE', `${label} must be a valid civil date`)
  }
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
    fail('MAPS_MCP_INVALID_DATE', `${label} is not a real calendar date`)
  }
  return { year, month, day }
}

const isPastOrAmbiguousAirQualityDateOrHour = (
  date: { year: number; month: number; day: number } | undefined,
  hour: number | undefined,
  referenceLocal?: { year: number; month: number; day: number; hour?: number },
  nowMs?: number,
): boolean => {
  if (!date) return false
  const effectiveNowMs = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()
  const horizon = new Date(effectiveNowMs + EARLIEST_LOCAL_HORIZON_OFFSET_MS)
  const ref = referenceLocal ?? {
    year: horizon.getUTCFullYear(),
    month: horizon.getUTCMonth() + 1,
    day: horizon.getUTCDate(),
    hour: horizon.getUTCHours(),
  }
  const targetDay = date.year * 10_000 + date.month * 100 + date.day
  const refDay = ref.year * 10_000 + ref.month * 100 + ref.day
  if (targetDay < refDay) return true
  if (targetDay > refDay) return false
  if (typeof hour !== 'number') return false
  if (typeof ref.hour !== 'number') return true
  return hour < ref.hour
}

export function validateGoogleMapsMcpToolCall(
  tool: string,
  rawArgs: unknown = {},
  options: {
    allowProUnderZeroCapProof?: boolean
    referenceLocalDateTime?: { year: number; month: number; day: number; hour?: number }
    nowMs?: number
  } = {},
): ValidatedGoogleMapsMcpToolCall {
  if (!(GOOGLE_MAPS_MCP_TOOL_NAMES as readonly string[]).includes(tool)) {
    fail('MAPS_MCP_UNSUPPORTED_TOOL', `Unsupported Google Maps MCP tool ${JSON.stringify(tool)}`)
  }
  if (!isPlainRecord(rawArgs)) {
    fail('MAPS_MCP_INVALID_ARGUMENTS', 'MCP tool arguments must be a plain JSON object')
  }

  const typedTool = tool as GoogleMapsMcpToolName
  const normalized: Record<string, unknown> = {}
  let skuTier: GoogleMapsMcpSkuTier = 'essentials'

  if (typedTool === 'search_places') {
    assertAllowedKeys(
      rawArgs,
      ['text_query', 'location_bias', 'language_code', 'region_code', 'page_size', 'include_extended_details'],
      'search_places',
    )
    normalized.text_query = assertNonEmptyText(rawArgs.text_query, 'search_places.text_query', 1024)
    if (typeof rawArgs.location_bias !== 'undefined') {
      if (!isPlainRecord(rawArgs.location_bias) || !isPlainRecord(rawArgs.location_bias.circle)) {
        fail('MAPS_MCP_INVALID_LOCATION_BIAS', 'search_places.location_bias requires { circle: { center, radius_meters? } }')
      }
      assertAllowedKeys(rawArgs.location_bias, ['circle'], 'search_places.location_bias')
      const circle = rawArgs.location_bias.circle
      assertAllowedKeys(circle, ['center', 'radius_meters'], 'search_places.location_bias.circle')
      const builtCircle: Record<string, unknown> = { center: assertLatLng(circle.center, 'circle.center') }
      if (typeof circle.radius_meters !== 'undefined') {
        if (
          typeof circle.radius_meters !== 'number' || !Number.isFinite(circle.radius_meters)
          || circle.radius_meters <= 0 || circle.radius_meters > 50_000
        ) {
          fail('MAPS_MCP_INVALID_RADIUS', 'search_places radius_meters must be in (0, 50000]')
        }
        builtCircle.radius_meters = circle.radius_meters
      }
      normalized.location_bias = { circle: builtCircle }
    }
    if (typeof rawArgs.language_code !== 'undefined') {
      normalized.language_code = assertLanguageCode(rawArgs.language_code, 'search_places.language_code')
    }
    if (typeof rawArgs.region_code !== 'undefined') {
      normalized.region_code = assertRegionCode(rawArgs.region_code, 'search_places.region_code')
    }
    if (typeof rawArgs.page_size !== 'undefined') {
      if (typeof rawArgs.page_size !== 'number' || !Number.isInteger(rawArgs.page_size) || rawArgs.page_size < 1 || rawArgs.page_size > 10) {
        fail('MAPS_MCP_INVALID_PAGE_SIZE', 'search_places.page_size must be an integer in 1..10')
      }
      normalized.page_size = rawArgs.page_size
      if (rawArgs.page_size >= 6) skuTier = 'pro'
    }
    if (typeof rawArgs.include_extended_details !== 'undefined') {
      normalized.include_extended_details = assertBoolean(rawArgs.include_extended_details, 'include_extended_details')
      if (rawArgs.include_extended_details) skuTier = 'pro'
    }
  } else if (typedTool === 'search_along_route') {
    assertAllowedKeys(
      rawArgs,
      ['text_query', 'retrieval_token', 'route_endpoints', 'encoded_polyline', 'travel_mode', 'routing_preference', 'include_extended_details', 'language_code', 'region_code'],
      'search_along_route',
    )
    skuTier = 'pro'
    normalized.text_query = assertNonEmptyText(rawArgs.text_query, 'search_along_route.text_query', 1024)
    const routeSpecs = ['retrieval_token', 'route_endpoints', 'encoded_polyline'].filter(k => typeof rawArgs[k] !== 'undefined')
    if (routeSpecs.length !== 1) {
      fail('MAPS_MCP_INVALID_ROUTE_SPEC', 'search_along_route requires exactly one of retrieval_token, route_endpoints, or encoded_polyline')
    }
    const rawTravelMode = typeof rawArgs.travel_mode === 'undefined' ? undefined : String(rawArgs.travel_mode)
    if (typeof rawTravelMode !== 'undefined' && !ALONG_ROUTE_MODES.has(rawTravelMode)) {
      fail('MAPS_MCP_INVALID_TRAVEL_MODE', 'search_along_route supports DRIVE, WALK, BICYCLE, or ROUTE_TRAVEL_MODE_UNSPECIFIED')
    }
    if (typeof rawTravelMode !== 'undefined') normalized.travel_mode = rawTravelMode
    const effectiveTravelMode = !rawTravelMode || rawTravelMode === 'ROUTE_TRAVEL_MODE_UNSPECIFIED' ? 'DRIVE' : rawTravelMode
    if (routeSpecs[0] === 'route_endpoints') {
      if (!isPlainRecord(rawArgs.route_endpoints)) fail('MAPS_MCP_INVALID_ROUTE_SPEC', 'route_endpoints must be { origin, destination }')
      assertAllowedKeys(rawArgs.route_endpoints, ['origin', 'destination'], 'search_along_route.route_endpoints')
      normalized.route_endpoints = {
        origin: assertWaypoint(rawArgs.route_endpoints.origin, 'route_endpoints.origin'),
        destination: assertWaypoint(rawArgs.route_endpoints.destination, 'route_endpoints.destination'),
      }
    } else if (routeSpecs[0] === 'encoded_polyline') {
      if (effectiveTravelMode !== 'DRIVE') fail('MAPS_MCP_INVALID_ROUTE_SPEC', 'encoded_polyline requires travel_mode DRIVE')
      normalized.encoded_polyline = assertValidE5Polyline(rawArgs.encoded_polyline, 'search_along_route.encoded_polyline')
    } else {
      if (effectiveTravelMode !== 'DRIVE') fail('MAPS_MCP_INVALID_ROUTE_SPEC', 'retrieval_token requires travel_mode DRIVE')
      normalized.retrieval_token = assertNonEmptyText(rawArgs.retrieval_token, 'search_along_route.retrieval_token', 16_384)
    }
    if (typeof rawArgs.routing_preference !== 'undefined') {
      if (typeof rawArgs.routing_preference !== 'string' || !ROUTING_PREFERENCES.has(rawArgs.routing_preference)) {
        fail('MAPS_MCP_INVALID_ROUTING_PREFERENCE', 'Unsupported routing_preference')
      }
      if (rawArgs.routing_preference === 'ROUTING_PREFERENCE_TRAFFIC_AWARE_OPTIMAL' && effectiveTravelMode !== 'DRIVE') {
        fail('MAPS_MCP_INVALID_ROUTING_PREFERENCE', 'TRAFFIC_AWARE_OPTIMAL is valid only for DRIVE in search_along_route')
      }
      normalized.routing_preference = rawArgs.routing_preference
    }
    if (typeof rawArgs.include_extended_details !== 'undefined') {
      normalized.include_extended_details = assertBoolean(rawArgs.include_extended_details, 'include_extended_details')
    }
    if (typeof rawArgs.language_code !== 'undefined') normalized.language_code = assertLanguageCode(rawArgs.language_code, 'language_code')
    if (typeof rawArgs.region_code !== 'undefined') normalized.region_code = assertRegionCode(rawArgs.region_code, 'region_code')
  } else if (typedTool === 'compute_routes') {
    assertAllowedKeys(
      rawArgs,
      ['origin', 'destination', 'intermediate_waypoints', 'travel_mode', 'routing_preference', 'departure_time', 'arrival_time', 'location_bias', 'compute_alternative_routes', 'include_polyline'],
      'compute_routes',
    )
    normalized.origin = assertWaypoint(rawArgs.origin, 'compute_routes.origin')
    normalized.destination = assertWaypoint(rawArgs.destination, 'compute_routes.destination')
    const travelMode = typeof rawArgs.travel_mode === 'undefined' ? 'DRIVE' : String(rawArgs.travel_mode)
    if (!COMPUTE_ROUTES_MODES.has(travelMode)) fail('MAPS_MCP_INVALID_TRAVEL_MODE', 'Unsupported compute_routes travel_mode')
    if (typeof rawArgs.travel_mode !== 'undefined') normalized.travel_mode = travelMode
    if (typeof rawArgs.intermediate_waypoints !== 'undefined') {
      if (!Array.isArray(rawArgs.intermediate_waypoints) || rawArgs.intermediate_waypoints.length > 25) {
        fail('MAPS_MCP_INVALID_WAYPOINTS', 'intermediate_waypoints must be an array of 0..25 waypoints')
      }
      if (travelMode === 'TRANSIT' && rawArgs.intermediate_waypoints.length > 0) {
        fail('MAPS_MCP_INVALID_WAYPOINTS', 'intermediate_waypoints are unsupported when travel_mode is TRANSIT')
      }
      normalized.intermediate_waypoints = rawArgs.intermediate_waypoints.map((wp, idx) => assertWaypoint(wp, `intermediate_waypoints[${idx}]`))
      if (rawArgs.intermediate_waypoints.length >= 11) skuTier = 'pro'
    }
    if (typeof rawArgs.routing_preference !== 'undefined') {
      if (typeof rawArgs.routing_preference !== 'string' || !ROUTING_PREFERENCES.has(rawArgs.routing_preference)) {
        fail('MAPS_MCP_INVALID_ROUTING_PREFERENCE', 'Unsupported routing_preference')
      }
      if (rawArgs.routing_preference === 'ROUTING_PREFERENCE_TRAFFIC_AWARE_OPTIMAL' && (travelMode === 'WALK' || travelMode === 'BICYCLE')) {
        fail('MAPS_MCP_INVALID_ROUTING_PREFERENCE', 'TRAFFIC_AWARE_OPTIMAL is invalid for WALK and BICYCLE')
      }
      normalized.routing_preference = rawArgs.routing_preference
      if (rawArgs.routing_preference === 'ROUTING_PREFERENCE_TRAFFIC_AWARE_OPTIMAL') skuTier = 'pro'
    }
    if (typeof rawArgs.departure_time !== 'undefined' && typeof rawArgs.arrival_time !== 'undefined') {
      fail('MAPS_MCP_TIMING_CONFLICT', 'Set at most one of departure_time or arrival_time')
    }
    for (const timeKey of ['departure_time', 'arrival_time'] as const) {
      if (typeof rawArgs[timeKey] !== 'undefined') {
        if (typeof rawArgs[timeKey] !== 'string' || !RFC3339_PATTERN.test(rawArgs[timeKey] as string)) {
          fail('MAPS_MCP_INVALID_TIMESTAMP', `${timeKey} must be an RFC 3339 timestamp with UTC offset`)
        }
        normalized[timeKey] = rawArgs[timeKey]
      }
    }
    if (typeof rawArgs.location_bias !== 'undefined') {
      normalized.location_bias = assertLatLng(rawArgs.location_bias, 'compute_routes.location_bias')
    }
    for (const flagKey of ['compute_alternative_routes', 'include_polyline'] as const) {
      if (typeof rawArgs[flagKey] !== 'undefined') normalized[flagKey] = assertBoolean(rawArgs[flagKey], flagKey)
    }
  } else if (typedTool === 'lookup_weather') {
    assertAllowedKeys(
      rawArgs,
      ['location', 'capabilities', 'date', 'hour', 'language_code', 'units_system', 'weather_options', 'air_quality_options'],
      'lookup_weather',
    )
    normalized.location = assertWaypoint(rawArgs.location, 'lookup_weather.location')
    if (typeof rawArgs.capabilities === 'undefined') {
      if (typeof rawArgs.weather_options !== 'undefined' || typeof rawArgs.air_quality_options !== 'undefined' || typeof rawArgs.language_code !== 'undefined') {
        fail('MAPS_MCP_CAPABILITIES_REQUIRED', 'lookup_weather.capabilities is required when options or language_code are set')
      }
    } else {
      if (
        !Array.isArray(rawArgs.capabilities) || rawArgs.capabilities.length === 0
        || rawArgs.capabilities.some(cap => typeof cap !== 'string' || !WEATHER_CAPABILITIES.has(cap))
      ) {
        fail('MAPS_MCP_INVALID_CAPABILITIES', 'lookup_weather.capabilities must contain WEATHER, AIR_QUALITY, or POLLEN')
      }
      normalized.capabilities = [...new Set(rawArgs.capabilities as string[])]
    }
    const date = typeof rawArgs.date === 'undefined' ? undefined : assertCivilDate(rawArgs.date, 'lookup_weather.date')
    if (date) normalized.date = date
    let hour: number | undefined
    if (typeof rawArgs.hour !== 'undefined') {
      if (!date) fail('MAPS_MCP_DATE_REQUIRED_FOR_HOUR', 'lookup_weather.date is required whenever hour is set')
      if (typeof rawArgs.hour !== 'number' || !Number.isInteger(rawArgs.hour) || rawArgs.hour < 0 || rawArgs.hour > 23) {
        fail('MAPS_MCP_INVALID_HOUR', 'lookup_weather.hour must be an integer in 0..23')
      }
      hour = rawArgs.hour
      normalized.hour = hour
    }
    if (typeof rawArgs.language_code !== 'undefined') normalized.language_code = assertLanguageCode(rawArgs.language_code, 'language_code')
    let topUnits: string | undefined
    if (typeof rawArgs.units_system !== 'undefined') {
      if (typeof rawArgs.units_system !== 'string' || !UNITS_SYSTEMS.has(rawArgs.units_system)) {
        fail('MAPS_MCP_INVALID_UNITS', 'units_system must be METRIC, IMPERIAL, or UNITS_SYSTEM_UNSPECIFIED')
      }
      topUnits = rawArgs.units_system
      normalized.units_system = topUnits
    }
    if (typeof rawArgs.weather_options !== 'undefined') {
      if (!isPlainRecord(rawArgs.weather_options)) fail('MAPS_MCP_INVALID_OPTIONS', 'weather_options must be an object')
      assertAllowedKeys(rawArgs.weather_options, ['units_system'], 'lookup_weather.weather_options')
      if (typeof rawArgs.weather_options.units_system !== 'undefined') {
        const optUnits = rawArgs.weather_options.units_system
        if (typeof optUnits !== 'string' || !UNITS_SYSTEMS.has(optUnits)) {
          fail('MAPS_MCP_INVALID_UNITS', 'weather_options.units_system must be METRIC, IMPERIAL, or UNITS_SYSTEM_UNSPECIFIED')
        }
        if (
          topUnits
          && topUnits !== 'UNITS_SYSTEM_UNSPECIFIED'
          && optUnits !== 'UNITS_SYSTEM_UNSPECIFIED'
          && topUnits !== optUnits
        ) {
          fail('MAPS_MCP_UNITS_CONFLICT', 'units_system conflicts with weather_options.units_system')
        }
        normalized.weather_options = { units_system: optUnits }
      } else {
        normalized.weather_options = {}
      }
    }
    if (typeof rawArgs.air_quality_options !== 'undefined') {
      if (!isPlainRecord(rawArgs.air_quality_options)) fail('MAPS_MCP_INVALID_OPTIONS', 'air_quality_options must be an object')
      assertAllowedKeys(rawArgs.air_quality_options, ['include_pollutant_concentration', 'index_region_code'], 'air_quality_options')
      const aq: Record<string, unknown> = {}
      if (typeof rawArgs.air_quality_options.include_pollutant_concentration !== 'undefined') {
        aq.include_pollutant_concentration = assertBoolean(rawArgs.air_quality_options.include_pollutant_concentration, 'include_pollutant_concentration')
      }
      if (typeof rawArgs.air_quality_options.index_region_code !== 'undefined') {
        aq.index_region_code = assertRegionCode(rawArgs.air_quality_options.index_region_code, 'index_region_code')
      }
      normalized.air_quality_options = aq
    }
    const caps = (normalized.capabilities as string[] | undefined) ?? ['WEATHER']
    if (
      caps.includes('POLLEN')
      || (caps.includes('AIR_QUALITY') && isPastOrAmbiguousAirQualityDateOrHour(date, hour, options.referenceLocalDateTime, options.nowMs))
    ) {
      skuTier = 'pro'
    }
  } else if (typedTool === 'resolve_names') {
    assertAllowedKeys(rawArgs, ['queries', 'location_bias', 'region_code'], 'resolve_names')
    skuTier = 'free_ids_only'
    if (!Array.isArray(rawArgs.queries) || rawArgs.queries.length < 1 || rawArgs.queries.length > 20) {
      fail('MAPS_MCP_INVALID_QUERIES', 'resolve_names.queries must contain 1..20 entries')
    }
    normalized.queries = rawArgs.queries.map((entry, idx) => {
      if (!isPlainRecord(entry)) fail('MAPS_MCP_INVALID_QUERIES', `queries[${idx}] must be { text }`)
      assertAllowedKeys(entry, ['text'], `resolve_names.queries[${idx}]`)
      return { text: assertNonEmptyText(entry.text, `resolve_names.queries[${idx}].text`, 512) }
    })
    if (typeof rawArgs.location_bias !== 'undefined') {
      if (!isPlainRecord(rawArgs.location_bias) || !isPlainRecord(rawArgs.location_bias.viewport)) {
        fail('MAPS_MCP_INVALID_VIEWPORT', 'resolve_names.location_bias requires { viewport: { low, high } }')
      }
      assertAllowedKeys(rawArgs.location_bias, ['viewport'], 'resolve_names.location_bias')
      assertAllowedKeys(rawArgs.location_bias.viewport, ['low', 'high'], 'resolve_names.location_bias.viewport')
      const low = assertLatLng(rawArgs.location_bias.viewport.low, 'viewport.low')
      const high = assertLatLng(rawArgs.location_bias.viewport.high, 'viewport.high')
      if (low.latitude > high.latitude) fail('MAPS_MCP_INVALID_VIEWPORT', 'viewport.low.latitude cannot exceed viewport.high.latitude')
      normalized.location_bias = { viewport: { low, high } }
    }
    if (typeof rawArgs.region_code !== 'undefined') normalized.region_code = assertRegionCode(rawArgs.region_code, 'region_code')
  } else {
    assertAllowedKeys(rawArgs, ['urls'], 'resolve_maps_urls')
    skuTier = 'free_ids_only'
    if (!Array.isArray(rawArgs.urls) || rawArgs.urls.length < 1 || rawArgs.urls.length > 20) {
      fail('MAPS_MCP_INVALID_URLS', 'resolve_maps_urls.urls must contain 1..20 Google Maps place URLs')
    }
    normalized.urls = rawArgs.urls.map((url, idx) => {
      if (!isValidGoogleMapsPlaceUrl(url)) {
        fail('MAPS_MCP_INVALID_URLS', `resolve_maps_urls.urls[${idx}] must be a valid HTTPS Google Maps URL`)
      }
      return url
    })
  }

  if (skuTier === 'pro' && options.allowProUnderZeroCapProof !== true) {
    fail('MAPS_MCP_PRO_SKU_BLOCKED', `Tool ${typedTool} triggers Maps Grounding Pro SKU; blocked by default under $0 hard-cap policy`)
  }

  return Object.freeze({ tool: typedTool, arguments: Object.freeze(normalized), skuTier })
}
