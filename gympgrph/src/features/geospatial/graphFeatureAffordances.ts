import type { FeatureCollection } from 'geojson'
import { pickNearestPointFeature } from './pickNearestPointFeature.js'

type GraphPointFeature = FeatureCollection['features'][number]
type MapPointerEvent = { point?: { x: number; y: number } }

type ProjectedMap = {
  getContainer: () => HTMLElement
  getCanvasContainer?: () => HTMLElement
  getLayer?: (id: string) => unknown
  queryRenderedFeatures?: (point: { x: number; y: number }, options?: { layers?: string[] }) => unknown[]
  setFeatureState?: (target: { source: string; id: string | number }, state: Record<string, boolean>) => void
  on: (event: string, listener: (event?: MapPointerEvent) => void) => void
  off?: (event: string, listener: (event?: MapPointerEvent) => void) => void
  project: (coordinate: [number, number]) => { x: number; y: number }
}

export type GraphFeatureAffordanceOptions = {
  features: readonly GraphPointFeature[]
  map: ProjectedMap
  sourceId?: string
  onActivate: (feature: GraphPointFeature) => void
  selectedFeatureIds?: ReadonlySet<string>
}

const selectedFeatureByMap = new WeakMap<object, { source: string; id: string | number }>()

function targetToken(role: 'poi' | 'edge', id: string, index: number): string {
  const slug = id.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || String(index + 1)
  return `geospatial-${role}-${slug}-${index + 1}`
}

function readFeatureId(feature: GraphPointFeature): string {
  const rawId = feature.id ?? feature.properties?.id
  return typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : ''
}

function readFeatureLabel(feature: GraphPointFeature): string {
  const properties = feature.properties && typeof feature.properties === 'object'
    ? feature.properties as Record<string, unknown>
    : {}
  const label = String(properties.label ?? properties.name ?? properties.title ?? readFeatureId(feature)).trim()
  const category = String(properties.category ?? properties.kgCategory ?? properties.type ?? 'place').trim()
  return `${label || 'Map feature'} · ${category || 'place'}`
}

function projectLineAnchor(
  map: ProjectedMap,
  coordinates: readonly unknown[],
  avoidPoints: readonly { x: number; y: number }[] = [],
): { x: number; y: number } | null {
  const points = coordinates.flatMap(coordinate => {
    if (!Array.isArray(coordinate) || typeof coordinate[0] !== 'number' || typeof coordinate[1] !== 'number') return []
    const point = map.project([coordinate[0], coordinate[1]])
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? [point] : []
  })
  if (points.length < 2) return null
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  if (!total) return points[0]
  const atFraction = (fraction: number) => {
    const target = total * fraction
    let walked = 0
    for (let index = 0; index < lengths.length; index += 1) {
      const length = lengths[index]
      if (length > 0 && walked + length >= target) {
        const ratio = (target - walked) / length
        return {
          x: points[index].x + (points[index + 1].x - points[index].x) * ratio,
          y: points[index].y + (points[index + 1].y - points[index].y) * ratio,
        }
      }
      walked += length
    }
    return points.at(-1) ?? null
  }
  let best = atFraction(0.5)
  if (avoidPoints.length === 0 || !best) return best
  let bestClearance = -1
  for (const fraction of [0.5, 0.25, 0.75, 0.125, 0.875, 0.375, 0.625, 0.0625, 0.9375, 0.1875, 0.8125]) {
    const candidate = atFraction(fraction)
    if (!candidate) continue
    let clearance = Number.POSITIVE_INFINITY
    for (const point of avoidPoints) clearance = Math.min(clearance, Math.hypot(candidate.x - point.x, candidate.y - point.y))
    if (clearance > bestClearance) {
      best = candidate
      bestClearance = clearance
    }
    if (clearance >= 48) break
  }
  return best
}

function projectFeatureAnchor(
  map: ProjectedMap,
  feature: GraphPointFeature,
  avoidPoints: readonly { x: number; y: number }[] = [],
): { x: number; y: number } | null {
  if (feature.geometry?.type === 'Point' && Array.isArray(feature.geometry.coordinates)) {
    const [lng, lat] = feature.geometry.coordinates
    if (typeof lng === 'number' && typeof lat === 'number') {
      const point = map.project([lng, lat])
      return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null
    }
  }
  if (feature.geometry?.type === 'LineString' && Array.isArray(feature.geometry.coordinates)) {
    return projectLineAnchor(map, feature.geometry.coordinates, avoidPoints)
  }
  return null
}

function separateHitTarget(
  point: { x: number; y: number },
  occupied: readonly { x: number; y: number }[],
  width: number,
  height: number,
): { x: number; y: number } {
  if (occupied.length === 0) return point
  const offsets = [
    [0, 48], [48, 0], [0, -48], [-48, 0],
    [34, 34], [34, -34], [-34, 34], [-34, -34],
    [0, 72], [72, 0], [0, -72], [-72, 0],
  ] as const
  let best = point
  let bestClearance = occupied.reduce((minimum, other) => Math.min(minimum, Math.hypot(point.x - other.x, point.y - other.y)), Number.POSITIVE_INFINITY)
  if (bestClearance >= 48) return point
  for (const [dx, dy] of offsets) {
    const candidate = { x: point.x + dx, y: point.y + dy }
    if (candidate.x < 24 || candidate.y < 24 || candidate.x > width - 24 || candidate.y > height - 24) continue
    const clearance = occupied.reduce((minimum, other) => Math.min(minimum, Math.hypot(candidate.x - other.x, candidate.y - other.y)), Number.POSITIVE_INFINITY)
    if (clearance > bestClearance) { best = candidate; bestClearance = clearance }
    if (clearance >= 48) return candidate
  }
  return best
}

/** Adds 44px keyboard-operable hit targets; the renderer paints hover and selected states. */
export function bindGraphFeatureAffordances({
  features,
  map,
  sourceId,
  onActivate,
  selectedFeatureIds: selectedFeatureIdsOverride,
}: GraphFeatureAffordanceOptions): () => void {
  const selectedFeatureIds = selectedFeatureIdsOverride ?? new Set(features.filter(feature => {
    const properties = feature.properties
    return properties && typeof properties === 'object' && (properties as Record<string, unknown>).kgSelected === true
  }).map(readFeatureId))
  const host = map.getContainer()
  const pointFeatures = features.filter(feature => feature.geometry?.type === 'Point')
  const readPointAnchors = () => pointFeatures.flatMap(feature => {
    const point = projectFeatureAnchor(map, feature)
    return point ? [point] : []
  })
  const initialPointAnchors = readPointAnchors()
  let rememberedSelection = selectedFeatureByMap.get(map as object)
  if (rememberedSelection && rememberedSelection.source === sourceId && !selectedFeatureIds.has(String(rememberedSelection.id))) {
    try { map.setFeatureState?.(rememberedSelection, { selected: false }) } catch { /* source can be replaced during style changes */ }
    selectedFeatureByMap.delete(map as object)
    rememberedSelection = undefined
  }
  const selectedTarget = (feature: GraphPointFeature) => {
    const id = feature.id
    return sourceId && (typeof id === 'string' || typeof id === 'number') ? { source: sourceId, id } : null
  }
  const setFeatureState = (feature: GraphPointFeature, state: Record<string, boolean>) => {
    const target = selectedTarget(feature)
    if (!target || typeof map.setFeatureState !== 'function') return
    try {
      map.setFeatureState(target, state)
    } catch {
      // A map style can replace its source between the frame and this pointer event.
    }
  }
  let hoveredFeature: GraphPointFeature | null = null
  const syncMapHover = (event?: MapPointerEvent) => {
    const point = event?.point
    const hits = point && sourceId ? map.queryRenderedFeatures?.(point) ?? [] : []
    const feature = hits.find(value => {
      const candidate = value as GraphPointFeature & { source?: unknown }
      return candidate.source === sourceId && candidate.geometry?.type === 'LineString'
    }) ?? hits.find(value => {
      const candidate = value as GraphPointFeature & { source?: unknown }
      return candidate.source === sourceId && candidate.geometry?.type === 'Point'
    })
    const next = feature as GraphPointFeature | undefined
    if (hoveredFeature && (!next || readFeatureId(hoveredFeature) !== readFeatureId(next))) {
      setFeatureState(hoveredFeature, { hovered: false })
    }
    if (next && (!hoveredFeature || readFeatureId(hoveredFeature) !== readFeatureId(next))) {
      setFeatureState(next, { hovered: true })
    }
    hoveredFeature = next ?? null
  }
  const clearMapHover = () => {
    if (hoveredFeature) setFeatureState(hoveredFeature, { hovered: false })
    hoveredFeature = null
  }
  const isSelected = (feature: GraphPointFeature) => {
    const id = readFeatureId(feature)
    return selectedFeatureIds.has(id)
      || (!!rememberedSelection && rememberedSelection.source === sourceId && String(rememberedSelection.id) === id)
  }
  const selectFeature = (feature: GraphPointFeature) => {
    const target = selectedTarget(feature)
    const previous = selectedFeatureByMap.get(map as object)
    if (previous && (previous.source !== target?.source || previous.id !== target?.id)) {
      try { map.setFeatureState?.(previous, { selected: false }) } catch { /* source can be replaced during style changes */ }
    }
    if (target) {
      setFeatureState(feature, { selected: true, hovered: false })
      selectedFeatureByMap.set(map as object, target)
    }
    const selectedId = readFeatureId(feature)
    for (const entry of entries.values()) {
      entry.button.setAttribute('aria-pressed', String(readFeatureId(entry.feature) === selectedId))
      entry.syncTargetEmphasis()
    }
  }
  const doc = host.ownerDocument
  const viewport = doc.defaultView
  const surface = doc.createElement('section')
  surface.setAttribute('role', 'group')
  surface.setAttribute('aria-label', 'Interactive map features')
  surface.dataset.kgGraphFeatureControls = '1'
  Object.assign(surface.style, {
    position: 'fixed',
    inset: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
    zIndex: '61',
  })
  const connectorSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
  Object.assign(connectorSvg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' })
  connectorSvg.setAttribute('aria-hidden', 'true')
  surface.append(connectorSvg)

  const entries = new Map<string, {
    button: HTMLButtonElement
    feature: GraphPointFeature
    connector: SVGLineElement | null
    glyph: HTMLSpanElement | null
    syncTargetEmphasis: () => void
  }>()
  for (const [index, feature] of features.entries()) {
    if (feature.geometry?.type !== 'Point' && feature.geometry?.type !== 'LineString') continue
    const id = readFeatureId(feature)
    if (!id) continue
    const anchor = projectFeatureAnchor(map, feature, initialPointAnchors)
    if (!anchor) continue

    const label = readFeatureLabel(feature)
    const role = feature.geometry.type === 'LineString' ? 'edge' : 'poi'
    const properties = feature.properties && typeof feature.properties === 'object'
      ? feature.properties as Record<string, unknown>
      : {}
    const sourceFeatureId = String(properties.kgSourceFeatureId ?? properties.id ?? id).trim() || id
    const button = doc.createElement('button')
    button.type = 'button'
    if (role === 'poi') {
      button.dataset.kgSourceFeature = id
      button.dataset.kgSourceFeatureId = sourceFeatureId
      button.dataset.kgGraphFeature = id
    } else {
      button.dataset.kgGraphEdge = id
    }
    button.setAttribute('data-selection-target', targetToken(role, id, index))
    button.setAttribute('aria-label', `Select ${label} ${role === 'edge' ? 'edge' : 'on the map'}`)
    button.setAttribute('aria-pressed', String(isSelected(feature)))
    button.title = label
    const connector = doc.createElementNS('http://www.w3.org/2000/svg', 'line')
    if (connector) {
      Object.assign(connector.style, {
        stroke: role === 'edge' ? 'rgba(71, 85, 105, .68)' : 'rgba(37, 99, 235, .62)',
        strokeWidth: '1.25px',
        vectorEffect: 'non-scaling-stroke',
      })
      connectorSvg.append(connector)
    }
    const glyph = doc.createElement('span')
    if (glyph) {
      glyph.setAttribute('aria-hidden', 'true')
      Object.assign(glyph.style, {
        position: 'absolute', left: '50%', top: '50%', width: '10px', height: '10px',
        transform: 'translate(-50%, -50%)', border: '2px solid #ffffff', borderRadius: '50%',
        background: '#64748b', boxShadow: '0 0 0 1px rgba(15, 23, 42, .42)', pointerEvents: 'none',
      })
      if (role === 'poi') glyph.style.display = 'none'
      button.append(glyph)
    }
    Object.assign(button.style, {
      position: 'absolute',
      width: '44px',
      height: '44px',
      padding: '0',
      border: '0',
      borderRadius: '50%',
      background: 'transparent',
      color: 'transparent',
      outline: 'none',
      outlineOffset: '0',
      cursor: 'pointer',
      pointerEvents: 'auto',
      zIndex: role === 'edge' ? '3' : '2',
      touchAction: 'manipulation',
      transform: 'translate(-50%, -50%)',
    })
    let wasHovered = false
    const syncTargetEmphasis = () => {
      const hovered = button.matches(':hover, :focus')
      const active = hovered || button.getAttribute('aria-pressed') === 'true'
      button.style.zIndex = active ? '10' : role === 'edge' ? '3' : '2'
      if (glyph) {
        glyph.style.width = active ? '12px' : '10px'
        glyph.style.height = active ? '12px' : '10px'
        glyph.style.background = active ? '#2563eb' : '#64748b'
        glyph.style.boxShadow = active ? '0 0 0 2px rgba(37, 99, 235, .28)' : '0 0 0 1px rgba(15, 23, 42, .42)'
      }
      if (hovered !== wasHovered) {
        wasHovered = hovered
        setFeatureState(feature, { hovered })
      }
    }
    button.addEventListener('pointerenter', syncTargetEmphasis)
    button.addEventListener('pointerleave', syncTargetEmphasis)
    button.addEventListener('focus', syncTargetEmphasis)
    button.addEventListener('blur', syncTargetEmphasis)
    syncTargetEmphasis()
    button.addEventListener('pointerdown', event => event.stopPropagation())
    button.addEventListener('pointerup', event => event.stopPropagation())
    button.addEventListener('mousedown', event => event.stopPropagation())
    button.addEventListener('mouseup', event => event.stopPropagation())
    button.addEventListener('touchstart', event => event.stopPropagation())
    button.addEventListener('touchend', event => event.stopPropagation())
    button.addEventListener('dblclick', event => event.stopPropagation())
    button.addEventListener('click', event => {
      event.stopPropagation()
      const selected = feature
      selectFeature(selected)
      onActivate(selected)
    })
    entries.set(`${role}:${id}`, { button, feature, connector, glyph, syncTargetEmphasis })
    surface.append(button)
  }

  const position = () => {
    const width = host.clientWidth
    const height = host.clientHeight
    const bounds = host.getBoundingClientRect()
    const pointAnchors = readPointAnchors()
    const hitTargets: { x: number; y: number }[] = []
    for (const { button, feature, connector, glyph } of entries.values()) {
      const anchor = projectFeatureAnchor(map, feature)
      if (!anchor) continue
      const isEdge = feature.geometry?.type === 'LineString'
      const occupied = isEdge ? [...pointAnchors, ...hitTargets] : hitTargets
      const point = separateHitTarget(anchor, occupied, width, height)
      const displaced = Math.hypot(point.x - anchor.x, point.y - anchor.y) >= 24
      const visible = Number.isFinite(point.x) && Number.isFinite(point.y)
        && point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height
      button.hidden = !visible
      if (!visible) continue
      button.style.left = `${bounds.left + point.x * (bounds.width / Math.max(1, width))}px`
      button.style.top = `${bounds.top + point.y * (bounds.height / Math.max(1, height))}px`
      const centerX = bounds.left + point.x * (bounds.width / Math.max(1, width))
      const centerY = bounds.top + point.y * (bounds.height / Math.max(1, height))
      if (connector) {
        connector.setAttribute('x1', String(bounds.left + anchor.x * (bounds.width / Math.max(1, width))))
        connector.setAttribute('y1', String(bounds.top + anchor.y * (bounds.height / Math.max(1, height))))
        connector.setAttribute('x2', String(centerX))
        connector.setAttribute('y2', String(centerY))
        connector.style.display = displaced ? 'block' : 'none'
      }
      if (button.dataset.kgSourceFeature && glyph) glyph.style.display = displaced ? 'block' : 'none'
      const hitTarget = doc.elementFromPoint(centerX, centerY)
      if (hitTarget && hitTarget !== button && !surface.contains(hitTarget) && !host.contains(hitTarget)) button.hidden = true
      if (!button.hidden) hitTargets.push(point)
    }
  }

  const canvas = map.getCanvasContainer?.() ?? host
  const onCanvasClick = (event: MouseEvent) => {
    if (event.button !== 0) return
    const bounds = host.getBoundingClientRect()
    const x = (event.clientX - bounds.left) * (host.clientWidth / Math.max(1, bounds.width))
    const y = (event.clientY - bounds.top) * (host.clientHeight / Math.max(1, bounds.height))
    if (x < 0 || y < 0 || x > host.clientWidth || y > host.clientHeight) return
    const edgeLayerIds = sourceId
      ? [`${sourceId}:routes`, `${sourceId}:infrastructure-lines`].filter(layerId => {
          try { return !!map.getLayer?.(layerId) } catch { return false }
        })
      : []
    const edgeHits = edgeLayerIds.length > 0
      ? map.queryRenderedFeatures?.({ x, y }, { layers: edgeLayerIds }) ?? []
      : []
    const edge = edgeHits.find(value => {
      const geometry = value && typeof value === 'object' ? (value as { geometry?: { type?: unknown } }).geometry : null
      return geometry?.type === 'LineString'
    })
    if (edge) {
      event.preventDefault()
      event.stopImmediatePropagation()
      selectFeature(edge as GraphPointFeature)
      onActivate(edge as GraphPointFeature)
      return
    }
    const hits = map.queryRenderedFeatures?.({ x, y }) ?? []
    const regionHit = hits.some(value => {
      const properties = value && typeof value === 'object' ? (value as { properties?: unknown }).properties : null
      return properties && typeof properties === 'object'
        && (properties as Record<string, unknown>).localPoiRole === 'region'
    })
    const feature = pickNearestPointFeature(features, { x, y }, (lng, lat) => map.project([lng, lat]))
    if (feature) {
      event.preventDefault()
      event.stopImmediatePropagation()
      selectFeature(feature)
      onActivate(feature)
    } else if (regionHit) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }

  doc.body.append(surface)
  canvas.addEventListener('click', onCanvasClick, true)
  map.on('move', position)
  map.on('resize', position)
  map.on('mousemove', syncMapHover)
  map.on('mouseout', clearMapHover)
  viewport?.addEventListener('resize', position)
  viewport?.addEventListener('scroll', position, true)
  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(position)
    : null
  resizeObserver?.observe(host)
  position()
  return () => {
    map.off?.('move', position)
    map.off?.('resize', position)
    map.off?.('mousemove', syncMapHover)
    map.off?.('mouseout', clearMapHover)
    canvas.removeEventListener('click', onCanvasClick, true)
    viewport?.removeEventListener('resize', position)
    viewport?.removeEventListener('scroll', position, true)
    resizeObserver?.disconnect()
    surface.remove()
  }
}
