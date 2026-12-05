import type { GraphData, GraphEdge, GraphNode, JSONValue } from '@/lib/graph/types'
import { hashStringToHex } from '@/lib/hash/stringHash'
import { isPlainObject } from '@/lib/graph/value'
import {
  GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
  GOOGLE_MAPS_MCP_WALKING_BETA_WARNING,
} from '@/features/integrations/googleMapsMcpSsot'
import {
  geographicBounds,
  normalizeRegionalPoiLongitude,
  sphericalDistanceMeters,
} from 'agentic-geo/core'
import { decodePolyline6ToLngLatPairs } from 'agentic-geo/routes'

export type LngLatTuple = [number, number]
export type GoogleMapsLatLng = Readonly<{ latitude: number; longitude: number }>
export type GoogleMapsViewport = Readonly<{ low: GoogleMapsLatLng; high: GoogleMapsLatLng }>
export type GeographicBoundsTuple = [[number, number], [number, number]]
export type GoogleMapsAttributionSource = Readonly<{ title: string; url: string | null }>

export const GOOGLE_MAPS_ALLOWED_LOCAL_VIEWS = Object.freeze(['2d-svg', 'offline-directory'] as const)

const EARTH_RADIUS_METERS = 6_371_008.8
const CONFIDENCE_LEVELS = new Set(['HIGH', 'MEDIUM', 'CONFIDENCE_UNSPECIFIED'])
const GOOGLE_MAPS_HOST_PATTERN = /^(?:www\.|maps\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/
const TOP_WEATHER_KEYS = [
  'weatherCondition', 'weather_condition', 'temperature', 'feelsLikeTemperature', 'feels_like_temperature',
  'maxTemperature', 'max_temperature', 'minTemperature', 'min_temperature', 'precipitation', 'wind',
  'sunEvents', 'sun_events', 'moonEvents', 'moon_events', 'relativeHumidity', 'relative_humidity', 'uvIndex', 'uv_index',
] as const
const LINK_FIELD_ALIASES = [
  ['placeUrl', 'place_url', 'placeUri', 'place_uri'],
  ['directionsUrl', 'directions_url', 'directionsUri', 'directions_uri'],
  ['reviewsUrl', 'reviews_url', 'reviewsUri', 'reviews_uri'],
  ['photosUrl', 'photos_url', 'photosUri', 'photos_uri'],
  ['writeAReviewUrl', 'write_a_review_url', 'writeAReviewUri', 'write_a_review_uri'],
] as const

const cleanZero = (value: number): number => (Object.is(value, -0) ? 0 : value)

const sanitizeHttpsUrl = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = new URL(raw.trim())
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : null
  } catch {
    return null
  }
}

const isGoogleMapsHostUrl = (raw: unknown): string | null => {
  const href = sanitizeHttpsUrl(raw)
  if (!href) return null
  const parsed = new URL(href)
  const host = parsed.hostname.toLowerCase()
  if (host === 'maps.app.goo.gl') return parsed.pathname.length > 1 ? href : null
  if (host === 'goo.gl') return parsed.pathname.startsWith('/maps/') && parsed.pathname.length > 6 ? href : null
  return GOOGLE_MAPS_HOST_PATTERN.test(host) ? href : null
}

export function assertGoogleMapsRenderViewPolicy(
  viewId: string,
  options: { allowGoogleBasemap?: boolean } = {},
): string {
  const trimmed = String(viewId || '').trim()
  if ((GOOGLE_MAPS_ALLOWED_LOCAL_VIEWS as readonly string[]).includes(trimmed)) return trimmed
  if (options.allowGoogleBasemap === true) return trimmed
  throw new TypeError(
    `Google Maps grounded content cannot overlay third-party tile surface "${trimmed}" per Google Maps Platform Terms section 3.2.3(e)`,
  )
}

export function googleMapsLatLngToLngLat(latLng: unknown): LngLatTuple {
  if (!isPlainObject(latLng)) throw new TypeError('Expected Google Maps LatLng { latitude, longitude }')
  const { latitude: lat, longitude: lng } = latLng as Record<string, unknown>
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new RangeError('Google Maps LatLng coordinates outside finite WGS84 bounds')
  }
  return [lng === 180 ? 180 : cleanZero(normalizeRegionalPoiLongitude(lng)), cleanZero(lat)]
}

export function googleMapsViewportToBounds(viewport: unknown): GeographicBoundsTuple {
  if (!isPlainObject(viewport)) throw new TypeError('Expected Google Maps Viewport { low, high }')
  const low = googleMapsLatLngToLngLat((viewport as Record<string, unknown>).low)
  const high = googleMapsLatLngToLngLat((viewport as Record<string, unknown>).high)
  if (low[1] > high[1]) throw new RangeError('Google Maps Viewport low.latitude cannot exceed high.latitude')
  const east = high[0] < low[0] ? high[0] + 360 : high[0]
  return [[cleanZero(low[0]), cleanZero(low[1])], [cleanZero(east), cleanZero(high[1])]]
}

export function boundsToGoogleMapsViewport(bounds: GeographicBoundsTuple): GoogleMapsViewport {
  const [[west, south], [east, north]] = bounds
  if (![west, south, east, north].every(Number.isFinite) || Math.abs(south) > 90 || Math.abs(north) > 90 || south > north || west > east || east - west > 360) {
    throw new RangeError('Invalid geographic bounds for Google Maps Viewport')
  }
  const span = east - west
  let lowLon = -180
  let highLon = 180
  if (span < 360) {
    lowLon = west === 180 ? 180 : normalizeRegionalPoiLongitude(west)
    const wrappedEast = normalizeRegionalPoiLongitude(east)
    highLon = span === 0 ? lowLon : wrappedEast === -180 && lowLon < 180 && lowLon + span === 180 ? 180 : wrappedEast
  }
  return Object.freeze({
    low: Object.freeze({ latitude: cleanZero(south), longitude: cleanZero(lowLon) }),
    high: Object.freeze({ latitude: cleanZero(north), longitude: cleanZero(highLon) }),
  })
}

export function decodeGoogleMapsPolyline5ToLngLatPairs(encoded: string): LngLatTuple[] {
  if (typeof encoded !== 'string' || !encoded.trim() || /\s/.test(encoded)) {
    throw new TypeError('Expected a non-empty Google Maps E5 encodedPolyline string')
  }
  return decodePolyline6ToLngLatPairs(encoded, { strict: true }).map(([lng6, lat6]) => {
    const lng = cleanZero(Math.round(lng6 * 1e6) / 1e5)
    const lat = cleanZero(Math.round(lat6 * 1e6) / 1e5)
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
      throw new RangeError('Google Maps E5 polyline coordinate outside WGS84 bounds')
    }
    return [lng, lat]
  })
}

const measurePolylineMeters = (coords: ReadonlyArray<LngLatTuple>): number => {
  let total = 0
  for (let i = 1; i < coords.length; i += 1) total += sphericalDistanceMeters(coords[i - 1]!, coords[i]!, EARTH_RADIUS_METERS)
  return coords.length < 2 ? 0 : Math.round(total)
}

const parseDurationSeconds = (raw: unknown): number | null => {
  if (typeof raw === 'string') {
    const match = /^([0-9]+(?:\.[0-9]+)?)s$/.exec(raw.trim())
    const seconds = match ? Number(match[1]) : NaN
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : null
  }
  if (isPlainObject(raw)) {
    const rec = raw as Record<string, unknown>
    const total = (rec.seconds === undefined ? 0 : Number(rec.seconds)) + (rec.nanos === undefined ? 0 : Number(rec.nanos)) / 1e9
    return Number.isFinite(total) && total >= 0 ? total : null
  }
  return null
}

const normalizePlaceIdentity = (placeField: unknown, idField: unknown, fallbackSeed: string): { placeId: string; resourceName: string } => {
  const fromPlace = typeof placeField === 'string' && placeField.startsWith('places/') ? placeField.slice(7).trim() : ''
  const fromId = typeof idField === 'string' ? (idField.startsWith('places/') ? idField.slice(7).trim() : idField.trim()) : ''
  if (fromPlace && fromId && fromPlace !== fromId) throw new RangeError(`Conflicting Google Maps place identity (${fromId} vs places/${fromPlace})`)
  const bare = fromId || fromPlace || `unidentified-${hashStringToHex(fallbackSeed)}`
  return { placeId: bare, resourceName: bare.startsWith('places/') ? bare : `places/${bare}` }
}

const buildAttributionMetadata = (items: ReadonlyArray<unknown>, fallbackUrl: string | null = null): Record<string, JSONValue> => {
  const seen = new Map<string, GoogleMapsAttributionSource>()
  const expanded: unknown[] = []
  for (const item of items) {
    if (!isPlainObject(item)) continue
    const obj = item as Record<string, unknown>
    if (Array.isArray(obj.sources) && obj.sources.length > 0) expanded.push(...obj.sources)
    else expanded.push(obj)
  }
  for (const item of expanded) {
    if (!isPlainObject(item)) continue
    const obj = item as Record<string, unknown>
    const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT
    const url = sanitizeHttpsUrl(obj.url)
    const key = `${title}|${url ?? ''}`
    if (!seen.has(key)) seen.set(key, Object.freeze({ title, url }))
  }
  const sources = [...seen.values()]
  const primary = sources[0] ?? { title: GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT, url: fallbackUrl }
  const primaryUrl = primary.url ?? fallbackUrl
  const extraTitles = [...new Set(sources.map(s => s.title).filter(t => t !== GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT))]
  return {
    provider: GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
    title: primary.title,
    creditText: extraTitles.length > 0 ? `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} · ${extraTitles.join(' · ')}` : GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
    ...(primaryUrl ? { url: primaryUrl } : {}),
    ...(sources.length > 0 ? { sources: sources.map(s => ({ title: s.title, ...(s.url ? { url: s.url } : {}) })) } : {}),
    translate: 'no',
    noWrap: true,
  }
}

const normalizeLinksRecord = (raw: unknown, fallbackPlaceUri?: unknown): Record<string, JSONValue> | null => {
  const out: Record<string, JSONValue> = {}
  if (isPlainObject(raw)) {
    const obj = raw as Record<string, unknown>
    for (const [camel, ...aliases] of LINK_FIELD_ALIASES) {
      const href = sanitizeHttpsUrl(obj[camel] ?? aliases.map(k => obj[k]).find(v => typeof v !== 'undefined'))
      if (href) out[camel] = href
    }
  }
  if (!out.placeUrl) {
    const fallbackHref = sanitizeHttpsUrl(fallbackPlaceUri)
    if (fallbackHref) out.placeUrl = fallbackHref
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Builds a CSP-safe DOM credit fragment for `createMapPanel` (`agentic-design-system/map-panel`) without token overrides. */
export function buildGoogleMapsMcpPanelCredit(doc: Document, graphData: GraphData): DocumentFragment {
  const fragment = doc.createDocumentFragment()
  const brand = doc.createElement('span')
  brand.setAttribute('translate', 'no')
  brand.className = 'whitespace-nowrap'
  brand.textContent = GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT
  fragment.append(brand)

  const meta = isPlainObject(graphData.metadata) ? (graphData.metadata as Record<string, unknown>) : {}
  const attrMeta = isPlainObject(meta.attribution) ? (meta.attribution as Record<string, unknown>) : {}
  const rawSources = Array.isArray(attrMeta.sources) ? attrMeta.sources : []
  for (const entry of rawSources) {
    if (!isPlainObject(entry)) continue
    const src = entry as Record<string, unknown>
    const title = typeof src.title === 'string' ? src.title.trim() : ''
    const url = sanitizeHttpsUrl(src.url)
    if (!title || (title === GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT && !url)) continue
    fragment.append(' · ')
    if (url) {
      const anchor = doc.createElement('a')
      anchor.href = url
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      anchor.textContent = title
      fragment.append(anchor)
    } else {
      fragment.append(title)
    }
  }
  const saveUrl = isGoogleMapsHostUrl(meta.saveToMapsUrl)
  if (saveUrl) {
    fragment.append(' · ')
    const saveLink = doc.createElement('a')
    saveLink.href = saveUrl
    saveLink.target = '_blank'
    saveLink.rel = 'noopener noreferrer'
    saveLink.textContent = 'Open shortlist'
    fragment.append(saveLink)
  }
  if (typeof meta.walkingBetaWarning === 'string' && meta.walkingBetaWarning.trim()) {
    fragment.append(` — ${meta.walkingBetaWarning.trim()}`)
  }
  return fragment
}

const unwrapMcpPayload = (json: unknown): Record<string, unknown> | null => {
  if (!isPlainObject(json)) return null
  const record = json as Record<string, unknown>
  if (record.isError === true) return null
  if (isPlainObject(record.structuredContent)) return record.structuredContent as Record<string, unknown>
  if (Array.isArray(record.content)) {
    const firstText = record.content.find(
      item => isPlainObject(item) && (item as Record<string, unknown>).type === 'text' && typeof (item as Record<string, unknown>).text === 'string',
    ) as Record<string, unknown> | undefined
    if (firstText && typeof firstText.text === 'string') {
      try {
        const parsed = JSON.parse(firstText.text) as unknown
        if (isPlainObject(parsed)) return parsed as Record<string, unknown>
      } catch {
        return null
      }
    }
  }
  return record
}

const isGoogleMapsPlaceView = (entry: unknown): entry is Record<string, unknown> => {
  if (!isPlainObject(entry)) return false
  const rec = entry as Record<string, unknown>
  const loc = rec.location ?? rec.latLng ?? rec.lat_lng
  return (typeof rec.place === 'string' && rec.place.startsWith('places/'))
    || isPlainObject(rec.googleMapsLinks ?? rec.google_maps_links)
    || (isPlainObject(loc) && typeof (loc as Record<string, unknown>).latitude === 'number')
}

const isGoogleMapsRouteList = (routes: unknown): routes is Array<Record<string, unknown>> =>
  Array.isArray(routes) && routes.length > 0 && routes.some(route => {
    if (!isPlainObject(route)) return false
    const r = route as Record<string, unknown>
    const poly = r.encodedPolyline ?? r.encoded_polyline
      ?? (isPlainObject(r.polyline) ? ((r.polyline as Record<string, unknown>).encodedPolyline ?? (r.polyline as Record<string, unknown>).encoded_polyline) : undefined)
    return typeof poly === 'string' || typeof (r.distanceMeters ?? r.distance_meters) === 'number' || typeof (r.retrievalToken ?? r.retrieval_token) === 'string'
  })

export function tryBuildGoogleMapsMcpGraphDataFromJson(args: {
  name: string
  json: unknown
}): { graphData: GraphData; warnings: string[] } | null {
  const payload = unwrapMcpPayload(args.json)
  if (!payload) return null

  const warnings: string[] = []
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const lineFeatures: JSONValue[] = []
  const collectedPoints: LngLatTuple[] = []
  const allAttributions: unknown[] = payload.attribution ? [payload.attribution] : []
  const rawContentToken = payload.contentToken ?? payload.content_token
  const hadEphemeralContentToken = typeof rawContentToken === 'string' && rawContentToken.length > 0

  const directPlaces = Array.isArray(payload.places) && payload.places.some(isGoogleMapsPlaceView) ? (payload.places as unknown[]) : null
  const alongRouteResults = Array.isArray(payload.results)
    && payload.results.some(item => isPlainObject(item) && isGoogleMapsPlaceView((item as Record<string, unknown>).place))
    ? (payload.results as Array<Record<string, unknown>>)
    : null

  if (directPlaces || alongRouteResults) {
    const entries = directPlaces
      ? directPlaces.map(place => ({ place, detourSummary: null }))
      : alongRouteResults!.map(row => ({
          place: row.place,
          detourSummary: isPlainObject(row.detourSummary ?? row.detour_summary)
            ? ((row.detourSummary ?? row.detour_summary) as Record<string, unknown>)
            : null,
        }))

    entries.forEach((item, index) => {
      if (!isPlainObject(item.place)) return
      const p = item.place as Record<string, unknown>
      const { placeId, resourceName } = normalizePlaceIdentity(p.place, p.id, `${args.name}:${index}`)
      const links = normalizeLinksRecord(p.googleMapsLinks ?? p.google_maps_links, p.googleMapsUri ?? p.google_maps_uri)
      if (p.attribution) allAttributions.push(p.attribution)
      const attribution = buildAttributionMetadata(p.attribution ? [p.attribution] : [], typeof links?.placeUrl === 'string' ? links.placeUrl : null)
      const rawLoc = p.location ?? p.latLng ?? p.lat_lng
      let geoProp: Record<string, JSONValue> | undefined
      if (isPlainObject(rawLoc)) {
        const pt = googleMapsLatLngToLngLat(rawLoc)
        collectedPoints.push(pt)
        geoProp = { lng: pt[0], lat: pt[1] }
      } else if (isPlainObject(p.viewport)) {
        const vpBounds = googleMapsViewportToBounds(p.viewport)
        collectedPoints.push(vpBounds[0], vpBounds[1])
      }
      const rawDisplayName = isPlainObject(p.displayName) ? (p.displayName as Record<string, unknown>).text : p.displayName
      const displayLabel =
        (typeof rawDisplayName === 'string' && rawDisplayName.trim())
        || (typeof p.name === 'string' && !p.name.startsWith('places/') && p.name.trim())
        || (typeof p.title === 'string' && p.title.trim())
        || (typeof attribution.title === 'string' && attribution.title !== GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT ? attribution.title : '')
        || placeId

      const rawDetourDur = item.detourSummary?.detourDuration ?? item.detourSummary?.detour_duration
      const rawDetourDist = item.detourSummary?.localizedDetourDistance ?? item.detourSummary?.localized_detour_distance
      const detourSec = parseDurationSeconds(rawDetourDur)
      const detour: Record<string, JSONValue> = {
        ...(typeof rawDetourDur === 'string' && rawDetourDur.trim() ? { detourDuration: rawDetourDur.trim() } : detourSec != null ? { detourDuration: `${detourSec}s` } : {}),
        ...(detourSec != null ? { detourDurationSeconds: detourSec } : {}),
        ...(typeof rawDetourDist === 'string' && rawDetourDist.trim() ? { localizedDetourDistance: rawDetourDist.trim() } : {}),
      }

      nodes.push({
        id: `google-maps:place:${placeId}`,
        type: 'Place',
        label: displayLabel,
        properties: {
          placeId,
          place: resourceName,
          citationIndex: index,
          ...(geoProp ? { geo: geoProp } : {}),
          ...(links ? { googleMapsLinks: links } : {}),
          ...(Object.keys(detour).length > 0 ? { detourSummary: detour } : {}),
          attribution,
        },
      })
    })
  }

  let walkingBetaWarning: string | null = null
  if (isGoogleMapsRouteList(payload.routes)) {
    const hasWalkWarning = typeof (payload.walkingBetaWarning ?? payload.walking_beta_warning) === 'string'
      && String(payload.walkingBetaWarning ?? payload.walking_beta_warning).trim().length > 0
    const rawMode = String(payload.travelMode ?? payload.travel_mode ?? (hasWalkWarning ? 'WALK' : 'DRIVE')).toUpperCase()
    const travelMode = rawMode === 'ROUTE_TRAVEL_MODE_UNSPECIFIED' ? 'DRIVE' : rawMode
    if (travelMode === 'WALK' || hasWalkWarning) {
      walkingBetaWarning = GOOGLE_MAPS_MCP_WALKING_BETA_WARNING
      warnings.push(GOOGLE_MAPS_MCP_WALKING_BETA_WARNING)
    }

    payload.routes.forEach((route, index) => {
      if (!isPlainObject(route)) return
      const rawPoly = route.encodedPolyline ?? route.encoded_polyline
        ?? (isPlainObject(route.polyline) ? ((route.polyline as Record<string, unknown>).encodedPolyline ?? (route.polyline as Record<string, unknown>).encoded_polyline) : undefined)
      const encoded = typeof rawPoly === 'string' ? rawPoly.trim() : ''
      const coords = encoded ? decodeGoogleMapsPolyline5ToLngLatPairs(encoded) : []
      if (coords.length > 0) coords.forEach(pt => collectedPoints.push(pt))
      else if (isPlainObject(route.viewport)) {
        const vpBounds = googleMapsViewportToBounds(route.viewport)
        collectedPoints.push(vpBounds[0], vpBounds[1])
      }

      const rawDist = route.distanceMeters ?? route.distance_meters
      const distanceMeters = typeof rawDist === 'number' && Number.isFinite(rawDist) && rawDist >= 0 ? cleanZero(rawDist) : measurePolylineMeters(coords)
      const rawDur = route.duration ?? route.staticDuration ?? route.static_duration
      const durationSec = parseDurationSeconds(rawDur)
      const durationText = typeof rawDur === 'string' && rawDur.trim() ? rawDur.trim() : durationSec != null ? `${durationSec}s` : null
      if (route.attribution) allAttributions.push(route.attribution)
      const attribution = buildAttributionMetadata(route.attribution ? [route.attribution] : [])
      const routeId = `google-maps:route:${hashStringToHex(`${args.name}:${index}:${encoded.slice(0, 64)}`)}`
      const routeProps: Record<string, JSONValue> = {
        distance_m: distanceMeters,
        ...(durationText ? { duration: durationText } : {}),
        ...(durationSec != null ? { duration_s: durationSec } : {}),
        ...(walkingBetaWarning ? { walkingBetaWarning } : {}),
        attribution,
      }

      if (coords.length >= 2) {
        const start = coords[0]!
        const end = coords[coords.length - 1]!
        const startId = `${routeId}:start`
        const endId = `${routeId}:end`
        nodes.push(
          { id: startId, type: 'RoutePoint', label: `Route ${index + 1} Start`, properties: { geo: { lng: start[0], lat: start[1] }, kind: 'route', travelMode, attribution } },
          { id: endId, type: 'RoutePoint', label: `Route ${index + 1} End`, properties: { geo: { lng: end[0], lat: end[1] }, kind: 'route', travelMode, attribution } },
        )
        edges.push({ id: `${routeId}:edge`, source: startId, target: endId, label: travelMode, properties: routeProps })
        lineFeatures.push({
          type: 'Feature',
          id: routeId,
          geometry: { type: 'LineString', coordinates: coords },
          properties: { id: routeId, label: `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} route ${index + 1}`, kgCategory: 'route', travelMode, ...routeProps },
        })
      } else {
        nodes.push({
          id: routeId,
          type: 'RouteSummary',
          label: `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} route ${index + 1}`,
          properties: { travelMode, ...(coords.length === 1 ? { geo: { lng: coords[0]![0], lat: coords[0]![1] } } : {}), ...routeProps },
        })
      }
    })
  }

  const rawReturnedLoc = payload.returnedLocation ?? payload.returned_location
  const rawAirQuality = payload.airQuality ?? payload.air_quality
  const hasWeatherDomain = isPlainObject(payload.weather) || TOP_WEATHER_KEYS.some(key => payload[key] !== undefined && payload[key] !== null)
  const hasAirQualityDomain = isPlainObject(rawAirQuality)
  const hasPollenDomain = isPlainObject(payload.pollen)
  if (isPlainObject(rawReturnedLoc) && (hasWeatherDomain || hasAirQualityDomain || hasPollenDomain)) {
    const loc = rawReturnedLoc as Record<string, unknown>
    const rawLatLng = loc.latLng ?? loc.lat_lng
    const rawPid = loc.placeId ?? loc.place_id
    let geoProp: Record<string, JSONValue> | undefined
    if (isPlainObject(rawLatLng)) {
      const pt = googleMapsLatLngToLngLat(rawLatLng)
      collectedPoints.push(pt)
      geoProp = { lng: pt[0], lat: pt[1] }
    }
    const cleanPlaceId = typeof rawPid === 'string' && rawPid.trim() ? normalizePlaceIdentity(undefined, rawPid, `${args.name}:weather`).placeId : null
    const rawTz = payload.timeZone ?? payload.time_zone
    const timeZone = typeof rawTz === 'string' && rawTz.trim()
      ? rawTz.trim()
      : isPlainObject(rawTz) && typeof (rawTz as Record<string, unknown>).id === 'string'
        ? String((rawTz as Record<string, unknown>).id).trim()
        : null
    const label = (typeof loc.address === 'string' && loc.address.trim()) || cleanPlaceId || `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} weather`
    const weatherAttrs = [
      payload.attribution,
      isPlainObject(payload.weather) ? (payload.weather as Record<string, unknown>).attribution : undefined,
      isPlainObject(rawAirQuality) ? (rawAirQuality as Record<string, unknown>).attribution : undefined,
      isPlainObject(payload.pollen) ? (payload.pollen as Record<string, unknown>).attribution : undefined,
    ].filter(Boolean)
    weatherAttrs.forEach(a => allAttributions.push(a))
    nodes.push({
      id: `google-maps:weather:${hashStringToHex(`${args.name}:${label}`)}`,
      type: 'WeatherObservation',
      label,
      properties: {
        ...(geoProp ? { geo: geoProp } : {}),
        ...(cleanPlaceId ? { placeId: cleanPlaceId } : {}),
        ...(typeof loc.address === 'string' && loc.address.trim() ? { address: loc.address.trim() } : {}),
        ...(timeZone ? { timeZone } : {}),
        hasWeather: hasWeatherDomain,
        hasAirQuality: hasAirQualityDomain,
        hasPollen: hasPollenDomain,
        attribution: buildAttributionMetadata(weatherAttrs),
      },
    })
  }

  const rawSaveUrl = payload.saveToMapsUrl ?? payload.save_to_maps_url
  const rawFailedRequests = payload.failedRequests ?? payload.failed_requests
  const isResEntry = (v: unknown): boolean => {
    if (v === '') return true
    if (!isPlainObject(v)) return false
    const rec = v as Record<string, unknown>
    return isPlainObject(rec.entity) || typeof rec.resolved === 'boolean'
      || (typeof (rec.place ?? rec.resourceName) === 'string' && String(rec.place ?? rec.resourceName).startsWith('places/'))
      || Object.keys(rec).length === 0
  }
  const nameResolutionResults = !alongRouteResults && Array.isArray(payload.results) && payload.results.some(isResEntry)
    && (typeof rawSaveUrl === 'string' || isPlainObject(rawFailedRequests) || payload.results.some(r => isPlainObject(r) && (isPlainObject((r as Record<string, unknown>).entity) || typeof (r as Record<string, unknown>).resolved === 'boolean')))
    ? (payload.results as unknown[])
    : null
  const urlResolutionEntities = Array.isArray(payload.entities) && payload.entities.some(isResEntry)
    && (typeof rawSaveUrl === 'string' || isPlainObject(rawFailedRequests) || payload.entities.some(e => isPlainObject(e) && (typeof (e as Record<string, unknown>).resolved === 'boolean' || (typeof (e as Record<string, unknown>).place === 'string' && String((e as Record<string, unknown>).place).startsWith('places/')))))
    ? (payload.entities as unknown[])
    : Array.isArray(payload.items) && payload.items.some(isResEntry)
      ? (payload.items as unknown[])
      : null

  if (nameResolutionResults || urlResolutionEntities) {
    const activeBatch = (nameResolutionResults ?? urlResolutionEntities)!
    const entryCount = activeBatch.length
    const failedMap = isPlainObject(rawFailedRequests) ? (rawFailedRequests as Record<string, unknown>) : {}
    for (const [idxKey, errVal] of Object.entries(failedMap)) {
      if (!/^(?:0|[1-9]\d*)$/.test(idxKey) || Number(idxKey) >= entryCount) {
        throw new RangeError(`failedRequests index ${JSON.stringify(idxKey)} is out of bounds`)
      }
      if (isPlainObject(errVal) && typeof (errVal as Record<string, unknown>).message === 'string') {
        warnings.push(`item[${idxKey}]: ${(errVal as Record<string, unknown>).message}`)
      }
    }
    const rawItems = activeBatch.map((raw, idx) => {
      const r = isPlainObject(raw) ? (raw as Record<string, unknown>) : {}
      if (isPlainObject(r.error) && typeof (r.error as Record<string, unknown>).message === 'string') {
        const msg = `item[${idx}]: ${(r.error as Record<string, unknown>).message}`
        if (!warnings.includes(msg)) warnings.push(msg)
      }
      const place = isPlainObject(r.entity) ? (r.entity as Record<string, unknown>).place : (r.place ?? r.resourceName)
      let confidence: string | null = null
      if (nameResolutionResults && r.confidence !== undefined && r.confidence !== null) {
        if (typeof r.confidence !== 'string' || !CONFIDENCE_LEVELS.has(r.confidence)) {
          throw new RangeError(`Invalid resolve_names confidence ${JSON.stringify(r.confidence)}`)
        }
        if (typeof place === 'string' && place.startsWith('places/')) confidence = r.confidence
      }
      return { place, confidence }
    })

    rawItems.forEach((entry, index) => {
      if (typeof entry.place !== 'string' || !entry.place.startsWith('places/')) return
      const { placeId, resourceName } = normalizePlaceIdentity(entry.place, undefined, `${args.name}:${index}`)
      nodes.push({
        id: `google-maps:resolved:${index}:${placeId}`,
        type: 'PlaceResolution',
        label: placeId,
        properties: { index, placeId, place: resourceName, ...(entry.confidence ? { confidence: entry.confidence } : {}), attribution: buildAttributionMetadata([]) },
      })
    })
  }

  if (nodes.length === 0 && lineFeatures.length === 0) return null

  const computedBounds = collectedPoints.length > 0 ? geographicBounds(collectedPoints) : null
  const saveToMapsUrl = isGoogleMapsHostUrl(rawSaveUrl)
  const metadata: Record<string, JSONValue> = {
    kind: 'google-maps-mcp',
    source: args.name,
    attribution: buildAttributionMetadata(allAttributions),
    nonGoogleBaseMapOverlayAllowed: false,
    ephemeralContentTokenOmitted: hadEphemeralContentToken,
    ...(typeof payload.summary === 'string' && payload.summary.trim() ? { summary: payload.summary.trim() } : {}),
    ...(saveToMapsUrl ? { saveToMapsUrl } : {}),
    ...(walkingBetaWarning ? { walkingBetaWarning } : {}),
    ...(computedBounds ? { bounds: [[computedBounds[0][0], computedBounds[0][1]], [computedBounds[1][0], computedBounds[1][1]]] } : {}),
    ...(lineFeatures.length > 0 ? { kgGeospatialLineFeatures: { type: 'FeatureCollection', features: lineFeatures } } : {}),
  }

  return { graphData: { type: 'Graph', context: 'google-maps-mcp', nodes, edges, metadata }, warnings }
}
