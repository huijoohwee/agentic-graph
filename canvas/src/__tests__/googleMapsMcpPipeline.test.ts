import { parseGraph, parseGraphFromJson } from '@/lib/graph/io/adapter'
import {
  GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
  GOOGLE_MAPS_MCP_OAUTH_SCOPE,
  GOOGLE_MAPS_MCP_PROTOCOL_VERSION,
  GOOGLE_MAPS_MCP_PROVIDER_ID,
  GOOGLE_MAPS_MCP_REMOTE_URL,
  GOOGLE_MAPS_MCP_WALKING_BETA_WARNING,
  validateGoogleMapsMcpToolCall,
} from '@/features/integrations/googleMapsMcpSsot'
import {
  GOOGLE_MAPS_GATEWAY_PROFILE_ID,
  GOOGLE_MAPS_HOST_FACT_API_KEY,
  GOOGLE_MAPS_HOST_FACT_ZERO_COST_CAP,
  assertGoogleMapsZeroCostGrant,
  callGoogleMapsMcpViaGateway,
  discoverGoogleMapsMcpProfile,
  type GoogleMapsReservationEffect,
} from '@/features/geospatial/googleMapsMcpGateway'
import {
  assertGoogleMapsRenderViewPolicy,
  boundsToGoogleMapsViewport,
  decodeGoogleMapsPolyline5ToLngLatPairs,
  googleMapsLatLngToLngLat,
  googleMapsViewportToBounds,
  tryBuildGoogleMapsMcpGraphDataFromJson,
} from '@/lib/graph/io/googleMapsMcp'

const assertThrows = (fn: () => unknown, pattern: RegExp, label: string): void => {
  let caught: unknown = null
  try {
    fn()
  } catch (error) {
    caught = error
  }
  if (!caught) throw new Error(`expected ${label} to throw`)
  const text = caught instanceof Error ? caught.message : String(caught)
  if (!pattern.test(text)) {
    throw new Error(`expected ${label} error matching ${pattern}, got ${JSON.stringify(text)}`)
  }
}

export function testGoogleMapsMcpToolValidationAndSkuGating() {
  const freeNames = validateGoogleMapsMcpToolCall('resolve_names', {
    queries: [{ text: 'Marina Bay Sands Singapore' }],
    region_code: 'SG',
  })
  if (freeNames.skuTier !== 'free_ids_only') {
    throw new Error(`expected resolve_names to classify as free_ids_only, got ${freeNames.skuTier}`)
  }

  const freeUrls = validateGoogleMapsMcpToolCall('resolve_maps_urls', {
    urls: [
      'https://maps.app.goo.gl/abc123',
      'https://maps.google.com/?cid=10281119596374313554',
      'https://www.google.com.sg/maps/place/Marina+Bay+Sands',
      'https://maps.google.co.jp/?q=Tokyo+Station',
    ],
  })
  if (freeUrls.skuTier !== 'free_ids_only' || (freeUrls.arguments.urls as string[]).length !== 4) {
    throw new Error(`expected resolve_maps_urls regional/CID URLs to classify as free_ids_only, got ${JSON.stringify(freeUrls)}`)
  }

  const essentialsPlaces = validateGoogleMapsMcpToolCall('search_places', {
    text_query: 'hawker centres in Singapore',
    page_size: 5,
    location_bias: {
      circle: { center: { latitude: 1.3521, longitude: 103.8198 }, radius_meters: 5000 },
    },
  })
  if (essentialsPlaces.skuTier !== 'essentials') {
    throw new Error(`expected search_places page_size=5 to classify as essentials, got ${essentialsPlaces.skuTier}`)
  }

  // Official *_UNSPECIFIED enums + '+' in encoded Place IDs
  const unspecifiedRoute = validateGoogleMapsMcpToolCall('compute_routes', {
    origin: { place_id: 'Ei1NYXJpbmEgQmF5+U2FuZHMsIFNpbmdhcG9yZQ==' },
    destination: { address: 'Changi Airport' },
    travel_mode: 'ROUTE_TRAVEL_MODE_UNSPECIFIED',
    routing_preference: 'ROUTING_PREFERENCE_UNSPECIFIED',
  })
  if (unspecifiedRoute.skuTier !== 'essentials') {
    throw new Error(`expected UNSPECIFIED compute_routes to classify as essentials, got ${unspecifiedRoute.skuTier}`)
  }
  const unspecifiedWeather = validateGoogleMapsMcpToolCall('lookup_weather', {
    location: { address: 'Singapore' },
    capabilities: ['WEATHER'],
    units_system: 'UNITS_SYSTEM_UNSPECIFIED',
    weather_options: { units_system: 'METRIC' },
  })
  if (unspecifiedWeather.skuTier !== 'essentials') {
    throw new Error(`expected UNITS_SYSTEM_UNSPECIFIED weather to classify as essentials, got ${unspecifiedWeather.skuTier}`)
  }

  // Pro SKU triggers fail closed by default under ADLC $0 hard-cap policy
  assertThrows(
    () => validateGoogleMapsMcpToolCall('search_places', { text_query: 'coffee', page_size: 6 }),
    /MAPS_MCP_PRO_SKU_BLOCKED/,
    'search_places page_size=6 without Pro proof',
  )
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall('search_along_route', {
        text_query: 'ev chargers',
        retrieval_token: 'tok_123',
      }),
    /MAPS_MCP_PRO_SKU_BLOCKED/,
    'search_along_route without Pro proof',
  )
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall('lookup_weather', {
        location: { address: 'Tokyo' },
        capabilities: ['POLLEN'],
      }),
    /MAPS_MCP_PRO_SKU_BLOCKED/,
    'lookup_weather POLLEN without Pro proof',
  )

  // Fail-closed UTC+14 horizon when referenceLocalDateTime is omitted
  const dec5EveningUtc = Date.parse('2026-12-05T20:00:00Z') // UTC+14 is already 2026-12-06 10:00
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall(
        'lookup_weather',
        {
          location: { lat_lng: { latitude: 35.6762, longitude: 139.6503 } },
          capabilities: ['AIR_QUALITY'],
          date: { year: 2026, month: 11, day: 20 },
        },
      ),
    /MAPS_MCP_PRO_SKU_BLOCKED/,
    'lookup_weather historical AIR_QUALITY without referenceLocalDateTime',
  )
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall(
        'lookup_weather',
        {
          location: { lat_lng: { latitude: 35.6762, longitude: 139.6503 } },
          capabilities: ['AIR_QUALITY'],
          date: { year: 2026, month: 12, day: 5 },
        },
        { nowMs: dec5EveningUtc },
      ),
    /MAPS_MCP_PRO_SKU_BLOCKED/,
    'lookup_weather timezone-ambiguous UTC today AIR_QUALITY (already yesterday in UTC+14)',
  )
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall(
        'lookup_weather',
        {
          location: { lat_lng: { latitude: 35.6762, longitude: 139.6503 } },
          capabilities: ['AIR_QUALITY'],
          date: { year: 2026, month: 12, day: 6 },
          hour: 2,
        },
        { nowMs: dec5EveningUtc },
      ),
    /MAPS_MCP_PRO_SKU_BLOCKED/,
    'lookup_weather past local hour in UTC+14 without referenceLocalDateTime',
  )
  const futureAirQuality = validateGoogleMapsMcpToolCall(
    'lookup_weather',
    {
      location: { lat_lng: { latitude: 35.6762, longitude: 139.6503 } },
      capabilities: ['AIR_QUALITY'],
      date: { year: 2026, month: 12, day: 7 },
    },
    { nowMs: dec5EveningUtc },
  )
  if (futureAirQuality.skuTier !== 'essentials') {
    throw new Error(`expected unambiguously future AIR_QUALITY forecast to stay essentials, got ${futureAirQuality.skuTier}`)
  }

  // Explicit $0 hard-cap proof admits Pro tool validation (including +/base64 Place IDs and valid E5 polyline)
  const proAdmitted = validateGoogleMapsMcpToolCall(
    'search_along_route',
    {
      text_query: 'coffee',
      encoded_polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
      travel_mode: 'ROUTE_TRAVEL_MODE_UNSPECIFIED',
      routing_preference: 'ROUTING_PREFERENCE_UNSPECIFIED',
    },
    { allowProUnderZeroCapProof: true },
  )
  if (proAdmitted.skuTier !== 'pro') {
    throw new Error(`expected admitted search_along_route to retain pro tier, got ${proAdmitted.skuTier}`)
  }
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall(
        'search_along_route',
        {
          text_query: 'coffee',
          encoded_polyline: 'invalid_polyline_@@@',
        },
        { allowProUnderZeroCapProof: true },
      ),
    /MAPS_MCP_INVALID_POLYLINE/,
    'malformed E5 polyline in search_along_route',
  )
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall('compute_routes', {
        origin: { place_id: 'places/ChIJ483Qk9YX2jERA0VOQV7d1tY' },
        destination: { address: 'Changi Airport' },
      }),
    /MAPS_MCP_INVALID_WAYPOINT/,
    'places/ resource prefix inside bare place_id waypoint',
  )
  assertThrows(
    () => validateGoogleMapsMcpToolCall('lookup_weather', { location: { address: 'SG' }, capabilities: ['WEATHER'], hour: 9 }),
    /MAPS_MCP_DATE_REQUIRED_FOR_HOUR/,
    'lookup_weather hour without date',
  )
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall('compute_routes', {
        origin: { address: 'A' },
        destination: { address: 'B' },
        travel_mode: 'WALK',
        routing_preference: 'ROUTING_PREFERENCE_TRAFFIC_AWARE_OPTIMAL',
      }),
    /MAPS_MCP_INVALID_ROUTING_PREFERENCE/,
    'WALK with TRAFFIC_AWARE_OPTIMAL',
  )
  assertThrows(
    () => validateGoogleMapsMcpToolCall('resolve_maps_urls', { urls: ['http://maps.google.com/maps?q=1'] }),
    /MAPS_MCP_INVALID_URLS/,
    'insecure HTTP URL in resolve_maps_urls',
  )
}

export async function testGoogleMapsMcpGatewayZeroCostReservationAndFailClosed() {
  const now = 1_800_000_000_000
  const effect: GoogleMapsReservationEffect = Object.freeze({
    provider: GOOGLE_MAPS_MCP_PROVIDER_ID,
    scope: 'mapstools.googleapis.com',
    endpoint: GOOGLE_MAPS_MCP_REMOTE_URL,
    tool: 'resolve_names',
    skuTier: 'free_ids_only',
    argumentsJson: '{"queries":[{"text":"Merlion Park"}]}',
  })

  // Reject paid cap, dual credentials, and mismatched OAuth scope
  assertThrows(
    () =>
      assertGoogleMapsZeroCostGrant(
        effect,
        {
          effect,
          freeTier: true,
          providerHardCapUsd: 5,
          reservedCalls: 1,
          expiresAt: now + 10_000,
          apiKey: 'demo_maps_key_123456',
        },
        { skuTier: 'free_ids_only', nowMs: () => now },
      ),
    /MCP_ZERO_COST_RESERVATION_REQUIRED/,
    'non-zero providerHardCapUsd',
  )
  assertThrows(
    () =>
      assertGoogleMapsZeroCostGrant(
        effect,
        {
          effect,
          freeTier: true,
          providerHardCapUsd: 0,
          reservedCalls: 1,
          expiresAt: now + 10_000,
          apiKey: 'demo_maps_key_123456',
          bearerToken: 'oauth_token_123456',
        },
        { skuTier: 'free_ids_only', nowMs: () => now },
      ),
    /MCP_AMBIGUOUS_CREDENTIALS/,
    'ambiguous dual credentials',
  )
  assertThrows(
    () =>
      assertGoogleMapsZeroCostGrant(
        effect,
        {
          effect,
          freeTier: true,
          providerHardCapUsd: 0,
          reservedCalls: 1,
          expiresAt: now + 10_000,
          bearerToken: 'oauth_token_123456',
          oauthScope: 'https://www.googleapis.com/auth/cloud-platform',
        },
        { skuTier: 'free_ids_only', nowMs: () => now },
      ),
    /MCP_INVALID_OAUTH_SCOPE/,
    'wrong OAuth scope',
  )

  const validApiKeyGrant = assertGoogleMapsZeroCostGrant(
    effect,
    {
      effect,
      freeTier: true,
      providerHardCapUsd: 0,
      reservedCalls: 1,
      expiresAt: now + 10_000,
      apiKey: 'demo_maps_key_123456',
      bearerToken: undefined,
      oauthScope: undefined,
      userProject: undefined,
    },
    { skuTier: 'free_ids_only', nowMs: () => now },
  )
  if (validApiKeyGrant.apiKey !== 'demo_maps_key_123456') {
    throw new Error('expected apiKey grant with undefined optional fields to pass')
  }

  // Missing createHostedMcpGateway fails closed with provider_profile_pending_release and zero fetch calls
  let fetchCalled = false
  const pending = await callGoogleMapsMcpViaGateway(
    {
      authMode: 'api-key',
      gatewayOverrides: { createHostedMcpGateway: undefined },
      fetchImpl: (async () => {
        fetchCalled = true
        throw new Error('must not call fetch directly')
      }) as unknown as typeof globalThis.fetch,
      reserve: async eff => ({
        effect: eff,
        freeTier: true,
        providerHardCapUsd: 0,
        reservedCalls: 1,
        expiresAt: Date.now() + 30_000,
        apiKey: 'demo_maps_key_123456',
      }),
    },
    {
      tool: 'resolve_names',
      arguments: { queries: [{ text: 'Gardens by the Bay' }] },
    },
  )
  if (pending.ok !== false || pending.code !== 'provider_profile_pending_release' || fetchCalled) {
    throw new Error(`expected fail-closed provider_profile_pending_release without fetch, got ${JSON.stringify(pending)}`)
  }

  // Discovery + Streamable HTTP execution under $0 reservation (supports both upgraded and pre-upgrade gateway pins)
  const discovery = discoverGoogleMapsMcpProfile([GOOGLE_MAPS_HOST_FACT_API_KEY, GOOGLE_MAPS_HOST_FACT_ZERO_COST_CAP])
  if (discovery.profilePresentInPinnedGateway) {
    if (discovery.status !== 'ready' || !discovery.availableRoutes.includes('api-key')) {
      throw new Error(`expected installed agentic-gateway geo/google-maps-mcp discovery ready, got ${JSON.stringify(discovery)}`)
    }
    let capturedUrl = ''
    let capturedHeaders: Record<string, string> = {}
    let reservedGrantVerified = false
    const connected = await callGoogleMapsMcpViaGateway(
      {
        projectId: 'agentic-maps-demo',
        authMode: 'oauth-bearer',
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          capturedUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries())
          const reqBody = JSON.parse(String(init?.body || '{}')) as { id?: string | number }
          const sc = { results: [{ entity: { place: 'places/ChIJzV2p9pMZ2jER123456' }, confidence: 'HIGH' }], saveToMapsUrl: 'https://www.google.com/maps/@?api=1&map_action=map' }
          return new Response(
            `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: reqBody.id, result: { content: [{ type: 'text', text: JSON.stringify(sc) }], structuredContent: sc } })}\n\n`,
            { status: 200, headers: { 'content-type': 'text/event-stream' } },
          )
        }) as typeof globalThis.fetch,
        reserve: async eff => {
          reservedGrantVerified = true
          return { effect: eff, freeTier: true, providerHardCapUsd: 0, reservedCalls: 1, expiresAt: Date.now() + 15_000, bearerToken: 'valid_oauth_bearer_token', oauthScope: GOOGLE_MAPS_MCP_OAUTH_SCOPE }
        },
      },
      { tool: 'resolve_names', arguments: { queries: [{ text: 'Gardens by the Bay' }] } },
    )
    if (!connected.ok || !reservedGrantVerified || connected.skuTier !== 'free_ids_only' || capturedUrl !== GOOGLE_MAPS_MCP_REMOTE_URL || capturedHeaders['mcp-protocol-version'] !== GOOGLE_MAPS_MCP_PROTOCOL_VERSION || capturedHeaders.authorization !== 'Bearer valid_oauth_bearer_token') {
      throw new Error(`expected real gateway SSE call to succeed with verified headers, got ${JSON.stringify({ connected, capturedUrl, capturedHeaders })}`)
    }
  } else {
    const stubDisc = discoverGoogleMapsMcpProfile([GOOGLE_MAPS_HOST_FACT_API_KEY, GOOGLE_MAPS_HOST_FACT_ZERO_COST_CAP], {
      discoverProviderProfiles: (() => [{ manifest: { id: GOOGLE_MAPS_GATEWAY_PROFILE_ID }, routes: [{ route: 'api-key', available: true, missing: [] }] }]) as never,
    })
    if (stubDisc.status !== 'ready' || stubDisc.availableRoutes[0] !== 'api-key') throw new Error(`unexpected override discovery: ${JSON.stringify(stubDisc)}`)
  }
}

export function testGoogleMapsMcpGeometryAndGraphDataProjections() {
  const decoded = decodeGoogleMapsPolyline5ToLngLatPairs('_p~iF~ps|U_ulLnnqC_mqNvxq`@')
  const expectedE5 = [
    [-120.2, 38.5],
    [-120.95, 40.7],
    [-126.453, 43.252],
  ]
  if (JSON.stringify(decoded) !== JSON.stringify(expectedE5)) {
    throw new Error(`E5 polyline mismatch: got ${JSON.stringify(decoded)}, expected ${JSON.stringify(expectedE5)}`)
  }

  // Coordinate order swap, antimeridian viewport round-trip, and 360-degree full-globe span
  const pt = googleMapsLatLngToLngLat({ latitude: 1.2834, longitude: 103.8607 })
  if (pt[0] !== 103.8607 || pt[1] !== 1.2834) {
    throw new Error(`LatLng -> [lng, lat] swap failed: ${JSON.stringify(pt)}`)
  }
  const datelineBounds = googleMapsViewportToBounds({
    low: { latitude: -20, longitude: 170 },
    high: { latitude: 20, longitude: -170 },
  })
  if (datelineBounds[0][0] !== 170 || datelineBounds[1][0] !== 190) {
    throw new Error(`expected dateline east=190, got ${JSON.stringify(datelineBounds)}`)
  }
  const roundtripVp = boundsToGoogleMapsViewport(datelineBounds)
  if (roundtripVp.low.longitude !== 170 || roundtripVp.high.longitude !== -170) {
    throw new Error(`expected viewport wrap back to [-180, 180], got ${JSON.stringify(roundtripVp)}`)
  }
  const fullWorldVp = boundsToGoogleMapsViewport([
    [0, -10],
    [360, 10],
  ])
  if (fullWorldVp.low.longitude !== -180 || fullWorldVp.high.longitude !== 180) {
    throw new Error(`expected 360-degree bounds to map to [-180, 180], got ${JSON.stringify(fullWorldVp)}`)
  }

  // Surface Terms §3.2.3(e) guard
  if (assertGoogleMapsRenderViewPolicy('2d-svg') !== '2d-svg') {
    throw new Error('expected 2d-svg local view to be allowed')
  }
  assertThrows(
    () => assertGoogleMapsRenderViewPolicy('grabmaps'),
    /3\.2\.3\(e\)/,
    'non-Google tile surface rejection',
  )

  // Places + WALK Route + ephemeral content_token stripping + snake_case aliases through parseGraph
  const mcpReply = {
    structuredContent: {
      summary: 'Found [0] Marina Bay Sands along walking route.',
      content_token: 'ephemeral_ui_kit_token_must_not_persist',
      results: [
        {
          place: {
            place: 'places/ChIJ483Qk9YX2jERA0VOQV7d1tY',
            id: 'ChIJ483Qk9YX2jERA0VOQV7d1tY',
            displayName: { text: 'Marina Bay Sands' },
            lat_lng: { latitude: 1.2834, longitude: 103.8607 },
            google_maps_links: {
              place_url: 'https://www.google.com/maps/place/?q=place_id:ChIJ483Qk9YX2jERA0VOQV7d1tY',
            },
            attribution: { title: 'Google Maps', url: 'https://www.google.com/maps' },
          },
          detour_summary: { detour_duration: '120s', localized_detour_distance: '0.4 km' },
        },
      ],
      travel_mode: 'WALK',
      routes: [
        {
          distance_meters: 850,
          static_duration: { seconds: 620, nanos: 0 },
          encoded_polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
          attribution: { title: 'Google Maps' },
        },
      ],
    },
  }
  const parsed = parseGraph('maps-mcp-result.json', JSON.stringify(mcpReply))
  const serialized = JSON.stringify(parsed.data)
  if (serialized.includes('ephemeral_ui_kit_token_must_not_persist')) {
    throw new Error('ephemeral contentToken must be omitted from persisted GraphData')
  }
  if (parsed.data.context !== 'google-maps-mcp') {
    throw new Error(`expected google-maps-mcp GraphData context, got ${parsed.data.context}`)
  }
  const meta = parsed.data.metadata as Record<string, unknown>
  if (
    meta.ephemeralContentTokenOmitted !== true
    || meta.nonGoogleBaseMapOverlayAllowed !== false
    || meta.walkingBetaWarning !== GOOGLE_MAPS_MCP_WALKING_BETA_WARNING
    || !parsed.diag.warnings.includes(GOOGLE_MAPS_MCP_WALKING_BETA_WARNING)
  ) {
    throw new Error(`missing required Google Maps metadata/warnings: ${JSON.stringify(meta)}`)
  }
  const placeNode = parsed.data.nodes.find(n => n.type === 'Place')
  if (!placeNode || (placeNode.properties?.placeId as string) !== 'ChIJ483Qk9YX2jERA0VOQV7d1tY') {
    throw new Error(`missing projected Place node: ${JSON.stringify(parsed.data.nodes)}`)
  }
  const detour = placeNode.properties?.detourSummary as Record<string, unknown> | undefined
  if (detour?.detourDurationSeconds !== 120 || detour?.localizedDetourDistance !== '0.4 km') {
    throw new Error(`missing snake_case detourSummary projection: ${JSON.stringify(detour)}`)
  }
  const attr = placeNode.properties?.attribution as Record<string, unknown>
  if (attr?.provider !== GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT || attr.translate !== 'no' || attr.noWrap !== true) {
    throw new Error(`missing required Google Maps attribution fields: ${JSON.stringify(attr)}`)
  }

  // Multi-domain lookup_weather attributions + daily top-level weather fields + snake_case URL resolution
  const weatherAndResolve = tryBuildGoogleMapsMcpGraphDataFromJson({
    name: 'weather-resolve.json',
    json: {
      returned_location: { lat_lng: { latitude: 35.6762, longitude: 139.6503 }, address: 'Tokyo, Japan' },
      time_zone: { id: 'Asia/Tokyo' },
      attribution: { title: 'Japan Meteorological Agency', url: 'https://www.jma.go.jp' },
      max_temperature: { degrees: 14, unit: 'CELSIUS' },
      air_quality: { attribution: { title: 'Ministry of the Environment', url: 'https://www.env.go.jp' } },
      pollen: { attribution: { title: 'Pollen Network' } },
      entities: [{ place: 'places/ChIJ51cu8IcbXWARiRtXIothAS4' }, {}],
      failed_requests: { '1': { code: 3, message: 'Failed to resolve Maps URL to a place.' } },
      save_to_maps_url: 'https://maps.google.co.jp/maps/@?api=1&map_action=map&shortlist=verbatim',
    },
  })
  if (!weatherAndResolve) throw new Error('expected weather + resolve payload to project')
  const weatherNode = weatherAndResolve.graphData.nodes.find(n => n.type === 'WeatherObservation')
  const weatherAttr = weatherNode?.properties?.attribution as { creditText?: string; sources?: Array<{ title: string }> } | undefined
  if (
    !weatherAttr?.creditText?.includes('Japan Meteorological Agency')
    || !weatherAttr.creditText.includes('Ministry of the Environment')
    || !weatherAttr.creditText.includes('Pollen Network')
    || weatherAttr.sources?.length !== 3
  ) {
    throw new Error(`expected multi-domain weather attributions to be preserved, got ${JSON.stringify(weatherAttr)}`)
  }
  if (
    (weatherAndResolve.graphData.metadata as Record<string, unknown>).saveToMapsUrl
    !== 'https://maps.google.co.jp/maps/@?api=1&map_action=map&shortlist=verbatim'
  ) {
    throw new Error('expected regional saveToMapsUrl to be preserved verbatim')
  }
  if (!weatherAndResolve.warnings.some(w => w.includes('Failed to resolve Maps URL'))) {
    throw new Error(`expected failedRequests diagnostic warning, got ${JSON.stringify(weatherAndResolve.warnings)}`)
  }
  assertThrows(
    () =>
      tryBuildGoogleMapsMcpGraphDataFromJson({
        name: 'bad-failed-index.json',
        json: {
          entities: [{ place: 'places/ChIJ51cu8IcbXWARiRtXIothAS4' }],
          failedRequests: { '5': { code: 3, message: 'Out of range' } },
        },
      }),
    /out of bounds/,
    'out-of-bounds failedRequests index',
  )

  const plainJson = parseGraphFromJson('plain.json', { nodes: [{ id: 'a', label: 'A', properties: {} }], edges: [] })
  if (plainJson.data.context === 'google-maps-mcp') {
    throw new Error('plain Graph JSON must not be claimed by Google Maps MCP adapter')
  }

  const gwProjected = tryBuildGoogleMapsMcpGraphDataFromJson({
    name: 'gw-projected.json',
    json: {
      provider: 'google-maps',
      tool: 'resolve_names',
      attribution: { text: 'Google Maps', sources: [{ title: 'Partner Directory', url: 'https://maps.google.com' }] },
      results: [
        { index: 0, resolved: true, id: 'ChIJabc', place: 'places/ChIJabc', resourceName: 'places/ChIJabc', confidence: 'HIGH', error: null },
        { index: 1, resolved: false, id: null, place: null, resourceName: null, confidence: null, error: { code: 5, message: 'Not found' } },
      ],
      routes: [{ distanceMeters: 400, duration: '300s', encodedPolyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' }],
      walkingBetaWarning: 'Walking routes are in beta.',
      saveToMapsUrl: 'https://maps.app.goo.gl/list1',
    },
  })
  if (!gwProjected || !gwProjected.warnings.includes(GOOGLE_MAPS_MCP_WALKING_BETA_WARNING) || !gwProjected.warnings.some(w => w.includes('Not found'))) {
    throw new Error(`expected gateway-projected resolve_names + walkingBetaWarning compatibility, got ${JSON.stringify(gwProjected)}`)
  }
}
