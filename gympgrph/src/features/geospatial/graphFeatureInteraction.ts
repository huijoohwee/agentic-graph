import React from 'react'
import type { FeatureCollection } from 'geojson'
import { hashStringToHex } from 'grph-shared/hash/stringHash'
import {
  normalizeGeoPoiRichMediaProperties,
  resolveGeoPoiAddressFromProperties,
  resolveGeoPoiCategoryFromProperties,
  type GeoPoiRichMediaProperties,
} from 'grph-shared/geospatial/poiRichMedia'
import { emitGraphMapFeatureSelected } from './graphFeatureSelectionEvent.js'
import { bindGraphFeatureAffordances } from './graphFeatureAffordances.js'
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

export function getSnapshotSelectedEdgeIds(snapshot: unknown): Set<string> {
  if (!isRecord(snapshot)) return new Set<string>()
  const out = new Set<string>()
  const selectedEdgeId = snapshot.selectedEdgeId
  if (typeof selectedEdgeId === 'string' && selectedEdgeId.trim()) out.add(selectedEdgeId.trim())
  const selectedEdgeIds = snapshot.selectedEdgeIds
  if (Array.isArray(selectedEdgeIds)) {
    for (const raw of selectedEdgeIds) {
      if (typeof raw === 'string' && raw.trim()) out.add(raw.trim())
    }
  }
  return out
}

export function getSnapshotGeospatialPanelNodeIds(snapshot: unknown): Set<string> {
  if (!isRecord(snapshot)) return new Set<string>()
  const raw = snapshot.geospatialPanelNodeIds
  if (!Array.isArray(raw)) return new Set<string>()
  const out = new Set<string>()
  for (const item of raw) {
    const id = typeof item === 'string' ? item.trim() : ''
    if (id) out.add(id)
  }
  return out
}

export function buildIdSetSignature(scope: string, ids: Set<string>): string {
  if (ids.size === 0) return `${scope}:0`
  const normalized = Array.from(ids).map(id => String(id || '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b))
  if (normalized.length === 0) return `${scope}:0`
  return `${scope}:${normalized.length}:${hashStringToHex(`${scope}|${normalized.join('|')}`)}`
}

type GraphMapFeatureClickCycle = { pointKey: string; nodeIds: string[]; nextIndex: number }
type GraphMapSelectionMap = Parameters<typeof bindGraphFeatureAffordances>[0]['map'] & {
  getLayer?: (id: string) => unknown
  queryRenderedFeatures: (point: { x: number; y: number }, options: { layers: string[] }) => unknown[]
  off: (event: string, listener: (event: any) => void) => void
}

export function bindGraphMapFeatureSelection(options: {
  features: FeatureCollection['features']
  map: Parameters<typeof bindGraphFeatureAffordances>[0]['map']
  sourceId: string
  pointsLayerId: string
  routesLayerId: string
  graphData: unknown
  handlers: Record<string, unknown>
  cycle: { current: GraphMapFeatureClickCycle | null }
  activateGraphFeature: (feature: FeatureCollection['features'][number]) => void
  onPoiClick: (detail: RichMediaPoiDetail) => void
}): () => void {
  const { features, sourceId, pointsLayerId, routesLayerId, graphData, handlers, cycle, activateGraphFeature, onPoiClick } = options
  const map = options.map as GraphMapSelectionMap
  const readFeatureNodeId = (feature: unknown): string => {
    const record = isRecord(feature) ? feature : null
    if (!record) return ''
    const properties = isRecord(record.properties) ? record.properties : {}
    return String(record.id ?? properties.id ?? '').trim()
  }
  const activateMapFeature = (feature: FeatureCollection['features'][number]) => {
    if (feature.geometry?.type === 'LineString') {
      const edgeId = readFeatureNodeId(feature)
      const selectEdge = handlers.selectEdge
      if (edgeId && typeof selectEdge === 'function') {
        const dismissPoiPanel = handlers.dismissGeospatialPoiPanel
        if (typeof dismissPoiPanel === 'function') (dismissPoiPanel as () => boolean)()
        const setSource = handlers.setSelectionSource
        if (typeof setSource === 'function') (setSource as (source: 'canvas') => void)('canvas')
        ;(selectEdge as (id: string) => void)(edgeId)
        const detail = readGraphFeatureEdgeDetail(feature, graphData)
        if (detail) onPoiClick(detail)
        return
      }
    }
    activateGraphFeature(feature)
  }
  const disposeAffordances = bindGraphFeatureAffordances({ features, map, sourceId, onActivate: activateMapFeature })
  const getClickPointKey = (point: unknown): string => {
    if (!isRecord(point)) return ''
    const x = Number(point.x), y = Number(point.y)
    return Number.isFinite(x) && Number.isFinite(y) ? `${Math.round(x)}:${Math.round(y)}` : ''
  }
  const pickFeatureForClick = (candidates: unknown[], point: unknown): unknown | null => {
    const pointKey = getClickPointKey(point)
    const nodeFeatures = candidates
      .map(feature => ({ feature, nodeId: readFeatureNodeId(feature) }))
      .filter(entry => !!entry.nodeId)
    if (!nodeFeatures.length) {
      cycle.current = null
      return null
    }
    const nodeIds = nodeFeatures.map(entry => entry.nodeId)
    const previous = cycle.current
    const sameCycle = !!previous && previous.pointKey === pointKey
      && previous.nodeIds.length === nodeIds.length
      && previous.nodeIds.every((id, index) => id === nodeIds[index])
    const index = sameCycle && previous ? previous.nextIndex % nodeFeatures.length : 0
    cycle.current = { pointKey, nodeIds, nextIndex: (index + 1) % nodeFeatures.length }
    return nodeFeatures[index]?.feature ?? null
  }
  const onClick = (event: any) => {
    try {
      const rawPoint = isRecord(event) ? event.point : null
      if (!isRecord(rawPoint)) return
      const point = { x: Number(rawPoint.x), y: Number(rawPoint.y) }
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return
      const routeLayerExists = (() => { try { return !!map.getLayer?.(routesLayerId) } catch { return false } })()
      const routeFeatures = routeLayerExists ? map.queryRenderedFeatures(point, { layers: [routesLayerId] }) : []
      const edge = Array.isArray(routeFeatures)
        ? routeFeatures.find(feature => isRecord(feature) && isRecord(feature.geometry) && feature.geometry.type === 'LineString')
        : null
      if (edge) {
        activateMapFeature(edge as FeatureCollection['features'][number])
        return
      }
      const candidates = map.queryRenderedFeatures(point, { layers: [pointsLayerId] })
      let first = Array.isArray(candidates) ? pickFeatureForClick(candidates, point) : null
      if (!first) first = pickNearestGraphFeatureForClick(features, point, coordinate => map.project(coordinate), pickFeatureForClick)
      if (first) activateMapFeature(first as FeatureCollection['features'][number])
    } catch {
      void 0
    }
  }
  const onLeave = () => { cycle.current = null }
  map.on('click', onClick)
  map.on('mouseout', onLeave)
  return () => {
    disposeAffordances()
    try {
      map.off('click', onClick)
      map.off('mouseout', onLeave)
    } catch {
      void 0
    }
  }
}
