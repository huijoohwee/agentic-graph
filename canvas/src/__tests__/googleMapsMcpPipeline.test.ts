import { parseGraph, parseGraphFromJson } from '@/lib/graph/io/adapter'
import {
  GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
  GOOGLE_MAPS_MCP_OAUTH_SCOPE,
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
    urls: ['https://maps.app.goo.gl/abc123'],
  })
  if (freeUrls.skuTier !== 'free_ids_only') {
    throw new Error(`expected resolve_maps_urls to classify as free_ids_only, got ${freeUrls.skuTier}`)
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
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall(
        'lookup_weather',
        {
          location: { lat_lng: { latitude: 35.6762, longitude: 139.6503 } },
          capabilities: ['AIR_QUALITY'],
          date: { year: 2026, month: 12, day: 1 },
        },
        { referenceLocalDateTime: { year: 2026, month: 12, day: 5 } },
      ),
    /MAPS_MCP_PRO_SKU_BLOCKED/,
    'lookup_weather past AIR_QUALITY without Pro proof',
  )

  // Explicit $0 hard-cap proof admits Pro tool validation (including base64-padded street-address Place IDs)
  const proAdmitted = validateGoogleMapsMcpToolCall(
    'search_along_route',
    {
      text_query: 'coffee',
      route_endpoints: {
        origin: { place_id: 'Ei1NYXJpbmEgQmF5IFNhbmRzLCBZaW5nYW4gQm91bGV2YXJkLCBTaW5nYXBvcmU==' },
        destination: { place_id: 'ChIJ483Qk9YX2jERA0VOQV7d1tY' },
      },
      travel_mode: 'WALK',
    },
    { allowProUnderZeroCapProof: true },
  )
  if (proAdmitted.skuTier !== 'pro') {
    throw new Error(`expected admitted search_along_route to retain pro tier, got ${proAdmitted.skuTier}`)
  }
  assertThrows(
    () =>
      validateGoogleMapsMcpToolCall('compute_routes', {
        origin: { place_id: 'places/ChIJ483Qk9YX2jERA0VOQV7d1tY' },
        destination: { address: 'Changi Airport' },
      }),
    /MAPS_MCP_INVALID_WAYPOINT/,
    'places/ resource prefix inside bare place_id waypoint',
  )

  // Protocol & schema rejections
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

  // Optional undefined fields on apiKey grant are accepted cleanly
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

  // Against pinned a23bf79 runtime, fails closed with provider_profile_pending_release and zero fetch calls
  let fetchCalled = false
  const pending = await callGoogleMapsMcpViaGateway(
    {
      authMode: 'api-key',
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

  // With injected gateway override matching agentic-gateway's new profile, executes cleanly under $0 reservation
  const discovery = discoverGoogleMapsMcpProfile(
    [GOOGLE_MAPS_HOST_FACT_API_KEY, GOOGLE_MAPS_HOST_FACT_ZERO_COST_CAP],
    {
      discoverProviderProfiles: (() => [
        {
          manifest: { id: GOOGLE_MAPS_GATEWAY_PROFILE_ID },
          routes: [
            { route: 'api-key', available: true, missing: [] },
            { route: 'oauth', available: false, missing: ['google-maps-oauth'] },
          ],
        },
      ]) as never,
    },
  )
  if (
    !discovery.profilePresentInPinnedGateway
    || discovery.status !== 'ready'
    || discovery.availableRoutes[0] !== 'api-key'
    || discovery.routes.length !== 2
  ) {
    throw new Error(`unexpected discovery result: ${JSON.stringify(discovery)}`)
  }

  let reservedGrantVerified = false
  const connected = await callGoogleMapsMcpViaGateway(
    {
      projectId: 'agentic-maps-demo',
      authMode: 'oauth-bearer',
      nowMs: () => now,
      reserve: async eff => ({
        effect: eff,
        freeTier: true,
        providerHardCapUsd: 0,
        reservedCalls: 1,
        expiresAt: now + 15_000,
        bearerToken: 'valid_oauth_bearer_token',
        oauthScope: GOOGLE_MAPS_MCP_OAUTH_SCOPE,
      }),
      gatewayOverrides: {
        createHostedMcpGateway: (async (bindings: Array<{ reserve: (e: GoogleMapsReservationEffect) => Promise<unknown> }>) => ({
          callTool: async (req: { provider: string; tool: string; arguments: Record<string, unknown> }) => {
            const eff: GoogleMapsReservationEffect = Object.freeze({
              provider: req.provider,
              scope: 'agentic-maps-demo',
              endpoint: GOOGLE_MAPS_MCP_REMOTE_URL,
              tool: req.tool,
              skuTier: 'free_ids_only',
              argumentsJson: JSON.stringify(req.arguments),
            })
            await bindings[0]!.reserve(eff)
            reservedGrantVerified = true
            return {
              structuredContent: {
                results: [{ entity: { place: 'places/ChIJzV2p9pMZ2jER123456' }, confidence: 'HIGH' }],
                saveToMapsUrl: 'https://www.google.com/maps/@?api=1&map_action=map',
              },
            }
          },
        })) as never,
      },
    },
    {
      tool: 'resolve_names',
      arguments: { queries: [{ text: 'Gardens by the Bay' }] },
    },
  )
  if (!connected.ok || !reservedGrantVerified || connected.skuTier !== 'free_ids_only') {
    throw new Error(`expected connected gateway call to succeed after $0 reservation, got ${JSON.stringify(connected)}`)
  }
}

export function testGoogleMapsMcpGeometryAndGraphDataProjections() {
  // Canonical Google E5 polyline vector: _p~iF~ps|U_ulLnnqC_mqNvxq`@
  const decoded = decodeGoogleMapsPolyline5ToLngLatPairs('_p~iF~ps|U_ulLnnqC_mqNvxq`@')
  const expectedE5 = [
    [-120.2, 38.5],
    [-120.95, 40.7],
    [-126.453, 43.252],
  ]
  if (JSON.stringify(decoded) !== JSON.stringify(expectedE5)) {
    throw new Error(`E5 polyline mismatch: got ${JSON.stringify(decoded)}, expected ${JSON.stringify(expectedE5)}`)
  }

  // Coordinate order swap & antimeridian viewport round-trip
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

  // Surface Terms §3.2.3(e) guard
  if (assertGoogleMapsRenderViewPolicy('2d-svg') !== '2d-svg') {
    throw new Error('expected 2d-svg local view to be allowed')
  }
  assertThrows(
    () => assertGoogleMapsRenderViewPolicy('grabmaps'),
    /3\.2\.3\(e\)/,
    'non-Google tile surface rejection',
  )

  // Places + WALK Route + ephemeral contentToken stripping through parseGraph / adapter
  const mcpReply = {
    structuredContent: {
      summary: 'Found [0] Marina Bay Sands along walking route.',
      contentToken: 'ephemeral_ui_kit_token_must_not_persist',
      places: [
        {
          place: 'places/ChIJ483Qk9YX2jERA0VOQV7d1tY',
          id: 'ChIJ483Qk9YX2jERA0VOQV7d1tY',
          displayName: 'Marina Bay Sands',
          location: { latitude: 1.2834, longitude: 103.8607 },
          googleMapsLinks: {
            placeUrl: 'https://www.google.com/maps/place/?q=place_id:ChIJ483Qk9YX2jERA0VOQV7d1tY',
          },
          attribution: { title: 'Google Maps', url: 'https://www.google.com/maps' },
        },
      ],
      travelMode: 'WALK',
      routes: [
        {
          distanceMeters: 850,
          duration: '620s',
          encodedPolyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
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
  const attr = placeNode.properties?.attribution as Record<string, unknown>
  if (attr?.provider !== GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT || attr.translate !== 'no' || attr.noWrap !== true) {
    throw new Error(`missing required Google Maps attribution fields: ${JSON.stringify(attr)}`)
  }

  // Weather + URL resolution projection
  const weatherAndResolve = tryBuildGoogleMapsMcpGraphDataFromJson({
    name: 'weather-resolve.json',
    json: {
      returnedLocation: { latLng: { latitude: 35.6762, longitude: 139.6503 }, address: 'Tokyo, Japan' },
      timeZone: 'Asia/Tokyo',
      weather: { attribution: { title: 'Google Maps' } },
      entities: [{ place: 'places/ChIJ51cu8IcbXWARiRtXIothAS4' }, {}],
      failedRequests: { '1': { code: 3, message: 'Failed to resolve Maps URL to a place.' } },
      saveToMapsUrl: 'https://www.google.com/maps/@?api=1&map_action=map&shortlist=verbatim',
    },
  })
  if (!weatherAndResolve) throw new Error('expected weather + resolve payload to project')
  if (
    (weatherAndResolve.graphData.metadata as Record<string, unknown>).saveToMapsUrl
    !== 'https://www.google.com/maps/@?api=1&map_action=map&shortlist=verbatim'
  ) {
    throw new Error('expected saveToMapsUrl to be preserved verbatim')
  }
  if (!weatherAndResolve.warnings.some(w => w.includes('Failed to resolve Maps URL'))) {
    throw new Error(`expected failedRequests diagnostic warning, got ${JSON.stringify(weatherAndResolve.warnings)}`)
  }

  // Non-Google JSON stays untouched by Google Maps projector
  const plainJson = parseGraphFromJson('plain.json', { nodes: [{ id: 'a', label: 'A', properties: {} }], edges: [] })
  if (plainJson.data.context === 'google-maps-mcp') {
    throw new Error('plain Graph JSON must not be claimed by Google Maps MCP adapter')
  }
}
