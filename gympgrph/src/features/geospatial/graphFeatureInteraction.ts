import React from 'react'
import type { FeatureCollection } from 'geojson'
import {
  normalizeGeoPoiRichMediaProperties,
  resolveGeoPoiAddressFromProperties,
  resolveGeoPoiCategoryFromProperties,
  type GeoPoiRichMediaProperties,
} from 'grph-shared/geospatial/poiRichMedia'
import { emitGraphMapFeatureSelected } from './graphFeatureSelectionEvent.js'
import { pickNearestPointFeature, type ProjectedPoint } from './pickNearestPointFeature.js'

export type RichMediaPoiDetail = {
  kind?: 'poi' | 'edge'
  label: string
  lng: number
  lat: number
  address?: string
  category?: string
  properties?: GeoPoiRichMediaProperties
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function getOverlayHandlers(snapshot: unknown, handlers: unknown): Record<string, unknown> | null {
  if (isRecord(handlers)) return handlers
  const snapshotHandlers = isRecord(snapshot) ? snapshot.handlers : null
  return isRecord(snapshotHandlers) ? snapshotHandlers : null
}

export function readGraphFeaturePoiDetail(feature: FeatureCollection['features'][number]): RichMediaPoiDetail | null {
  if (feature.geometry?.type !== 'Point' || !Array.isArray(feature.geometry.coordinates)) return null
  const [lngRaw, latRaw] = feature.geometry.coordinates
  const lng = Number(lngRaw)
  const lat = Number(latRaw)
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null
  const rawProperties = isRecord(feature.properties) ? feature.properties : {}
  const properties = normalizeGeoPoiRichMediaProperties({
    ...rawProperties,
    kgSourceFeatureId: rawProperties.kgSourceFeatureId ?? String(feature.id ?? rawProperties.id ?? ''),
  })
  const label = String(rawProperties.label ?? rawProperties.name ?? rawProperties.title ?? feature.id ?? 'POI').trim()
  return {
    label: label || 'POI', lng, lat,
    address: resolveGeoPoiAddressFromProperties(properties),
    category: resolveGeoPoiCategoryFromProperties(properties),
    properties,
  }
}

export function readGraphFeatureEdgeDetail(
  feature: FeatureCollection['features'][number],
  graphData: unknown,
): RichMediaPoiDetail | null {
  if (feature.geometry?.type !== 'LineString') return null
  const coordinates = feature.geometry.coordinates.flatMap(coordinate => {
    const lng = Number(coordinate[0]), lat = Number(coordinate[1])
    return Number.isFinite(lng) && Number.isFinite(lat) ? [[lng, lat] as const] : []
  })
  if (coordinates.length < 2) return null
  const lengths = coordinates.slice(1).map((point, index) => Math.hypot(
    point[0] - coordinates[index]![0], point[1] - coordinates[index]![1],
  ))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  let lng = coordinates[0]![0], lat = coordinates[0]![1]
  if (total > 0) {
    let remaining = total / 2
    for (let index = 0; index < lengths.length; index += 1) {
      const length = lengths[index]!
      if (length > 0 && remaining <= length) {
        const start = coordinates[index]!, end = coordinates[index + 1]!
        const ratio = remaining / length
        lng = start[0] + (end[0] - start[0]) * ratio
        lat = start[1] + (end[1] - start[1]) * ratio
        break
      }
      remaining -= length
    }
  }
  const featureProperties = isRecord(feature.properties) ? feature.properties : {}
  const edgeId = String(feature.id ?? featureProperties.id ?? '').trim()
  const graph = isRecord(graphData) ? graphData : {}
  const graphEdges = Array.isArray(graph.edges) ? graph.edges : []
  const graphEdge = graphEdges.find(value => isRecord(value) && String(value.id ?? '').trim() === edgeId)
  const edge = isRecord(graphEdge) ? graphEdge : {}
  const edgeProperties = isRecord(edge.properties) ? edge.properties : {}
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : []
  const nodeLabel = (id: string) => {
    const node = nodes.find(value => isRecord(value) && String(value.id ?? '').trim() === id)
    return isRecord(node) ? String(node.label ?? id).trim() || id : id
  }
  const sourceId = String(edge.source ?? edge.from ?? '').trim()
  const targetId = String(edge.target ?? edge.to ?? '').trim()
  const category = String(featureProperties.kgCategory ?? '').trim().toLowerCase() === 'infrastructure'
    ? 'Infrastructure edge'
    : 'Route'
  const mode = String(edge.type ?? edgeProperties.mode ?? featureProperties.mode ?? '').trim()
  const { kgColor: _color, kgWidth: _width, kgOpacity: _opacity, kgDashed: _dashed, kgSelected: _mapSelected, ...featureData } = featureProperties
  const { selected: _selected, ...edgeData } = edgeProperties
  const properties = normalizeGeoPoiRichMediaProperties({
    ...featureData,
    ...edgeData,
    category,
    ...(mode ? { mode } : {}),
    from: sourceId ? nodeLabel(sourceId) : `${coordinates[0]![1].toFixed(6)}, ${coordinates[0]![0].toFixed(6)}`,
    to: targetId ? nodeLabel(targetId) : `${coordinates.at(-1)![1].toFixed(6)}, ${coordinates.at(-1)![0].toFixed(6)}`,
    ...(edgeId ? { kgSourceFeatureId: edgeId } : {}),
  })
  return {
    kind: 'edge',
    label: String(featureProperties.label ?? edge.label ?? edgeId ?? 'Map edge').trim() || 'Map edge',
    lng,
    lat,
    category,
    properties,
  }
}

export function useGraphFeatureActivation(
  snapshot: unknown,
  handlers: unknown,
  onPoiClick: (detail: RichMediaPoiDetail) => void,
) {
  return React.useCallback((feature: unknown) => {
    const record = isRecord(feature) ? feature : null
    const properties = isRecord(record?.properties) ? record.properties : {}
    const nodeId = String(record?.id ?? properties.id ?? '').trim()
    const overlayHandlers = getOverlayHandlers(snapshot, handlers)
    const selectNode = overlayHandlers?.selectNode
    if (nodeId && typeof selectNode === 'function') {
      const setSource = overlayHandlers?.setSelectionSource
      if (typeof setSource === 'function') (setSource as (source: 'canvas') => void)('canvas')
      const selectGraphNode = selectNode as (id: string) => void
      selectGraphNode(nodeId)
    }
    if (!record) return
    const graphFeatureId = String(record.id ?? properties.id ?? '').trim()
    const sourceFeatureId = String(properties.kgSourceFeatureId ?? graphFeatureId).trim()
    if (graphFeatureId && sourceFeatureId) emitGraphMapFeatureSelected({ sourceFeatureId, graphFeatureId })
    const detail = readGraphFeaturePoiDetail(feature as FeatureCollection['features'][number])
    if (detail) onPoiClick(detail)
  }, [handlers, onPoiClick, snapshot])
}

export function pickNearestGraphFeatureForClick(
  features: FeatureCollection['features'],
  point: unknown,
  project: (coordinate: [number, number]) => ProjectedPoint,
  pickFeature: (features: unknown[], point: unknown) => unknown | null,
): unknown | null {
  if (!isRecord(point)) return null
  const x = Number(point.x)
  const y = Number(point.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const nearest = pickNearestPointFeature(features, { x, y }, (lng, lat) => {
    try {
      const projected = project([lng, lat])
      return projected ? { x: Number(projected.x), y: Number(projected.y) } : null
    } catch {
      return null
    }
  })
  return nearest ? pickFeature([nearest], point) : null
}
