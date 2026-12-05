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

export const GOOGLE_MAPS_ALLOWED_LOCAL_VIEWS = Object.freeze(['2d-svg', 'offline-directory'] as const)

const EARTH_RADIUS_METERS = 6_371_008.8

const cleanZero = (value: number): number => (Object.is(value, -0) ? 0 : value)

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
  if (!isPlainObject(latLng)) {
    throw new TypeError('Expected Google Maps LatLng { latitude, longitude }')
  }
  const lat = (latLng as Record<string, unknown>).latitude
  const lng = (latLng as Record<string, unknown>).longitude
  if (
    typeof lat !== 'number'
    || typeof lng !== 'number'
    || !Number.isFinite(lat)
    || !Number.isFinite(lng)
    || Math.abs(lat) > 90
    || Math.abs(lng) > 180
  ) {
    throw new RangeError('Google Maps LatLng coordinates outside finite WGS84 bounds')
  }
  const normalizedLng = lng === 180 ? 180 : cleanZero(normalizeRegionalPoiLongitude(lng))
  return [normalizedLng, cleanZero(lat)]
}

export function googleMapsViewportToBounds(viewport: unknown): GeographicBoundsTuple {
  if (!isPlainObject(viewport)) {
    throw new TypeError('Expected Google Maps Viewport { low, high }')
  }
  const low = googleMapsLatLngToLngLat((viewport as Record<string, unknown>).low)
  const high = googleMapsLatLngToLngLat((viewport as Record<string, unknown>).high)
  const south = low[1]
  const north = high[1]
  if (south > north) {
    throw new RangeError('Google Maps Viewport low.latitude cannot exceed high.latitude')
  }
  const west = low[0]
  const rawEast = high[0]
  const east = rawEast < west ? rawEast + 360 : rawEast
  return [
    [cleanZero(west), cleanZero(south)],
    [cleanZero(east), cleanZero(north)],
  ]
}

export function boundsToGoogleMapsViewport(bounds: GeographicBoundsTuple): GoogleMapsViewport {
  const [[west, south], [east, north]] = bounds
  if (
    ![west, south, east, north].every(Number.isFinite)
    || Math.abs(south) > 90
    || Math.abs(north) > 90
    || south > north
  ) {
    throw new RangeError('Invalid geographic bounds for Google Maps Viewport')
  }
  const wrappedWest = west === 180 ? 180 : cleanZero(normalizeRegionalPoiLongitude(west))
  const wrappedEast = east === 180 ? 180 : cleanZero(normalizeRegionalPoiLongitude(east))
  return Object.freeze({
    low: Object.freeze({ latitude: cleanZero(south), longitude: wrappedWest }),
    high: Object.freeze({ latitude: cleanZero(north), longitude: wrappedEast }),
  })
}

export function decodeGoogleMapsPolyline5ToLngLatPairs(encoded: string): LngLatTuple[] {
  if (typeof encoded !== 'string' || !encoded.trim()) {
    throw new TypeError('Expected a non-empty Google Maps E5 encodedPolyline string')
  }
  const scaled6 = decodePolyline6ToLngLatPairs(encoded, { strict: true })
  return scaled6.map(([lng6, lat6]) => {
    const lng = cleanZero(Math.round(lng6 * 1e6) / 1e5)
    const lat = cleanZero(Math.round(lat6 * 1e6) / 1e5)
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
      throw new RangeError('Google Maps E5 polyline coordinate outside WGS84 bounds')
    }
    return [lng, lat]
  })
}

const measurePolylineMeters = (coords: ReadonlyArray<LngLatTuple>): number => {
  if (coords.length < 2) return 0
  let total = 0
  for (let i = 1; i < coords.length; i += 1) {
    total += sphericalDistanceMeters(coords[i - 1]!, coords[i]!, EARTH_RADIUS_METERS)
  }
  return Math.round(total)
}

const parseDurationSeconds = (raw: unknown): number | null => {
  if (typeof raw !== 'string') return null
  const match = /^([0-9]+(?:\.[0-9]+)?)s$/.exec(raw.trim())
  if (!match) return null
  const seconds = Number(match[1])
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null
}

const normalizePlaceIdentity = (
  placeField: unknown,
  idField: unknown,
  fallbackSeed: string,
): { placeId: string; resourceName: string } => {
  const fromPlace = typeof placeField === 'string' && placeField.startsWith('places/')
    ? placeField.slice('places/'.length).trim()
    : ''
  const fromId = typeof idField === 'string' ? idField.trim() : ''
  const bare = fromId || fromPlace || `unidentified-${hashStringToHex(fallbackSeed)}`
  return {
    placeId: bare,
    resourceName: bare.startsWith('places/') ? bare : `places/${bare}`,
  }
}

const normalizeAttributionRecord = (raw: unknown): Record<string, JSONValue> => {
  const obj = isPlainObject(raw) ? (raw as Record<string, unknown>) : {}
  const title = typeof obj.title === 'string' && obj.title.trim()
    ? obj.title.trim()
    : GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT
  let url: string | null = null
  if (typeof obj.url === 'string' && obj.url.trim()) {
    try {
      const parsed = new URL(obj.url.trim())
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        url = parsed.href
      }
    } catch {
      url = null
    }
  }
  return {
    provider: GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
    title,
    ...(url ? { url } : {}),
    translate: 'no',
    noWrap: true,
  }
}

const normalizeLinksRecord = (raw: unknown): Record<string, JSONValue> | null => {
  if (!isPlainObject(raw)) return null
  const obj = raw as Record<string, unknown>
  const out: Record<string, JSONValue> = {}
  for (const key of ['placeUrl', 'directionsUrl', 'reviewsUrl', 'photosUrl', 'writeAReviewUrl'] as const) {
    const val = obj[key]
    if (typeof val === 'string' && val.startsWith('https://')) {
      out[key] = val
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

const unwrapMcpPayload = (json: unknown): Record<string, unknown> | null => {
  if (!isPlainObject(json)) return null
  const record = json as Record<string, unknown>
  if (record.isError === true) return null
  if (isPlainObject(record.structuredContent)) {
    return record.structuredContent as Record<string, unknown>
  }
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
  return (
    (typeof rec.place === 'string' && rec.place.startsWith('places/'))
    || isPlainObject(rec.googleMapsLinks)
    || (isPlainObject(rec.location) && typeof (rec.location as Record<string, unknown>).latitude === 'number')
  )
}

const isGoogleMapsRouteList = (routes: unknown): routes is Array<Record<string, unknown>> => {
  if (!Array.isArray(routes) || routes.length === 0) return false
  return routes.some(route => {
    if (!isPlainObject(route)) return false
    const r = route as Record<string, unknown>
    return (
      typeof r.encodedPolyline === 'string'
      || typeof r.distanceMeters === 'number'
      || typeof r.retrievalToken === 'string'
    )
  })
}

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
  const hadEphemeralContentToken = typeof payload.contentToken === 'string' && payload.contentToken.length > 0

  // 1. search_places (`places: PlaceView[]`) or search_along_route (`results: [{ place: PlaceView, detourSummary? }]`)
  const directPlaces = Array.isArray(payload.places) && payload.places.some(isGoogleMapsPlaceView)
    ? (payload.places as unknown[])
    : null
  const alongRouteResults = Array.isArray(payload.results)
    && payload.results.some(item => isPlainObject(item) && isGoogleMapsPlaceView((item as Record<string, unknown>).place))
    ? (payload.results as Array<Record<string, unknown>>)
    : null

  if (directPlaces || alongRouteResults) {
    const entries = directPlaces
      ? directPlaces.map(place => ({ place, detourSummary: null }))
      : alongRouteResults!.map(row => ({
          place: row.place,
          detourSummary: isPlainObject(row.detourSummary) ? (row.detourSummary as Record<string, unknown>) : null,
        }))

    entries.forEach((item, index) => {
      if (!isPlainObject(item.place)) return
      const p = item.place as Record<string, unknown>
      const { placeId, resourceName } = normalizePlaceIdentity(p.place, p.id, `${args.name}:${index}`)
      const attribution = normalizeAttributionRecord(p.attribution)
      const links = normalizeLinksRecord(p.googleMapsLinks)
      let geoProp: Record<string, JSONValue> | undefined
      if (isPlainObject(p.location)) {
        const pt = googleMapsLatLngToLngLat(p.location)
        collectedPoints.push(pt)
        geoProp = { lng: pt[0], lat: pt[1] }
      }
      const displayLabel =
        (typeof p.displayName === 'string' && p.displayName.trim())
        || (isPlainObject(p.attribution) && typeof (p.attribution as Record<string, unknown>).title === 'string'
          && String((p.attribution as Record<string, unknown>).title).trim() !== GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT
          ? String((p.attribution as Record<string, unknown>).title).trim()
          : '')
        || placeId

      const detour: Record<string, JSONValue> | undefined = item.detourSummary
        ? {
            ...(typeof item.detourSummary.detourDuration === 'string'
              ? {
                  detourDuration: item.detourSummary.detourDuration,
                  ...(parseDurationSeconds(item.detourSummary.detourDuration) != null
                    ? { detourDurationSeconds: parseDurationSeconds(item.detourSummary.detourDuration)! }
                    : {}),
                }
              : {}),
            ...(typeof item.detourSummary.localizedDetourDistance === 'string'
              ? { localizedDetourDistance: item.detourSummary.localizedDetourDistance }
              : {}),
          }
        : undefined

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
          ...(detour && Object.keys(detour).length > 0 ? { detourSummary: detour } : {}),
          attribution,
        },
      })
    })
  }

  // 2. compute_routes (`routes: [{ distanceMeters?, duration?, encodedPolyline?, attribution?, retrievalToken? }]`)
  let walkingBetaWarning: string | null = null
  if (isGoogleMapsRouteList(payload.routes)) {
    const travelMode = typeof payload.travelMode === 'string'
      ? payload.travelMode.toUpperCase()
      : typeof payload.travel_mode === 'string'
        ? payload.travel_mode.toUpperCase()
        : 'DRIVE'
    if (travelMode === 'WALK') {
      walkingBetaWarning = GOOGLE_MAPS_MCP_WALKING_BETA_WARNING
      warnings.push(GOOGLE_MAPS_MCP_WALKING_BETA_WARNING)
    }

    payload.routes.forEach((route, index) => {
      if (!isPlainObject(route)) return
      const encoded = typeof route.encodedPolyline === 'string' ? route.encodedPolyline.trim() : ''
      const coords = encoded ? decodeGoogleMapsPolyline5ToLngLatPairs(encoded) : []
      coords.forEach(pt => collectedPoints.push(pt))

      const distanceMeters = typeof route.distanceMeters === 'number' && Number.isFinite(route.distanceMeters) && route.distanceMeters >= 0
        ? route.distanceMeters
        : measurePolylineMeters(coords)
      const durationText = typeof route.duration === 'string' ? route.duration : null
      const durationSec = parseDurationSeconds(durationText)
      const attribution = normalizeAttributionRecord(route.attribution)
      const routeId = `google-maps:route:${hashStringToHex(`${args.name}:${index}:${encoded.slice(0, 64)}`)}`

      if (coords.length >= 2) {
        const start = coords[0]!
        const end = coords[coords.length - 1]!
        const startId = `${routeId}:start`
        const endId = `${routeId}:end`
        nodes.push(
          {
            id: startId,
            type: 'RoutePoint',
            label: `Route ${index + 1} Start`,
            properties: {
              geo: { lng: start[0], lat: start[1] },
              kind: 'route',
              travelMode,
              attribution,
            },
          },
          {
            id: endId,
            type: 'RoutePoint',
            label: `Route ${index + 1} End`,
            properties: {
              geo: { lng: end[0], lat: end[1] },
              kind: 'route',
              travelMode,
              attribution,
            },
          },
        )
        edges.push({
          id: `${routeId}:edge`,
          source: startId,
          target: endId,
          label: travelMode,
          properties: {
            distance_m: distanceMeters,
            ...(durationText ? { duration: durationText } : {}),
            ...(durationSec != null ? { duration_s: durationSec } : {}),
            ...(walkingBetaWarning ? { walkingBetaWarning } : {}),
            attribution,
          },
        })
        lineFeatures.push({
          type: 'Feature',
          id: routeId,
          geometry: { type: 'LineString', coordinates: coords },
          properties: {
            id: routeId,
            label: `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} route ${index + 1}`,
            kgCategory: 'route',
            travelMode,
            distance_m: distanceMeters,
            ...(durationText ? { duration: durationText } : {}),
            ...(durationSec != null ? { duration_s: durationSec } : {}),
            ...(walkingBetaWarning ? { walkingBetaWarning } : {}),
            attribution,
          },
        })
      } else {
        nodes.push({
          id: routeId,
          type: 'RouteSummary',
          label: `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} route ${index + 1}`,
          properties: {
            travelMode,
            distance_m: distanceMeters,
            ...(durationText ? { duration: durationText } : {}),
            ...(durationSec != null ? { duration_s: durationSec } : {}),
            ...(walkingBetaWarning ? { walkingBetaWarning } : {}),
            attribution,
          },
        })
      }
    })
  }

  // 3. lookup_weather (`returnedLocation` + `weather` / `airQuality` / `pollen`)
  if (
    isPlainObject(payload.returnedLocation)
    && (isPlainObject(payload.weather) || isPlainObject(payload.airQuality) || isPlainObject(payload.pollen))
  ) {
    const loc = payload.returnedLocation as Record<string, unknown>
    let geoProp: Record<string, JSONValue> | undefined
    if (isPlainObject(loc.latLng)) {
      const pt = googleMapsLatLngToLngLat(loc.latLng)
      collectedPoints.push(pt)
      geoProp = { lng: pt[0], lat: pt[1] }
    }
    const label =
      (typeof loc.address === 'string' && loc.address.trim())
      || (typeof loc.placeId === 'string' && loc.placeId.trim())
      || `${GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT} weather`
    const weatherAttr = isPlainObject(payload.weather)
      ? normalizeAttributionRecord((payload.weather as Record<string, unknown>).attribution)
      : isPlainObject(payload.airQuality)
        ? normalizeAttributionRecord((payload.airQuality as Record<string, unknown>).attribution)
        : normalizeAttributionRecord(
            isPlainObject(payload.pollen) ? (payload.pollen as Record<string, unknown>).attribution : undefined,
          )
    nodes.push({
      id: `google-maps:weather:${hashStringToHex(`${args.name}:${label}`)}`,
      type: 'WeatherObservation',
      label,
      properties: {
        ...(geoProp ? { geo: geoProp } : {}),
        ...(typeof loc.placeId === 'string' ? { placeId: loc.placeId } : {}),
        ...(typeof loc.address === 'string' ? { address: loc.address } : {}),
        ...(typeof payload.timeZone === 'string' ? { timeZone: payload.timeZone } : {}),
        hasWeather: isPlainObject(payload.weather),
        hasAirQuality: isPlainObject(payload.airQuality),
        hasPollen: isPlainObject(payload.pollen),
        attribution: weatherAttr,
      },
    })
  }

  // 4. resolve_names (`results: [{ entity?: { place: "places/..." }, confidence? }]`) & resolve_maps_urls (`entities: [{ place?: "places/..." }]`)
  const nameResolutionResults = !alongRouteResults
    && Array.isArray(payload.results)
    && payload.results.some(
      r => isPlainObject(r)
        && (isPlainObject((r as Record<string, unknown>).entity) || Object.keys(r as Record<string, unknown>).length === 0),
    )
    && (
      typeof payload.saveToMapsUrl === 'string'
      || isPlainObject(payload.failedRequests)
      || payload.results.some(r => isPlainObject(r) && isPlainObject((r as Record<string, unknown>).entity))
    )
    ? (payload.results as Array<Record<string, unknown>>)
    : null

  const urlResolutionEntities = Array.isArray(payload.entities)
    && (
      typeof payload.saveToMapsUrl === 'string'
      || isPlainObject(payload.failedRequests)
      || payload.entities.some(
        e => isPlainObject(e) && typeof (e as Record<string, unknown>).place === 'string' && String((e as Record<string, unknown>).place).startsWith('places/'),
      )
    )
    ? (payload.entities as Array<Record<string, unknown>>)
    : null

  if (nameResolutionResults || urlResolutionEntities) {
    const failedMap = isPlainObject(payload.failedRequests)
      ? (payload.failedRequests as Record<string, unknown>)
      : {}
    for (const [idxKey, errVal] of Object.entries(failedMap)) {
      if (isPlainObject(errVal) && typeof (errVal as Record<string, unknown>).message === 'string') {
        warnings.push(`item[${idxKey}]: ${(errVal as Record<string, unknown>).message}`)
      }
    }
    const rawItems = nameResolutionResults
      ? nameResolutionResults.map(r => ({
          place: isPlainObject(r.entity) ? (r.entity as Record<string, unknown>).place : undefined,
          confidence: typeof r.confidence === 'string' ? r.confidence : null,
        }))
      : urlResolutionEntities!.map(e => ({
          place: e.place,
          confidence: null,
        }))

    rawItems.forEach((entry, index) => {
      if (typeof entry.place !== 'string' || !entry.place.startsWith('places/')) return
      const { placeId, resourceName } = normalizePlaceIdentity(entry.place, undefined, `${args.name}:${index}`)
      nodes.push({
        id: `google-maps:resolved:${index}:${placeId}`,
        type: 'PlaceResolution',
        label: placeId,
        properties: {
          index,
          placeId,
          place: resourceName,
          ...(entry.confidence ? { confidence: entry.confidence } : {}),
          attribution: normalizeAttributionRecord(undefined),
        },
      })
    })
  }

  if (nodes.length === 0 && lineFeatures.length === 0) {
    return null
  }

  const computedBounds = collectedPoints.length > 0 ? geographicBounds(collectedPoints) : null
  const saveToMapsUrl = typeof payload.saveToMapsUrl === 'string' && payload.saveToMapsUrl.startsWith('https://')
    ? payload.saveToMapsUrl
    : null

  const metadata: Record<string, JSONValue> = {
    kind: 'google-maps-mcp',
    source: args.name,
    attribution: {
      provider: GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
      translate: 'no',
      noWrap: true,
    },
    nonGoogleBaseMapOverlayAllowed: false,
    ephemeralContentTokenOmitted: hadEphemeralContentToken,
    ...(typeof payload.summary === 'string' && payload.summary.trim() ? { summary: payload.summary.trim() } : {}),
    ...(saveToMapsUrl ? { saveToMapsUrl } : {}),
    ...(walkingBetaWarning ? { walkingBetaWarning } : {}),
    ...(computedBounds
      ? {
          bounds: [
            [computedBounds[0][0], computedBounds[0][1]],
            [computedBounds[1][0], computedBounds[1][1]],
          ],
        }
      : {}),
    ...(lineFeatures.length > 0
      ? { kgGeospatialLineFeatures: { type: 'FeatureCollection', features: lineFeatures } }
      : {}),
  }

  return {
    graphData: {
      type: 'Graph',
      context: 'google-maps-mcp',
      nodes,
      edges,
      metadata,
    },
    warnings,
  }
}
