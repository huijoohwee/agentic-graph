import type { FlowDetails, SettingMeta } from '@/features/settings/types'
import type { VirtualSettingsEntry } from './byteplusSharedTextApiDocs'
import { buildSettingsRowAnchorId } from './settingsRowAnchor'
import {
  GOOGLE_MAPS_MCP_API_KEY_HEADER,
  GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
  GOOGLE_MAPS_MCP_CLOUD_SERVICE,
  GOOGLE_MAPS_MCP_DEMO_KEY_URL,
  GOOGLE_MAPS_MCP_DOC_AREA,
  GOOGLE_MAPS_MCP_DOCS_URL,
  GOOGLE_MAPS_MCP_ESSENTIALS_TOOLS,
  GOOGLE_MAPS_MCP_FREE_IDS_ONLY_TOOLS,
  GOOGLE_MAPS_MCP_OAUTH_SCOPE,
  GOOGLE_MAPS_MCP_OVERVIEW_URL,
  GOOGLE_MAPS_MCP_PLACEHOLDER_API_KEY_ENV,
  GOOGLE_MAPS_MCP_PLACEHOLDER_BEARER_ENV,
  GOOGLE_MAPS_MCP_PRO_ONLY_TOOLS,
  GOOGLE_MAPS_MCP_PROTOCOL_VERSION,
  GOOGLE_MAPS_MCP_PROVIDER_ID,
  GOOGLE_MAPS_MCP_REMOTE_URL,
  GOOGLE_MAPS_MCP_REST_BASE_URL,
  GOOGLE_MAPS_MCP_SERVER_KEY,
  GOOGLE_MAPS_MCP_SKU_CATALOG,
  GOOGLE_MAPS_MCP_TERMS_URL,
  GOOGLE_MAPS_MCP_TOOL_ANNOTATIONS,
  GOOGLE_MAPS_MCP_TOOL_NAMES,
  GOOGLE_MAPS_MCP_USER_PROJECT_HEADER,
  GOOGLE_MAPS_MCP_WALKING_BETA_WARNING,
} from '@/features/integrations/googleMapsMcpSsot'

export { GOOGLE_MAPS_MCP_DOC_AREA, GOOGLE_MAPS_MCP_DOCS_URL }

export const GOOGLE_MAPS_MCP_CODEX_CONFIG_KEY = 'googleMapsMcp.remote_config.codex'
export const GOOGLE_MAPS_MCP_REMOTE_CONFIG_KEY = 'googleMapsMcp.remote_config.generic'
export const GOOGLE_MAPS_MCP_READINESS_MANIFEST_KEY = 'googleMapsMcp.readiness_manifest'

type GoogleMapsMcpDocRow = {
  key: string
  typeLabel: string
  value: string | number | boolean
  responsibility: string
  notes?: string
  searchHints?: string[]
  tooltipDefaultValue?: string | number | boolean | null
}

const GOOGLE_MAPS_MCP_TOOLTIP_ROLE = 'Google Maps Experience MCP'

export function buildGoogleMapsCodexMcpAddCommand(): string {
  return `codex mcp add ${GOOGLE_MAPS_MCP_SERVER_KEY} --url '${GOOGLE_MAPS_MCP_REMOTE_URL}'`
}

export function buildGoogleMapsRemoteMcpConfigJson(): string {
  return JSON.stringify(
    {
      mcpServers: {
        [GOOGLE_MAPS_MCP_SERVER_KEY]: {
          type: 'streamable-http',
          url: GOOGLE_MAPS_MCP_REMOTE_URL,
          headers: {
            [GOOGLE_MAPS_MCP_API_KEY_HEADER]: `\${${GOOGLE_MAPS_MCP_PLACEHOLDER_API_KEY_ENV}}`,
          },
        },
      },
    },
    null,
    2,
  )
}

export function buildGoogleMapsMcpReadinessManifestJson(): string {
  return JSON.stringify(
    {
      googleMapsExperienceMcp: {
        providerId: GOOGLE_MAPS_MCP_PROVIDER_ID,
        cloudService: GOOGLE_MAPS_MCP_CLOUD_SERVICE,
        docsUrl: GOOGLE_MAPS_MCP_DOCS_URL,
        overviewUrl: GOOGLE_MAPS_MCP_OVERVIEW_URL,
        demoKeyUrl: GOOGLE_MAPS_MCP_DEMO_KEY_URL,
        termsUrl: GOOGLE_MAPS_MCP_TERMS_URL,
        mcpServer: {
          remoteUrl: GOOGLE_MAPS_MCP_REMOTE_URL,
          restBaseUrl: GOOGLE_MAPS_MCP_REST_BASE_URL,
          transport: 'streamable-http',
          protocolVersion: GOOGLE_MAPS_MCP_PROTOCOL_VERSION,
          authModes: [
            { header: GOOGLE_MAPS_MCP_API_KEY_HEADER, envPlaceholder: GOOGLE_MAPS_MCP_PLACEHOLDER_API_KEY_ENV },
            {
              header: 'Authorization: Bearer',
              oauthScope: GOOGLE_MAPS_MCP_OAUTH_SCOPE,
              optionalHeader: GOOGLE_MAPS_MCP_USER_PROJECT_HEADER,
              envPlaceholder: GOOGLE_MAPS_MCP_PLACEHOLDER_BEARER_ENV,
            },
          ],
          tools: GOOGLE_MAPS_MCP_TOOL_NAMES,
          annotations: GOOGLE_MAPS_MCP_TOOL_ANNOTATIONS,
        },
        skus: GOOGLE_MAPS_MCP_SKU_CATALOG,
        toolTiers: {
          freeIdsOnly: GOOGLE_MAPS_MCP_FREE_IDS_ONLY_TOOLS,
          essentialsDefault: GOOGLE_MAPS_MCP_ESSENTIALS_TOOLS,
          proOnly: GOOGLE_MAPS_MCP_PRO_ONLY_TOOLS,
        },
        boundaries: {
          providerHardCapUsd: 0,
          proSkuBlockedByDefault: true,
          browserStoresCredentials: false,
          urlQueryKeyForbidden: true,
          requiredAttributionText: GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
          walkingBetaWarning: GOOGLE_MAPS_MCP_WALKING_BETA_WARNING,
          nonGoogleBaseMapOverlayAllowed: false,
          modelTrainingAllowed: false,
          ephemeralContentTokenPersisted: false,
        },
      },
    },
    null,
    2,
  )
}

const GOOGLE_MAPS_MCP_DOC_ROWS: ReadonlyArray<GoogleMapsMcpDocRow> = [
  {
    key: 'server_key',
    typeLabel: 'string',
    value: GOOGLE_MAPS_MCP_SERVER_KEY,
    responsibility: 'MCP server key inside mcpServers for Google Maps Experience agent tools.',
    searchHints: ['mcpServers', GOOGLE_MAPS_MCP_SERVER_KEY, 'maps experience'],
  },
  {
    key: 'remote.url',
    typeLabel: 'url',
    value: GOOGLE_MAPS_MCP_REMOTE_URL,
    responsibility: 'Global Google Maps Experience MCP Streamable HTTP endpoint.',
    notes: 'Single global HTTPS endpoint shared across Essentials and Pro SKUs; never append ?key= to the MCP URL.',
    searchHints: ['streamable-http', GOOGLE_MAPS_MCP_REMOTE_URL, 'mapstools'],
  },
  {
    key: 'cloud.service',
    typeLabel: 'string',
    value: GOOGLE_MAPS_MCP_CLOUD_SERVICE,
    responsibility: 'Google Cloud service identifier enabled for Maps Experience agent tools.',
    notes: 'Listed under Google MCP servers; does not require IAM roles/mcp.toolUser or dynamic OAuth client registration.',
    searchHints: ['gcloud services enable', GOOGLE_MAPS_MCP_CLOUD_SERVICE],
  },
  {
    key: 'transport.protocol',
    typeLabel: 'transport',
    value: `streamable-http POST (${GOOGLE_MAPS_MCP_PROTOCOL_VERSION})`,
    responsibility: 'Stateless MCP 2026-07-28 POST transport accepting JSON or SSE responses.',
    notes: 'MCP tools/call arguments use snake_case; structuredContent and JSON text outputs use lowerCamelCase.',
    searchHints: ['streamable-http', GOOGLE_MAPS_MCP_PROTOCOL_VERSION, 'snake_case', 'lowerCamelCase'],
  },
  {
    key: 'auth.modes',
    typeLabel: 'security note',
    value: `${GOOGLE_MAPS_MCP_API_KEY_HEADER} or OAuth 2.0 Bearer (${GOOGLE_MAPS_MCP_OAUTH_SCOPE})`,
    responsibility: 'Mutually exclusive host-managed authentication modes for mapstools.googleapis.com.',
    notes: `Optional ${GOOGLE_MAPS_MCP_USER_PROJECT_HEADER} sets quota project on OAuth/ADC calls; missing or dual credentials fail closed and browser state never stores keys or tokens.`,
    searchHints: [GOOGLE_MAPS_MCP_API_KEY_HEADER, GOOGLE_MAPS_MCP_OAUTH_SCOPE, GOOGLE_MAPS_MCP_USER_PROJECT_HEADER, 'maps demo key'],
  },
  {
    key: 'budget.zero_cap',
    typeLabel: 'guard',
    value: 'reserve(effect) with freeTier=true, providerHardCapUsd=0, reservedCalls=1, proSkuBlockedByDefault=true',
    responsibility: 'Enforce ADLC $0 hard-cap reservation in agentic-gateway before any MCP POST request.',
    notes: 'Monthly free allowances alone are not $0 proof; use $0 unlimited resolution tools, a no-billing Maps Demo Key, or host-verified hard quota caps. Pro SKU triggers fail closed unless explicitly covered by $0 hard-cap proof.',
    searchHints: ['providerHardCapUsd', 'reserve', 'zero-cost-cap', 'Maps Grounding Pro', 'Maps Demo Key'],
  },
  {
    key: 'sku.tiers',
    typeLabel: 'policy',
    value: 'free_ids_only ($0 unlimited, 600 QPM) | essentials (10k free/mo, 300 QPM) | pro (5k free/mo, 300 QPM, blocked by default)',
    responsibility: 'SKU classification enforced before reservation and dispatch.',
    notes: 'Pro triggers: search_along_route, search_places page_size>=6 or include_extended_details=true, compute_routes TRAFFIC_AWARE_OPTIMAL or >=11 intermediate_waypoints, lookup_weather POLLEN or historical AIR_QUALITY.',
    searchHints: ['635D-A9DD-C520', '8CD0-1602-5324', '9A04-4753-07E4', 'sku tier'],
  },
  {
    key: 'attribution.policy',
    typeLabel: 'policy',
    value: `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} (translate="no", nowrap) + place/source links + WALK beta warning`,
    responsibility: 'Mandatory Google Maps Platform attribution, link preservation, and surface restrictions.',
    notes: 'Preserve verbatim saveToMapsUrl and placeUrl; omit ephemeral 10-minute contentToken from persisted GraphData; never overlay grounded Places/Routes content on non-Google third-party tile maps or train models.',
    searchHints: ['Google Maps attribution', 'saveToMapsUrl', 'contentToken', 'walking beta', '2d-svg'],
  },
  {
    key: 'tool.search_places',
    typeLabel: 'tool',
    value: 'search_places',
    responsibility: 'Grounded text place search returning summary citations, PlaceView locations, links, and attribution.',
    notes: 'Essentials for page_size 1..5 with include_extended_details=false; shifts to Pro at page_size 6..10 or include_extended_details=true.',
    searchHints: ['search_places', 'text_query', 'location_bias', 'PlaceView'],
  },
  {
    key: 'tool.search_along_route',
    typeLabel: 'tool',
    value: 'search_along_route',
    responsibility: 'Search places along a route via retrieval_token, route_endpoints, or E5 encoded_polyline.',
    notes: 'Always Maps Grounding Pro (blocked by default without $0 hard-cap proof); supports DRIVE, WALK, and BICYCLE only.',
    searchHints: ['search_along_route', 'detourSummary', 'retrieval_token', 'route_endpoints'],
  },
  {
    key: 'tool.compute_routes',
    typeLabel: 'tool',
    value: 'compute_routes',
    responsibility: 'Compute distance, duration, optional E5 encodedPolyline, and DRIVE retrievalToken between waypoints.',
    notes: 'Essentials by default; shifts to Pro with ROUTING_PREFERENCE_TRAFFIC_AWARE_OPTIMAL or 11..25 intermediate_waypoints. WALK routes require beta pedestrian warning.',
    searchHints: ['compute_routes', 'encodedPolyline', 'travel_mode', 'origin', 'destination'],
  },
  {
    key: 'tool.lookup_weather',
    typeLabel: 'tool',
    value: 'lookup_weather',
    responsibility: 'Current, hourly, and daily WEATHER, AIR_QUALITY, and POLLEN conditions by location and local civil date/hour.',
    notes: 'Requires date whenever hour is set; POLLEN and past or timezone-ambiguous (UTC+14 horizon) AIR_QUALITY shift to Pro and fail closed without $0 hard-cap proof.',
    searchHints: ['lookup_weather', 'AIR_QUALITY', 'POLLEN', 'units_system'],
  },
  {
    key: 'tool.resolve_names',
    typeLabel: 'tool',
    value: 'resolve_names',
    responsibility: 'Batch-resolve 1..20 specific place or address names to stable places/{id} identifiers ($0 unlimited, 600 QPM).',
    notes: 'Accepts optional viewport location_bias ({ low, high }) or 2-letter region_code; returns confidence, failedRequests, and verbatim saveToMapsUrl.',
    searchHints: ['resolve_names', 'places/{id}', 'saveToMapsUrl', 'viewport'],
  },
  {
    key: 'tool.resolve_maps_urls',
    typeLabel: 'tool',
    value: 'resolve_maps_urls',
    responsibility: 'Batch-resolve 1..20 single-place Google Maps URLs to stable places/{id} identifiers ($0 unlimited, 600 QPM).',
    notes: 'Returns 1:1 index-aligned entities, optional failedRequests, and verbatim saveToMapsUrl.',
    searchHints: ['resolve_maps_urls', 'maps.app.goo.gl', 'saveToMapsUrl'],
  },
  {
    key: 'remote_config.codex',
    typeLabel: 'command',
    value: buildGoogleMapsCodexMcpAddCommand(),
    responsibility: 'Codex-ready MCP add command targeting the hosted Google Maps Experience MCP endpoint without secrets.',
    searchHints: ['codex mcp add', GOOGLE_MAPS_MCP_REMOTE_URL],
  },
  {
    key: 'remote_config.generic',
    typeLabel: 'object',
    value: buildGoogleMapsRemoteMcpConfigJson(),
    responsibility: 'Generic Streamable HTTP mcpServers JSON template with host-owned env placeholder only.',
    notes: 'Credentials remain in host environment or agentic-gateway reserve(effect) grants, never in browser storage.',
    searchHints: ['mcpServers', 'streamable-http', GOOGLE_MAPS_MCP_PLACEHOLDER_API_KEY_ENV],
  },
  {
    key: 'readiness_manifest',
    typeLabel: 'object',
    value: buildGoogleMapsMcpReadinessManifestJson(),
    responsibility: 'Agent-readable Google Maps Experience MCP contract, SKU tiers, and ADLC $0 hard-cap boundaries.',
    searchHints: ['readiness manifest', 'geo/google-maps-mcp', 'agentic-gateway', 'agentic-geo'],
  },
  {
    key: 'docs.reference_url',
    typeLabel: 'url',
    value: GOOGLE_MAPS_MCP_DOCS_URL,
    responsibility: 'Canonical Google Maps Experience agent tools MCP reference documentation.',
    searchHints: ['Maps Experience MCP docs', GOOGLE_MAPS_MCP_DOCS_URL],
  },
  {
    key: 'docs.demo_key_url',
    typeLabel: 'url',
    value: GOOGLE_MAPS_MCP_DEMO_KEY_URL,
    responsibility: 'No-billing Google Maps Demo Key documentation with $0 hard daily pause for prototyping.',
    searchHints: ['Maps Demo Key', GOOGLE_MAPS_MCP_DEMO_KEY_URL],
  },
]

const toBaseType = (typeLabel: string): SettingMeta['type'] => {
  const normalized = String(typeLabel || '').trim().toLowerCase()
  if (normalized.includes('boolean')) return 'boolean'
  if (normalized.includes('integer') || normalized.includes('float') || normalized.includes('number')) return 'number'
  if (normalized.includes('object') || normalized.includes('[]') || normalized.includes('manifest')) return 'json'
  return 'string'
}

export function getGoogleMapsMcpApiRowAnchorId(rowKey: string): string {
  return buildSettingsRowAnchorId('mcp-row-google-maps', rowKey)
}

export const GOOGLE_MAPS_MCP_DOC_ENTRIES: ReadonlyArray<VirtualSettingsEntry> =
  GOOGLE_MAPS_MCP_DOC_ROWS.map(row => {
    const details: FlowDetails = {
      area: GOOGLE_MAPS_MCP_DOC_AREA,
      responsibility: row.responsibility,
      notes: row.notes || '',
      modules: [
        'Google Maps Experience MCP',
        'canvas/src/features/panels/views/googleMapsMcpApiDocs.ts',
        'canvas/src/features/geospatial/googleMapsMcpGateway.ts',
        'canvas/src/lib/graph/io/googleMapsMcp.ts',
      ],
      classes: ['Configuration'],
      functions: [],
      imports: ['agentic-gateway/provider-profiles', 'agentic-geo/core', 'agentic-geo/routes'],
    }
    return {
      meta: {
        key: `googleMapsMcp.${row.key}`,
        type: toBaseType(row.typeLabel),
        source: 'backendEnv',
        read: () => row.value,
      },
      value: row.value,
      typeLabel: row.typeLabel,
      tooltipRole: GOOGLE_MAPS_MCP_TOOLTIP_ROLE,
      tooltipDefaultValue: row.tooltipDefaultValue,
      searchHints: [
        'google maps experience mcp configuration',
        'mapstools.googleapis.com',
        'places routes weather mcp',
        row.key,
        ...(row.searchHints || []),
      ],
      details,
    }
  })
