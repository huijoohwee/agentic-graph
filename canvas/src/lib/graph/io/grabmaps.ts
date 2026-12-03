import type { GraphData, GraphNode, JSONValue } from '@/lib/graph/types'
import { hashStringToHex } from '@/lib/hash/stringHash'
import { isPlainObject } from '@/lib/graph/value'

import { decodePolyline6ToLngLatPairs } from 'agentic-geo/routes'
import { sphericalDistanceMeters } from 'agentic-geo/core'

export { decodePolyline6ToLngLatPairs }

const measurePolylineMeters = (coords: Array<[number, number]>): number => {
  if (coords.length < 2) return 0
  let total = 0
  for (let i = 1; i < coords.length; i += 1) {
    total += sphericalDistanceMeters(coords[i - 1]!, coords[i]!, 6_371_000)
  }
  return total
}

export function tryBuildGrabMapsGraphDataFromJson(args: {
  name: string
  json: unknown
}): { graphData: GraphData; warnings: string[] } | null {
  const json = args.json
  if (!isPlainObject(json)) return null

  const routesRaw = (json as Record<string, unknown>).routes
  if (!Array.isArray(routesRaw) || routesRaw.length === 0) return null
  const r0 = routesRaw[0]
  if (!isPlainObject(r0)) return null

  const geometry = String((r0 as Record<string, unknown>).geometry || '').trim()
  if (!geometry) return null

  const coords = decodePolyline6ToLngLatPairs(geometry)
  if (coords.length < 2) return null

  const distanceMetersRaw = (r0 as Record<string, unknown>).distance
  const durationSecRaw = (r0 as Record<string, unknown>).duration
  const distanceMeters = typeof distanceMetersRaw === 'number' && Number.isFinite(distanceMetersRaw) && distanceMetersRaw > 0
    ? distanceMetersRaw
    : measurePolylineMeters(coords)
  const durationSec = typeof durationSecRaw === 'number' && Number.isFinite(durationSecRaw) && durationSecRaw > 0
    ? durationSecRaw
    : null

  const routeId = `grabmaps:route:${hashStringToHex(`${args.name}:${geometry.slice(0, 64)}`)}`
  const start = coords[0]!
  const end = coords[coords.length - 1]!
  const nodes: GraphNode[] = [
    {
      id: `${routeId}:start`,
      type: 'RoutePoint',
      label: 'Start',
      properties: {
        geo: { lng: start[0], lat: start[1] },
        kind: 'route',
      } as unknown as Record<string, JSONValue>,
    },
    {
      id: `${routeId}:end`,
      type: 'RoutePoint',
      label: 'End',
      properties: {
        geo: { lng: end[0], lat: end[1] },
        kind: 'route',
      } as unknown as Record<string, JSONValue>,
    },
  ]

  const lineFeature = {
    type: 'Feature',
    id: routeId,
    geometry: { type: 'LineString', coordinates: coords },
    properties: {
      id: routeId,
      label: 'GrabMaps route',
      kgCategory: 'route',
      distance_m: distanceMeters,
      ...(durationSec != null ? { duration_s: durationSec } : {}),
    },
  } satisfies JSONValue

  const graphData: GraphData = {
    type: 'Graph',
    context: 'grabmaps',
    nodes,
    edges: [],
    metadata: {
      kind: 'grabmaps',
      source: args.name,
      kgGeospatialLineFeatures: { type: 'FeatureCollection', features: [lineFeature] },
      kgGrabMaps: {
        routeId,
        distance_m: distanceMeters,
        ...(durationSec != null ? { duration_s: durationSec } : {}),
      },
    } as unknown as Record<string, JSONValue>,
  }

  return { graphData, warnings: [] }
}
