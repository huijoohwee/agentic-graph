import React from 'react'
import { hashStringToHex } from 'grph-shared/hash/stringHash'
import {
  normalizeGeoPoiRichMediaProperties,
} from 'grph-shared/geospatial/poiRichMedia'
import { UI_THEME_TOKENS } from 'grph-shared/ui/themeTokens'
import { useGympgrphStore } from './store.js'
import { useMapLibreBasemap } from './features/geospatial/useMapLibreBasemap.js'
import { bindMapLibreKeyboardCameraControls } from './features/geospatial/mapLibreKeyboardCameraControls.js'
import {
  bindMapLibreCanvasSemanticOwner,
  type MapLibreCanvasSemanticOwner,
} from './features/geospatial/mapLibreCanvasSemanticOwner.js'
import { NATIVE_GEOSPATIAL_MAPLIBRE_OWNER } from './features/geospatial/mapLibreHostLease.js'
import { useFlightGeoOverlayMapLibrePresentation } from './features/geospatial/useFlightGeoOverlayMapLibrePresentation.js'
import { useCityGeoOverlayMapLibrePresentation } from './features/geospatial/useCityGeoOverlayMapLibrePresentation.js'
import { useGameModeCityContextMapLibrePresentation } from './features/geospatial/useGameModeCityContextMapLibrePresentation.js'
import { useGameModeGeoOverlayMapLibrePresentation } from './features/geospatial/useGameModeGeoOverlayMapLibrePresentation.js'
import {
  gameModeNeedsMapKeyboardFallback,
  gameModeOwnsKeyboardInput,
  type GameModeGeoOverlaySnapshot,
} from './gameModeGeoOverlayMapLibre.js'
import { useGeospatialPresentationCameraOwner } from './features/geospatial/useGeospatialPresentationCameraOwner.js'
import { useGeospatialCameraFitRuntime } from './features/geospatial/useGeospatialCameraFitRuntime.js'
import { readCityGeoOverlay } from './cityGeoOverlay.js'
import {
  readFlightGeoOverlay,
  subscribeFlightGeoOverlay,
  type FlightGeoOverlayPresentation,
} from './flightGeoOverlay.js'
import type { GeospatialPresentationCameraOwner } from './features/geospatial/geospatialPresentationCameraOwner.js'
import { useGraphFeatureActivation, pickNearestGraphFeatureForClick, readGraphFeatureEdgeDetail, type RichMediaPoiDetail } from './features/geospatial/graphFeatureInteraction.js'
import { LS_KEYS } from './lib/config.js'
import { onGeospatialModeChanged, type GeospatialViewMode } from 'grph-shared/geospatial/events'
import { GEOSPATIAL_POINT_STYLE_CHANGED_EVENT, GEOSPATIAL_STYLE_URL_CHANGED_EVENT } from 'grph-shared/geospatial/constants'
import { computeBoundsFromCollections } from './geo.js'
import {
  clearGeoJsonSourceData,
  ensureDatasetLayer,
  isMapLibreStyleReady,
  projectGeospatialAreaFeatures,
  readGeoJsonSourceData,
  setGeoJsonSourceData,
} from './maplibreLayers.js'
import { colorForDataset } from './colors.js'
import { isPointOnlyFeatureCollection } from './selection.js'
import {
  DEFAULT_GEOSPATIAL_VIEW_MODE,
  FLIGHT_GEO_BOOTSTRAP_STYLE,
  isGrabMapsPresetActive,
  normalizeGeospatialViewMode,
  normalizePersistedGeospatialStyleUrl,
  resolveEffectiveGeospatialStyleUrl,
  sceneViewMode,
} from './features/geospatial/basemapStyle.js'
import {
  MAIN_PANEL_DEFAULT_GEOSPATIAL_POINT_STYLE_CONFIG,
  pointStyleConfigSignature,
  readGeospatialPointStyleConfig,
} from './features/geospatial/pointStyleConfig.js'
import type { FeatureCollection } from 'geojson'
import { useEnhancedGeospatialHostLayers } from './useEnhancedGeospatialHostLayers.js'
import { directoryRegion, useSceneDirectory, useDirectoryPalette, useMapWebGLAvailable, type DirectoryPaletteAdapter } from './features/geospatial/sceneDirectory.js'
import { DirectoryAttribution, SvgSceneMap } from './features/geospatial/SvgSceneMap.js'
import { markSelectedGeoGraphFeatures, resolveSelectedGeoGraphNodeIds } from './features/geospatial/selectedGraphFeatureIds.js'
import { bindGraphFeatureAffordances } from './features/geospatial/graphFeatureAffordances.js'

type GeospatialOverlayHostProps = {
  active?: boolean
  keyboardNavigationEnabled?: boolean
  gameplayPresentationOwner: GeospatialPresentationCameraOwner
  cityDirectoryRequested?: boolean
  directoryPalette: DirectoryPaletteAdapter
  semanticMediaOwner?: MapLibreCanvasSemanticOwner | null
  snapshot?: unknown
  handlers?: unknown
  onFlightOverlayPresented?: (
    presentation: FlightGeoOverlayPresentation,
  ) => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

function readNestedValue(root: unknown, path: ReadonlyArray<string>): unknown {
  let current: unknown = root
  for (const segment of path) {
    if (!isRecord(current)) return undefined
    current = current[segment]
  }
  return current
}

function getSnapshotGraphData(snapshot: unknown): unknown {
  if (!isRecord(snapshot)) return null
  return snapshot.graphData
}

function getSnapshotGraphRevision(snapshot: unknown): number {
  if (!isRecord(snapshot)) return 0
  const raw = snapshot.graphRevision
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0
}

function getSnapshotGameModeGeoOverlay(snapshot: unknown): GameModeGeoOverlaySnapshot | null {
  if (!isRecord(snapshot) || !isRecord(snapshot.gameModeGeoOverlay)) return null
  const overlay = snapshot.gameModeGeoOverlay
  return overlay.active === true
    && typeof overlay.runId === 'number'
    && typeof overlay.tick === 'number'
    && isRecord(overlay.player)
    && Array.isArray(overlay.npcs)
    ? overlay as unknown as GameModeGeoOverlaySnapshot
    : null
}

function getOverlayHandlers(snapshot: unknown, handlers: unknown): Record<string, unknown> | null {
  if (isRecord(handlers)) return handlers
  if (!isRecord(snapshot)) return null
  const snapshotHandlers = snapshot.handlers
  return isRecord(snapshotHandlers) ? snapshotHandlers : null
}

function getSnapshotSelectedNodeIds(snapshot: unknown): Set<string> {
  if (!isRecord(snapshot)) return new Set<string>()
  const out = new Set<string>()
  const selectedNodeId = snapshot.selectedNodeId
  if (typeof selectedNodeId === 'string' && selectedNodeId.trim()) out.add(selectedNodeId)
  const selectedNodeIds = snapshot.selectedNodeIds
  if (Array.isArray(selectedNodeIds)) {
    for (const raw of selectedNodeIds) {
      if (typeof raw !== 'string') continue
      const id = raw.trim()
      if (!id) continue
      out.add(id)
    }
  }
  return out
}

function getSnapshotSelectedEdgeIds(snapshot: unknown): Set<string> {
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

function getSnapshotGeospatialPanelNodeIds(snapshot: unknown): Set<string> {
  if (!isRecord(snapshot)) return new Set<string>()
  const raw = snapshot.geospatialPanelNodeIds
  if (!Array.isArray(raw)) return new Set<string>()
  const out = new Set<string>()
  for (let i = 0; i < raw.length; i += 1) {
    const id = typeof raw[i] === 'string' ? raw[i].trim() : ''
    if (!id) continue
    out.add(id)
  }
  return out
}

type FeatureProjection = {
  featureCollection: FeatureCollection
  featureById: Map<string, FeatureCollection['features'][number]>
  signature: string
}

function buildIdSetSignature(scope: string, ids: Set<string>): string {
  if (ids.size === 0) return `${scope}:0`
  const normalized = Array.from(ids).map(id => String(id || '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b))
  if (normalized.length === 0) return `${scope}:0`
  return `${scope}:${normalized.length}:${hashStringToHex(`${scope}|${normalized.join('|')}`)}`
}

function GeospatialPointLegend(props: {
  colors: {
    airport: string
    hotel: string
    poi: string
    route: string
  }
  visible: boolean
}): React.ReactElement | null {
  if (!props.visible) return null
  const items: Array<{ key: 'airport' | 'hotel' | 'poi' | 'route'; label: string }> = [
    { key: 'airport', label: 'Airport' },
    { key: 'hotel', label: 'Hotel' },
    { key: 'poi', label: 'POI' },
    { key: 'route', label: 'Route' },
  ]
  return (
    <aside
      className={`absolute left-2 bottom-2 z-20 pointer-events-auto rounded-md border px-2 py-1.5 text-xs shadow-sm ${UI_THEME_TOKENS.panel.border} ${UI_THEME_TOKENS.panel.overlayBg} ${UI_THEME_TOKENS.text.secondary}`}
      aria-label="Geospatial point legend"
      data-selection-target="geospatial.legend"
    >
      <p className={`mb-1 text-xs font-medium uppercase tracking-normal ${UI_THEME_TOKENS.text.tertiary}`}>Legend</p>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
        {items.map(item => (
          <li key={item.key} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full border border-white/80 shadow-[0_0_0_1px_rgba(15,23,42,0.16)]"
              style={{ backgroundColor: props.colors[item.key] }}
            />
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
    </aside>
  )
}

function buildFeatureCollectionFromGraphData(
  graphData: unknown,
  panelNodeIds: Set<string>,
  selectedNodeIds: Set<string>,
  selectedEdgeIds: Set<string>,
  graphRevision: number,
): FeatureProjection {
  const features: FeatureCollection['features'] = []
  const featureById = new Map<string, FeatureCollection['features'][number]>()
  const signatureParts: string[] = []
  const panelNodeIdsSignature = buildIdSetSignature('panel', panelNodeIds)
  const selectedNodeIdsSignature = buildIdSetSignature('selected', selectedNodeIds)
  const selectedEdgeIdsSignature = buildIdSetSignature('selected-edges', selectedEdgeIds)
  if (!isRecord(graphData)) {
    return {
      featureCollection: { type: 'FeatureCollection', features },
      featureById,
      signature: hashStringToHex(`n:0|${panelNodeIdsSignature}|${selectedNodeIdsSignature}|${selectedEdgeIdsSignature}|rev:${graphRevision}`),
    }
  }
  const meta = isRecord(graphData.metadata) ? graphData.metadata : null
  const lineFeaturesRaw = meta ? readNestedValue(meta, ['kgGeospatialLineFeatures']) : null
  if (isRecord(lineFeaturesRaw) && String(lineFeaturesRaw.type || '') === 'FeatureCollection') {
    const inner = (lineFeaturesRaw as Record<string, unknown>).features
    if (Array.isArray(inner)) {
      for (let i = 0; i < inner.length; i += 1) {
        const f = inner[i]
        if (!isRecord(f)) continue
        const g = (f as Record<string, unknown>).geometry
        if (!isRecord(g) || String(g.type || '') !== 'LineString') continue
        const coords = (g as Record<string, unknown>).coordinates
        if (!Array.isArray(coords) || coords.length < 2) continue
        const props = isRecord((f as Record<string, unknown>).properties) ? (f as Record<string, unknown>).properties as Record<string, unknown> : {}
        const idRaw = (f as Record<string, unknown>).id
        const id = typeof idRaw === 'string' || typeof idRaw === 'number' ? String(idRaw) : ''
        const labelRaw = props.label
        const label = typeof labelRaw === 'string' && labelRaw.trim() ? labelRaw.trim() : 'Route'
        if (graphRevision <= 0 && signatureParts.length < 500) {
          signatureParts.push(`line:${hashStringToHex(JSON.stringify(f))}`)
        }
        const feature = {
          type: 'Feature',
          id: id || `kg-line:${i + 1}`,
          geometry: { type: 'LineString', coordinates: coords as any },
          properties: {
            ...props,
            label,
            kgCategory: typeof props.kgCategory === 'string' && props.kgCategory.trim() ? props.kgCategory : 'route',
            kgSelected: selectedEdgeIds.has(String(id || `kg-line:${i + 1}`)),
          } as any,
        } satisfies FeatureCollection['features'][number]
        features.push(feature)
        if (feature.id != null) {
          featureById.set(String(feature.id), feature)
        }
      }
    }
  }
  const areaFeaturesRaw = meta ? readNestedValue(meta, ['kgGeospatialAreaFeatures']) : null
  for (const { feature, signature } of projectGeospatialAreaFeatures(areaFeaturesRaw)) {
    features.push(feature)
    featureById.set(String(feature.id), feature)
    if (graphRevision <= 0 && signatureParts.length < 500) signatureParts.push(`area:${signature}`)
  }
  const nodesRaw = graphData.nodes
  if (!Array.isArray(nodesRaw)) {
    return {
      featureCollection: { type: 'FeatureCollection', features },
      featureById,
      signature: hashStringToHex(`n:0|${panelNodeIdsSignature}|${selectedNodeIdsSignature}|${selectedEdgeIdsSignature}|rev:${graphRevision}`),
    }
  }
  for (let i = 0; i < nodesRaw.length; i += 1) {
    const node = nodesRaw[i]
    if (!isRecord(node)) continue
    const nodeId = String(node.id || '').trim()
    if (!nodeId) continue
    if (panelNodeIds.has(nodeId)) continue
    const propsRaw = isRecord(node.properties) ? node.properties : {}
    const geoRaw = readNestedValue(propsRaw, ['geo'])
    const lat = readFiniteNumber(readNestedValue(geoRaw, ['lat']))
    const lng = readFiniteNumber(readNestedValue(geoRaw, ['lng']))
    if (lat == null || lng == null) continue
    const labelRaw = node.label
    const label = typeof labelRaw === 'string' && labelRaw.trim() ? labelRaw.trim() : nodeId
    const nodeTypeRaw = node.type
    const nodeType = typeof nodeTypeRaw === 'string' ? nodeTypeRaw : ''
    const category = (() => {
      const rawCandidates: unknown[] = [
        readNestedValue(propsRaw, ['cat']),
        readNestedValue(propsRaw, ['category']),
        readNestedValue(propsRaw, ['kgCategory']),
        readNestedValue(propsRaw, ['business_type']),
        readNestedValue(propsRaw, ['kind']),
        readNestedValue(propsRaw, ['type']),
        nodeType,
      ]
      for (const raw of rawCandidates) {
        const v = String(raw || '').trim().toLowerCase()
        if (!v) continue
        if (v.includes('airport')) return 'airport'
        if (v.includes('hotel') || v.includes('hostel') || v.includes('accommodation')) return 'hotel'
        if (v.includes('poi') || v.includes('attraction') || v.includes('landmark')) return 'poi'
        if (v.includes('route') || v.includes('line') || v.includes('flight')) return 'route'
      }
      return 'other'
    })()
    if (graphRevision <= 0 && signatureParts.length < 500) {
      signatureParts.push(`node:${hashStringToHex(JSON.stringify(node))}`)
    }
    const properties = normalizeGeoPoiRichMediaProperties(propsRaw)
    const feature = {
      type: 'Feature',
      id: nodeId,
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: {
        ...properties,
        id: nodeId,
        label,
        type: nodeType,
        kgCategory: category,
      },
    } satisfies FeatureCollection['features'][number]
    features.push(feature)
    featureById.set(nodeId, feature)
  }
  markSelectedGeoGraphFeatures(features, selectedNodeIds)
  for (const feature of features) {
    if (feature.geometry?.type !== 'LineString') continue
    const properties = feature.properties && typeof feature.properties === 'object'
      ? feature.properties as Record<string, unknown>
      : {}
    feature.properties = { ...properties, kgSelected: selectedEdgeIds.has(String(feature.id ?? '').trim()) }
  }
  const structureSignature = graphRevision > 0
    ? `rev:${graphRevision}`
    : `sig:${hashStringToHex(`features:${features.length}|${signatureParts.join('|')}`)}`
  return {
    featureCollection: { type: 'FeatureCollection', features },
    featureById,
    signature: `${structureSignature}|${panelNodeIdsSignature}|${selectedNodeIdsSignature}|${selectedEdgeIdsSignature}|count:${features.length}`,
  }
}

const readStyleUrl = (): string | null => {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(LS_KEYS.geospatialStyleUrl) || ''
    const s = normalizePersistedGeospatialStyleUrl(raw)
    if (s !== raw.trim()) {
      if (s) {
        window.localStorage.setItem(LS_KEYS.geospatialStyleUrl, s)
      } else {
        window.localStorage.removeItem(LS_KEYS.geospatialStyleUrl)
      }
    }
    return s || null
  } catch {
    return null
  }
}

const readPersistedViewMode = (): GeospatialViewMode => {
  if (typeof window === 'undefined') return DEFAULT_GEOSPATIAL_VIEW_MODE
  try {
    const raw = String(window.localStorage.getItem(LS_KEYS.geospatialViewMode) || '').trim()
    return normalizeGeospatialViewMode(raw || DEFAULT_GEOSPATIAL_VIEW_MODE)
  } catch {
    return DEFAULT_GEOSPATIAL_VIEW_MODE
  }
}

export function GeospatialOverlayHost(props: GeospatialOverlayHostProps): React.ReactElement | null {
  const active = props.active !== false
  const flightOverlay = React.useSyncExternalStore(
    subscribeFlightGeoOverlay,
    readFlightGeoOverlay,
    readFlightGeoOverlay,
  )
  const flightOverlayActive = flightOverlay.active
  const presentationCamera = useGeospatialPresentationCameraOwner(
    active,
    props.gameplayPresentationOwner,
  )
  const storeGeospatialViewMode = useGympgrphStore(s => s.geospatialViewMode)
  const geospatialAutoFitEnabled = useGympgrphStore(s => s.geospatialAutoFitEnabled)
  const geospatialFitRequest = useGympgrphStore(s => s.geospatialFitRequest)
  const clearGeospatialFitRequest = useGympgrphStore(s => s.clearGeospatialFitRequest)
  const setGeospatialCursorLngLat = useGympgrphStore(s => s.setGeospatialCursorLngLat)
  const rootRef = React.useRef<HTMLElement | null>(null)
  const mapContainerRef = React.useRef<HTMLElement | null>(null)
  const cityPlayerMoveHandlerRef = React.useRef<((coordinate: readonly [number, number]) => boolean) | null>(null)
  const [targetStyleUrl, setTargetStyleUrl] = React.useState<string | null>(() => readStyleUrl())
  const [pointStyleConfig, setPointStyleConfig] = React.useState(() => readGeospatialPointStyleConfig())
  const [preferredViewMode, setGeospatialViewMode] = React.useState<GeospatialViewMode>(
    () => normalizeGeospatialViewMode(storeGeospatialViewMode || readPersistedViewMode()),
  )

  React.useEffect(() => {
    const next = normalizeGeospatialViewMode(storeGeospatialViewMode || readPersistedViewMode())
    setGeospatialViewMode(prev => (prev === next ? prev : next))
  }, [storeGeospatialViewMode])

  React.useEffect(() => {
    if (typeof window === 'undefined') return
    const onChanged = () => {
      setTargetStyleUrl(readStyleUrl())
    }
    const onPointStyleChanged = () => {
      setPointStyleConfig(readGeospatialPointStyleConfig())
    }
    window.addEventListener(GEOSPATIAL_STYLE_URL_CHANGED_EVENT, onChanged)
    window.addEventListener(GEOSPATIAL_POINT_STYLE_CHANGED_EVENT, onPointStyleChanged)
    return () => {
      window.removeEventListener(GEOSPATIAL_STYLE_URL_CHANGED_EVENT, onChanged)
      window.removeEventListener(GEOSPATIAL_POINT_STYLE_CHANGED_EVENT, onPointStyleChanged)
    }
  }, [])

  React.useEffect(() => {
    return onGeospatialModeChanged(detail => {
      const next = normalizeGeospatialViewMode(detail.viewMode || readPersistedViewMode())
      setGeospatialViewMode(prev => (prev === next ? prev : next))
    })
  }, [])

  const city = props.gameplayPresentationOwner === 'city'
  const cityRequested = city || props.cityDirectoryRequested === true
  const geospatialViewMode = sceneViewMode(preferredViewMode, cityRequested)
  const showDirectory = active && geospatialViewMode === 'offline-directory'
  const show2dMapLibreClassic = active && geospatialViewMode === '2d'
  const show2dMapLibreModern = active && geospatialViewMode === '2d-modern'
  const show2dMapLibre = show2dMapLibreClassic || show2dMapLibreModern || showDirectory
  const show3dClassic = active && geospatialViewMode === '3d'
  const show3dModern = active && geospatialViewMode === '3d-modern'
  const show3d = show3dClassic || show3dModern
  const effectiveTargetStyleUrl = React.useMemo(() => {
    return resolveEffectiveGeospatialStyleUrl(geospatialViewMode, targetStyleUrl)
  }, [geospatialViewMode, targetStyleUrl])
  const fitPadding = show3d ? 0 : 24
  const providerLabel = React.useMemo(() => {
    if (isGrabMapsPresetActive(effectiveTargetStyleUrl, geospatialViewMode)) return 'grabmaps'
    if (showDirectory) return 'offline-directory'
    return 'maplibre'
  }, [effectiveTargetStyleUrl, geospatialViewMode, showDirectory])
  const snapshotGraphData = getSnapshotGraphData(props.snapshot)
  const snapshotGraphRevision = getSnapshotGraphRevision(props.snapshot)
  const selectedNodeIds = React.useMemo(() => resolveSelectedGeoGraphNodeIds(snapshotGraphData, getSnapshotSelectedNodeIds(props.snapshot)), [props.snapshot, snapshotGraphData])
  const selectedNodeIdsKey = React.useMemo(() => buildIdSetSignature('selected', selectedNodeIds), [selectedNodeIds])
  const selectedEdgeIds = React.useMemo(() => getSnapshotSelectedEdgeIds(props.snapshot), [props.snapshot])
  const selectedEdgeIdsKey = React.useMemo(() => buildIdSetSignature('selected-edges', selectedEdgeIds), [selectedEdgeIds])
  const geospatialPanelNodeIds = selectedEdgeIds.size > 0 && selectedNodeIds.size === 0
    ? new Set<string>()
    : getSnapshotGeospatialPanelNodeIds(props.snapshot)
  const geospatialPanelNodeIdsKey = React.useMemo(
    () => buildIdSetSignature('panel', geospatialPanelNodeIds),
    [geospatialPanelNodeIds],
  )
  const graphProjection = React.useMemo(() => {
    return buildFeatureCollectionFromGraphData(
      snapshotGraphData,
      geospatialPanelNodeIds,
      selectedNodeIds,
      selectedEdgeIds,
      snapshotGraphRevision,
    )
  }, [
    geospatialPanelNodeIdsKey,
    selectedNodeIdsKey,
    selectedEdgeIdsKey,
    snapshotGraphData,
    snapshotGraphRevision,
  ])
  const overlayDebugInfo = React.useMemo(() => {
    if (!isRecord(snapshotGraphData)) return null
    const meta = isRecord(snapshotGraphData.metadata) ? snapshotGraphData.metadata : null
    const raw = meta && isRecord(meta.kgGeospatialOverlayDebug) ? meta.kgGeospatialOverlayDebug : null
    return raw
  }, [snapshotGraphData])
  const graphFeatureCollection = graphProjection.featureCollection
  const graphBounds = React.useMemo(() => computeBoundsFromCollections([graphFeatureCollection]), [graphFeatureCollection])
  const selectedFeatureCollection = React.useMemo(() => {
    const selected: FeatureCollection['features'] = []
    for (const nodeId of selectedNodeIds) {
      const feature = graphProjection.featureById.get(nodeId)
      if (!feature) continue
      selected.push(feature)
    }
    for (const edgeId of selectedEdgeIds) {
      const feature = graphProjection.featureById.get(edgeId)
      if (feature?.geometry?.type !== 'LineString') continue
      selected.push(feature)
    }
    return { type: 'FeatureCollection', features: selected } as FeatureCollection
  }, [graphProjection.featureById, selectedNodeIds, selectedNodeIdsKey, selectedEdgeIds, selectedEdgeIdsKey])
  const selectedBounds = React.useMemo(() => computeBoundsFromCollections([selectedFeatureCollection]), [selectedFeatureCollection])
  const graphDataKey = React.useMemo(() => graphProjection.signature, [graphProjection.signature])
  const mapLibreRuntimeEnabled = show2dMapLibre || show3d
  const gameModeGeoOverlay = getSnapshotGameModeGeoOverlay(props.snapshot)
  const selectGameModeActorOnMap = React.useCallback((actorId: string) => {
    const overlayHandlers = getOverlayHandlers(props.snapshot, props.handlers)
    const selectActor = overlayHandlers && typeof overlayHandlers.selectGameModeGeoActor === 'function'
      ? overlayHandlers.selectGameModeGeoActor as (actorId: string) => boolean
      : null
    return selectActor?.(actorId) === true
  }, [props.handlers, props.snapshot])
  const flightBootstrapStyle = props.gameplayPresentationOwner === 'flight'
    ? FLIGHT_GEO_BOOTSTRAP_STYLE
    : null
  const cityHandlers = getOverlayHandlers(props.snapshot, props.handlers)
  cityPlayerMoveHandlerRef.current = cityHandlers
    && typeof cityHandlers.moveCityGameplayPlayerToCoordinate === 'function'
    ? cityHandlers.moveCityGameplayPlayerToCoordinate as (coordinate: readonly [number, number]) => boolean
    : null

  const notifyGrabMapsFallback = React.useCallback(() => {
    const overlayHandlers = getOverlayHandlers(props.snapshot, props.handlers)
    const upsert = overlayHandlers && typeof overlayHandlers.upsertUiToast === 'function'
      ? overlayHandlers.upsertUiToast as ((toast: { id: string; kind?: 'neutral' | 'success' | 'warning' | 'error'; message: string; ttlMs?: number | null; dismissible?: boolean; log?: boolean }) => void)
      : null
    if (!upsert) return
    upsert({
      id: 'kg:geo:grabmaps-fallback',
      kind: 'warning',
      ttlMs: 3600,
      dismissible: true,
      log: true,
      message: 'GrabMaps basemap unavailable; switched to MapLibre Modern style.',
    })
  }, [props.handlers, props.snapshot])

  const handlePoiClick = React.useCallback((detail: RichMediaPoiDetail) => {
    const overlayHandlers = getOverlayHandlers(props.snapshot, props.handlers)
    const renderPoiInRichMediaPanel = overlayHandlers && typeof overlayHandlers.renderPoiInRichMediaPanel === 'function'
      ? overlayHandlers.renderPoiInRichMediaPanel as ((detail: RichMediaPoiDetail) => boolean)
      : null
    const upsert = overlayHandlers && typeof overlayHandlers.upsertUiToast === 'function'
      ? overlayHandlers.upsertUiToast as ((toast: { id: string; kind?: 'neutral' | 'success' | 'warning' | 'error'; message: string; ttlMs?: number | null; dismissible?: boolean; log?: boolean }) => void)
      : null
    const lng = Number(detail.lng)
    const lat = Number(detail.lat)
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return
    const label = String(detail.label || '').trim() || 'POI'
    const coordText = `${lng.toFixed(6)}, ${lat.toFixed(6)}`
    if (renderPoiInRichMediaPanel?.(detail)) {
      if (upsert) {
        upsert({
          id: 'kg:geo:poi-click',
          kind: 'success',
          ttlMs: 2600,
          dismissible: true,
          log: false,
          message: `${label} • rendered in Rich Media Panel`,
        })
      }
      return
    }
    const clipboardText = `${label} (${coordText})`
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText(clipboardText)
          .then(() => {
            if (!upsert) return
            upsert({
              id: 'kg:geo:poi-click',
              kind: 'success',
              ttlMs: 2600,
              dismissible: true,
              log: false,
              message: `${label} • copied ${coordText}`,
            })
          })
          .catch(() => {
            if (!upsert) return
            upsert({
              id: 'kg:geo:poi-click',
              kind: 'neutral',
              ttlMs: 2600,
              dismissible: true,
              log: false,
              message: `${label} • ${coordText}`,
            })
          })
        return
      }
    } catch {
      void 0
    }
    if (upsert) {
      upsert({
        id: 'kg:geo:poi-click',
        kind: 'neutral',
        ttlMs: 2600,
        dismissible: true,
        log: false,
        message: `${label} • ${coordText}`,
      })
    }
  }, [props.handlers, props.snapshot])
  const handleCityParcelSelect = React.useCallback((parcelId: string) => {
    const overlayHandlers = getOverlayHandlers(props.snapshot, props.handlers)
    const selectCityParcel = overlayHandlers
      && typeof overlayHandlers.selectCityParcel === 'function'
      ? overlayHandlers.selectCityParcel as ((selectedParcelId: string) => void)
      : null
    selectCityParcel?.(parcelId)
  }, [props.handlers, props.snapshot])
  const handleCityPlayerSelect = React.useCallback((selected: boolean) => {
    const overlayHandlers = getOverlayHandlers(props.snapshot, props.handlers)
    const setPlayerSelected = overlayHandlers
      && typeof overlayHandlers.setCityGameplayPlayerSelected === 'function'
      ? overlayHandlers.setCityGameplayPlayerSelected as ((value: boolean) => void)
      : null
    setPlayerSelected?.(selected)
  }, [props.handlers, props.snapshot])
  const clickedGraphNodeCycleRef = React.useRef<{
    pointKey: string
    nodeIds: string[]
    nextIndex: number
  } | null>(null)
  const activateGraphMapFeature = useGraphFeatureActivation(props.snapshot, props.handlers, handlePoiClick)
  const mapGpuAvailable = useMapWebGLAvailable(mapLibreRuntimeEnabled, rootRef)

  const paletteRef = React.useRef<HTMLSpanElement>(null)
  const directory = useSceneDirectory(directoryRegion(graphBounds, cityRequested), active, paletteRef, props.directoryPalette)
  const basemap = useMapLibreBasemap({
    enabled: mapLibreRuntimeEnabled && mapGpuAvailable && (!showDirectory || !!directory),
    localDirectoryStyle: showDirectory ? directory?.style : null,
    rootRef,
    containerRef: mapContainerRef,
    targetStyleUrl: effectiveTargetStyleUrl,
    initialStyleOverride: flightBootstrapStyle,
    gameplayPresentationOwner:
      active ? props.gameplayPresentationOwner : undefined,
    ownerScope: NATIVE_GEOSPATIAL_MAPLIBRE_OWNER,
    canvasRenderMode: show3d ? '3d' : '2d',
    projectionMode: show3d ? 'globe' : 'mercator',
    viewportSizingMode: 'fit',
    vectorFallbackMs: 2_000,
    onGrabMapsFallback: notifyGrabMapsFallback,
    onPoiClick: handlePoiClick,
  })
  useDirectoryPalette(basemap.map, basemap.styleRevision, showDirectory ? directory : null)
  React.useEffect(() => {
    const gameModeOwnsKeyboard = gameModeOwnsKeyboardInput(gameModeGeoOverlay)
    const terminalGameModeNeedsMapNavigation = gameModeNeedsMapKeyboardFallback(gameModeGeoOverlay)
    if (
      !active
      || gameModeOwnsKeyboard
      || (
        props.keyboardNavigationEnabled !== true
        && !terminalGameModeNeedsMapNavigation
        && gameModeGeoOverlay?.active !== true
      )
    ) return
    return bindMapLibreKeyboardCameraControls(basemap.map, undefined, {
      isExternalKeyboardFallbackTarget: target => (
        terminalGameModeNeedsMapNavigation
        && typeof document !== 'undefined'
        && document.pointerLockElement === target
      ),
      readSelectedCharacterCoordinate: () => {
        if (gameModeGeoOverlay?.gameplayActive === true) return null
        const gameplay = readCityGeoOverlay().gameplay
        if (!gameplay || gameplay.playerSelected !== true) return null
        return gameplay.playerCoordinate || null
      },
      moveSelectedCharacter: coordinate => (
        cityPlayerMoveHandlerRef.current?.(coordinate) === true
      ),
    })
  }, [active, basemap.map, gameModeGeoOverlay?.active, gameModeGeoOverlay?.gameplayActive, gameModeGeoOverlay?.phase, props.keyboardNavigationEnabled])
  const enhancedLayerBounds = useEnhancedGeospatialHostLayers({
    enabled: active && mapLibreRuntimeEnabled,
    map: basemap.map,
    styleRevision: basemap.styleRevision,
    snapshot: props.snapshot,
    handlers: props.handlers,
    autoFitEnabled: geospatialAutoFitEnabled,
    hasPresentationCameraClaim: presentationCamera.hasClaim,
    show3d,
    fitPadding,
    selectedBounds,
    graphBounds,
  })

  const graphSourceIdBase = 'kg-host-graph:nodes'
  const graphSourceIdClustered = `${graphSourceIdBase}:clustered`
  const graphSourceIdUnclustered = `${graphSourceIdBase}:plain`
  const graphDataAppliedRef = React.useRef<{ map2d: string; map3d: string }>({ map2d: '', map3d: '' })
  const debugToastMessageRef = React.useRef<string>('')
  const [basemapGraphRevision, setBasemapGraphRevision] = React.useState(0)

  useCityGeoOverlayMapLibrePresentation({
    active: active && gameModeGeoOverlay?.active !== true,
    map: basemap.map,
    mapLibreRuntimeEnabled,
    onPlayerSelect: handleCityPlayerSelect,
    onParcelSelect: handleCityParcelSelect,
    viewMode: show3d ? '3d' : '2d',
  })

  useGameModeCityContextMapLibrePresentation({
    active: active && gameModeGeoOverlay?.active === true,
    map: basemap.map,
    mapLibreRuntimeEnabled,
    snapshot: gameModeGeoOverlay?.cityContext || null,
    viewMode: show3d ? '3d' : '2d',
  })

  useGameModeGeoOverlayMapLibrePresentation({
    active: active && gameModeGeoOverlay?.active === true,
    map: basemap.map,
    mapLibreRuntimeEnabled,
    viewMode: show3d ? '3d' : '2d',
    snapshot: gameModeGeoOverlay,
    onActorSelect: selectGameModeActorOnMap,
  })

  useFlightGeoOverlayMapLibrePresentation({
    active,
    enhancedLayerBounds,
    graphRevision: basemapGraphRevision,
    map: basemap.map,
    mapLibreRuntimeEnabled,
    onPresented: props.onFlightOverlayPresented,
    rootRef,
    styleRevision: basemap.styleRevision,
    sceneEnvironment: gameModeGeoOverlay?.environment || null,
    viewMode: geospatialViewMode,
  })

  const applyFeatureCollectionToBasemap = React.useCallback(
    (args: { basemapMap: any | null; styleRevision: number; viewMode: 'map2d' | 'map3d' }) => {
      const { basemapMap, styleRevision, viewMode } = args
      if (!basemapMap) return
      if (!isMapLibreStyleReady(basemapMap)) {
        graphDataAppliedRef.current[viewMode] = ''
        return
      }
      const styleRevisionKey = styleRevision > 0 ? styleRevision : 1
      const featureCount = Array.isArray(graphFeatureCollection.features) ? graphFeatureCollection.features.length : 0
      if (featureCount <= 0) {
        clearGeoJsonSourceData(basemapMap, graphSourceIdClustered)
        clearGeoJsonSourceData(basemapMap, graphSourceIdUnclustered)
        graphDataAppliedRef.current[viewMode] = ''
        setBasemapGraphRevision(prev => prev + 1)
        return
      }
      // Avoid MapLibre clustered GeoJSON buckets on globe/3D until that path is stable.
      const cluster = viewMode === 'map2d' && isPointOnlyFeatureCollection(graphFeatureCollection, 500) && featureCount >= 200
      const activeSourceId = cluster ? graphSourceIdClustered : graphSourceIdUnclustered
      const inactiveSourceId = cluster ? graphSourceIdUnclustered : graphSourceIdClustered
      const applyKey = `${styleRevisionKey}:${activeSourceId}:${graphDataKey}`
      const styleKey = pointStyleConfigSignature(pointStyleConfig || MAIN_PANEL_DEFAULT_GEOSPATIAL_POINT_STYLE_CONFIG)
      const activeSourceExists = (() => {
        try {
          return !!basemapMap.getSource?.(activeSourceId)
        } catch {
          return false
        }
      })()
      const datasetLayersPresent = (() => {
        try {
          return !!(
            basemapMap.getLayer?.(`${activeSourceId}:points`)
            || basemapMap.getLayer?.(`${activeSourceId}:routes`)
            || basemapMap.getLayer?.(`${activeSourceId}:cluster-bubbles`)
          )
        } catch {
          return false
        }
      })()
      if (graphDataAppliedRef.current[viewMode] === `${applyKey}:${styleKey}` && activeSourceExists && datasetLayersPresent) return
      clearGeoJsonSourceData(basemapMap, inactiveSourceId)
      ensureDatasetLayer(
        basemapMap,
        activeSourceId,
        colorForDataset(activeSourceId),
        cluster ? { cluster: true, pointStyleConfig } : { pointStyleConfig },
      )
      setGeoJsonSourceData(basemapMap, activeSourceId, graphFeatureCollection)
      graphDataAppliedRef.current[viewMode] = `${applyKey}:${styleKey}`
      setBasemapGraphRevision(prev => prev + 1)
    },
    [graphDataKey, graphFeatureCollection, graphSourceIdClustered, graphSourceIdUnclustered, pointStyleConfig],
  )

  React.useEffect(() => {
    if (!mapLibreRuntimeEnabled) return
    applyFeatureCollectionToBasemap({
      basemapMap: basemap.map,
      styleRevision: basemap.styleRevision,
      viewMode: show3d ? 'map3d' : 'map2d',
    })
  }, [applyFeatureCollectionToBasemap, basemap.map, basemap.styleRevision, mapLibreRuntimeEnabled, show3d])

  React.useEffect(() => {
    const map = basemap.map
    if (!map || !active) return
    if (typeof map.on !== 'function' || typeof map.off !== 'function' || typeof map.queryRenderedFeatures !== 'function') return
    const overlayHandlers = getOverlayHandlers(props.snapshot, props.handlers)
    const canRender = overlayHandlers && typeof overlayHandlers.renderPoiInRichMediaPanel === 'function'
    if (!canRender) return
    const featureCount = Array.isArray(graphFeatureCollection.features) ? graphFeatureCollection.features.length : 0
    const cluster = !show3d && isPointOnlyFeatureCollection(graphFeatureCollection, 500) && featureCount >= 200
    const sourceId = cluster ? graphSourceIdClustered : graphSourceIdUnclustered
    const pointsLayerId = `${sourceId}:points`
    const routesLayerId = `${sourceId}:routes`
    const hasLayer = (() => {
      try {
        return !!map.getLayer?.(pointsLayerId)
      } catch {
        return false
      }
    })()
    if (!hasLayer) return
    const readFeatureNodeId = (feature: unknown): string => {
      const record = isRecord(feature) ? (feature as Record<string, unknown>) : null
      if (!record) return ''
      const propsRaw = isRecord(record.properties) ? (record.properties as Record<string, unknown>) : {}
      const idRaw = record.id ?? propsRaw.id
      return String(idRaw || '').trim()
    }
    const activateMapFeature = (feature: FeatureCollection['features'][number]) => {
      if (feature.geometry?.type === 'LineString') {
        const edgeId = readFeatureNodeId(feature)
        const selectEdge = overlayHandlers.selectEdge
        if (edgeId && typeof selectEdge === 'function') {
          const dismissPoiPanel = overlayHandlers.dismissGeospatialPoiPanel
          if (typeof dismissPoiPanel === 'function') (dismissPoiPanel as () => boolean)()
          const setSource = overlayHandlers.setSelectionSource
          if (typeof setSource === 'function') (setSource as (source: 'canvas') => void)('canvas')
          ;(selectEdge as (id: string) => void)(edgeId)
          const detail = readGraphFeatureEdgeDetail(feature, snapshotGraphData)
          if (detail) handlePoiClick(detail)
          return
        }
      }
      activateGraphMapFeature(feature)
    }
    const disposeFeatureAffordances = bindGraphFeatureAffordances({
      features: graphFeatureCollection.features,
      map,
      sourceId,
      onActivate: activateMapFeature,
    })
    const getClickPointKey = (point: unknown): string => {
      const p = isRecord(point) ? (point as Record<string, unknown>) : null
      if (!p) return ''
      const x = Number(p.x)
      const y = Number(p.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return ''
      return `${Math.round(x)}:${Math.round(y)}`
    }
    const pickFeatureForClick = (features: unknown[], point: unknown): unknown | null => {
      const pointKey = getClickPointKey(point)
      const nodeFeatures = features
        .map(f => ({ feature: f, nodeId: readFeatureNodeId(f) }))
        .filter(entry => !!entry.nodeId)
      if (nodeFeatures.length < 1) {
        clickedGraphNodeCycleRef.current = null
        return null
      }
      const nodeIds = nodeFeatures.map(entry => entry.nodeId)
      const prev = clickedGraphNodeCycleRef.current
      const sameCycle = !!prev
        && prev.pointKey === pointKey
        && prev.nodeIds.length === nodeIds.length
        && prev.nodeIds.every((id, idx) => id === nodeIds[idx])
      const index = sameCycle && prev ? prev.nextIndex % nodeFeatures.length : 0
      clickedGraphNodeCycleRef.current = {
        pointKey,
        nodeIds,
        nextIndex: (index + 1) % nodeFeatures.length,
      }
      return nodeFeatures[index]?.feature ?? null
    }
    const onClick = (ev: any) => {
      try {
        const point = ev && typeof ev === 'object' ? (ev as { point?: unknown }).point : null
        const routeLayerExists = (() => {
          try { return !!map.getLayer?.(routesLayerId) } catch { return false }
        })()
        const routeFeatures = point && routeLayerExists ? map.queryRenderedFeatures(point, { layers: [routesLayerId] }) : []
        const edge = Array.isArray(routeFeatures)
          ? routeFeatures.find(feature => isRecord(feature) && isRecord(feature.geometry) && feature.geometry.type === 'LineString')
          : null
        if (edge) {
          activateMapFeature(edge as FeatureCollection['features'][number])
          return
        }
        const features = point ? map.queryRenderedFeatures(point, { layers: [pointsLayerId] }) : []
        let first = Array.isArray(features) ? pickFeatureForClick(features, point) : null
        if (!first) first = pickNearestGraphFeatureForClick(graphFeatureCollection.features, point, coordinate => map.project(coordinate), pickFeatureForClick)
        if (!first) return
        activateMapFeature(first as FeatureCollection['features'][number])
      } catch {
        void 0
      }
    }
    const onLeave = () => {
      clickedGraphNodeCycleRef.current = null
    }
    map.on('click', onClick)
    map.on('mouseout', onLeave)
    return () => {
      disposeFeatureAffordances()
      try {
        map.off('click', onClick)
        map.off('mouseout', onLeave)
      } catch {
        void 0
      }
    }
  }, [
    active,
    basemap.map,
    basemap.styleRevision,
    basemapGraphRevision,
    graphFeatureCollection,
    graphSourceIdClustered,
    graphSourceIdUnclustered,
    props.handlers,
    props.snapshot,
    activateGraphMapFeature,
    show3d,
  ])

  const basemapGraphDebug = React.useMemo(() => {
    const basemapMap = basemap.map
    if (!basemapMap) return null
    const styleReady = basemap.styleRevision > 0 || isMapLibreStyleReady(basemapMap)
    const featureCount = Array.isArray(graphFeatureCollection.features) ? graphFeatureCollection.features.length : 0
    const cluster = active && !show3d && isPointOnlyFeatureCollection(graphFeatureCollection, 500) && featureCount >= 200
    const activeSourceId = cluster ? graphSourceIdClustered : graphSourceIdUnclustered
    const inactiveSourceId = cluster ? graphSourceIdUnclustered : graphSourceIdClustered
    const readSourceFeatureCount = (sourceId: string): number | null => {
      if (!styleReady) return null
      try {
        const sourceData = readGeoJsonSourceData(
          basemapMap.getSource?.(sourceId),
        )
        return sourceData ? sourceData.features.length : null
      } catch {
        return null
      }
    }
    const hasLayer = (layerId: string): boolean => {
      if (!styleReady) return false
      try {
        return !!basemapMap.getLayer?.(layerId)
      } catch {
        return false
      }
    }
    return {
      styleReady,
      activeSourceId,
      activeSourceFeatures: readSourceFeatureCount(activeSourceId),
      inactiveSourceFeatures: readSourceFeatureCount(inactiveSourceId),
      pointsLayer: hasLayer(`${activeSourceId}:points`),
      routesLayer: hasLayer(`${activeSourceId}:routes`),
      clusterLayer: hasLayer(`${activeSourceId}:cluster-bubbles`),
    }
  }, [active, basemap.map, basemap.styleRevision, basemapGraphRevision, graphFeatureCollection, graphSourceIdClustered, graphSourceIdUnclustered, show3d])

  React.useEffect(() => {
    if (!show2dMapLibre) return
    if (!basemap.map) return
    const featureCount = Array.isArray(graphFeatureCollection.features) ? graphFeatureCollection.features.length : 0
    if (featureCount <= 0) return
    if (basemapGraphDebug?.pointsLayer || basemapGraphDebug?.routesLayer || basemapGraphDebug?.clusterLayer) return
    applyFeatureCollectionToBasemap({ basemapMap: basemap.map, styleRevision: basemap.styleRevision, viewMode: 'map2d' })
  }, [
    applyFeatureCollectionToBasemap,
    basemap.map,
    basemap.styleRevision,
    basemapGraphDebug?.clusterLayer,
    basemapGraphDebug?.pointsLayer,
    basemapGraphDebug?.routesLayer,
    graphFeatureCollection.features,
    show2dMapLibre,
  ])

  const shouldOverlaySvgFallbackBasemap = React.useMemo(() => {
    if (!active) return false
    if (!mapLibreRuntimeEnabled) return false
    // Only overlay the SVG basemap when MapLibre itself is unavailable/failed.
    // Avoid masking a healthy basemap during transient layer sync windows.
    const hasRenderableMapLibreBasemap = !!basemap.map && !basemap.basemapUnavailable && basemap.probe.tilesLoaded
    const hasHardMapUnavailable =
      !basemap.map
      || basemap.basemapUnavailable
      || (!hasRenderableMapLibreBasemap && !!String(basemap.mapError || '').trim())
    if (!hasHardMapUnavailable) return false
    if (!basemapGraphDebug?.styleReady) return true
    return !basemapGraphDebug.pointsLayer && !basemapGraphDebug.routesLayer && !basemapGraphDebug.clusterLayer
  }, [active, basemap.basemapUnavailable, basemap.map, basemap.mapError, basemap.probe.tilesLoaded, basemapGraphDebug, mapLibreRuntimeEnabled])

  const showSvgFallback = active && (!mapGpuAvailable || shouldOverlaySvgFallbackBasemap)

  React.useEffect(() => {
    if (!mapLibreRuntimeEnabled || showSvgFallback) return
    return bindMapLibreCanvasSemanticOwner(basemap.map, props.semanticMediaOwner)
  }, [basemap.map, mapLibreRuntimeEnabled, props.semanticMediaOwner, showSvgFallback])

  const shouldShowMapLibreErrorOverlay = React.useMemo(() => {
    if (!basemap.mapError) return false
    if (!show2dMapLibre && !show3d) return true
    return !basemap.map || basemap.basemapUnavailable || !basemap.probe.tilesLoaded
  }, [basemap.basemapUnavailable, basemap.map, basemap.mapError, basemap.probe.tilesLoaded, show2dMapLibre, show3d])

  const svgFallbackClassName = shouldOverlaySvgFallbackBasemap
    ? 'absolute inset-0 z-[5] h-full w-full pointer-events-auto'
    : 'absolute inset-0 h-full w-full pointer-events-auto'

  useGeospatialCameraFitRuntime({
    active,
    autoFitEnabled: geospatialAutoFitEnabled,
    clearFitRequest: clearGeospatialFitRequest,
    enhancedBounds: enhancedLayerBounds,
    fitPadding,
    graphBounds,
    graphDataKey,
    graphFeatureCount: graphFeatureCollection.features.length,
    map: basemap.map,
    presentationCamera,
    request: geospatialFitRequest,
    selectedBounds,
    show3d,
  })

  React.useEffect(() => {
    const map = basemap.map
    if (!map || !active) {
      setGeospatialCursorLngLat(null)
      return
    }
    let rafId = 0
    const publish = (lngRaw: unknown, latRaw: unknown, options?: { immediate?: boolean }) => {
      const lng = Number(lngRaw)
      const lat = Number(latRaw)
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return
      const roundedLng = Number(lng.toFixed(6))
      const roundedLat = Number(lat.toFixed(6))
      if (options?.immediate === true) {
        if (rafId) cancelAnimationFrame(rafId)
        setGeospatialCursorLngLat({ lng: roundedLng, lat: roundedLat })
        return
      }
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        setGeospatialCursorLngLat({ lng: roundedLng, lat: roundedLat })
      })
    }
    const onMove = (ev: unknown) => {
      const evt = (ev || {}) as { lngLat?: { lng?: unknown; lat?: unknown } }
      publish(evt.lngLat?.lng, evt.lngLat?.lat)
    }
    const onLeave = () => {
      if (rafId) cancelAnimationFrame(rafId)
      setGeospatialCursorLngLat(null)
    }
    const publishFromClientPoint = (clientX: unknown, clientY: unknown, options?: { immediate?: boolean }) => {
      const x = Number(clientX)
      const y = Number(clientY)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      const container = mapContainerRef.current || rootRef.current
      if (!container) return
      let rect: DOMRect | null = null
      try {
        rect = container.getBoundingClientRect()
      } catch {
        rect = null
      }
      if (!rect) return
      const localX = x - rect.left
      const localY = y - rect.top
      if (!Number.isFinite(localX) || !Number.isFinite(localY)) return
      if (localX < 0 || localY < 0 || localX > rect.width || localY > rect.height) return
      try {
        const ll = map.unproject?.([localX, localY]) as { lng?: unknown; lat?: unknown } | null
        publish(ll?.lng, ll?.lat, options)
      } catch {
        void 0
      }
    }
    try {
      map.on?.('mousemove', onMove)
      map.on?.('drag', onMove)
      map.on?.('mouseout', onLeave)
    } catch {
      void 0
    }
    const onDocumentDragOver = (ev: DragEvent) => {
      publishFromClientPoint(ev.clientX, ev.clientY)
    }
    const onDocumentDrop = (ev: DragEvent) => {
      publishFromClientPoint(ev.clientX, ev.clientY, { immediate: true })
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('dragover', onDocumentDragOver, true)
      document.addEventListener('drop', onDocumentDrop, true)
    }
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      try {
        map.off?.('mousemove', onMove)
        map.off?.('drag', onMove)
        map.off?.('mouseout', onLeave)
      } catch {
        void 0
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('dragover', onDocumentDragOver, true)
        document.removeEventListener('drop', onDocumentDrop, true)
      }
      setGeospatialCursorLngLat(null)
    }
  }, [active, basemap.map, setGeospatialCursorLngLat])

  const debug = React.useMemo(() => {
    if (typeof window === 'undefined') return false
    try {
      return new URLSearchParams(String(window.location.search || '')).get('kgGeoDebug') === '1'
    } catch {
      return false
    }
  }, [])

  React.useEffect(() => {
    if (!debug) return
    const overlayHandlers = getOverlayHandlers(props.snapshot, props.handlers)
    const upsert = overlayHandlers && typeof overlayHandlers.upsertUiToast === 'function' ? overlayHandlers.upsertUiToast as ((toast: { id: string; kind?: 'neutral' | 'success' | 'warning' | 'error'; message: string; ttlMs?: number | null; dismissible?: boolean; log?: boolean }) => void) : null
    if (!upsert) return
    const featureCount = Array.isArray(graphFeatureCollection.features) ? graphFeatureCollection.features.length : 0
    const resolvedFrom = String(overlayDebugInfo?.resolvedFrom || 'none')
    const sourcePath = String(overlayDebugInfo?.sourceDocumentPath || '')
    const embeddedBlocks = Number(overlayDebugInfo?.embeddedGeoBlockCount || 0)
    const supplementedNodes = Number(overlayDebugInfo?.supplementedNodeCount || 0)
    const sourceFilesCount = Number(overlayDebugInfo?.sourceFilesCount || 0)
    const message = `Geo overlay: features=${featureCount}, source=${resolvedFrom}, blocks=${embeddedBlocks}, added=${supplementedNodes}, files=${sourceFilesCount}${sourcePath ? `, path=${sourcePath}` : ''}`
    if (debugToastMessageRef.current === message) return
    debugToastMessageRef.current = message
    upsert({
      id: 'kg:geo:overlay-debug',
      kind: featureCount > 0 ? 'success' : 'warning',
      ttlMs: 4000,
      dismissible: true,
      log: false,
      message,
    })
  }, [debug, graphFeatureCollection.features, overlayDebugInfo, props.handlers, props.snapshot])

  return (
    <main
      ref={rootRef}
      className="relative w-full h-full"
      style={{ width: '100%', height: '100%' }}
      data-kg-geo-xr-aerial-geography-boundary={flightOverlayActive ? 'not-rendered' : undefined}
    >
      <span ref={paletteRef} className="agentic-map-panel" style={{display:'none'}} aria-hidden="true" />
      {showSvgFallback && directory ? (
        <SvgSceneMap
          featureCollection={graphFeatureCollection}
          selectedFeatureCollection={selectedFeatureCollection}
          className={svgFallbackClassName}
          semanticMediaOwner={props.semanticMediaOwner}
          onSelect={activateGraphMapFeature}
          directory={directory}
          city={city}
          onParcelSelect={handleCityParcelSelect}
        />
      ) : null}
      {mapLibreRuntimeEnabled && mapGpuAvailable ? (
        <section
          ref={mapContainerRef}
          className="absolute inset-0 pointer-events-auto opacity-100"
          style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
          aria-label={`${show3d ? '3D' : '2D'} geospatial map host`}
          data-kg-geospatial-map-host={show3d ? '3d' : '2d'}
        />
      ) : null}
      {(showDirectory || showSvgFallback) && directory ? (
        <DirectoryAttribution directory={directory} />
      ) : null}
      <GeospatialPointLegend
        visible={(show2dMapLibre || show3d) && Array.isArray(graphFeatureCollection.features) && graphFeatureCollection.features.length > 0}
        colors={{
          airport: pointStyleConfig.colors.airport,
          hotel: pointStyleConfig.colors.hotel,
          poi: pointStyleConfig.colors.poi,
          route: pointStyleConfig.colors.route,
        }}
      />
      {debug ? (
        <aside
          className={`absolute top-2 right-2 z-20 pointer-events-none rounded-md border px-2 py-1 text-xs ${UI_THEME_TOKENS.panel.border} ${UI_THEME_TOKENS.panel.overlayBg} ${UI_THEME_TOKENS.text.secondary}`}
          aria-label="Geospatial debug status"
        >
          <p>map: {basemap.map ? 'yes' : 'no'}</p>
          <p>view: {geospatialViewMode} provider: {providerLabel}</p>
          <p>
            canvas: {basemap.probe.canvasW}×{basemap.probe.canvasH} tilesLoaded: {basemap.probe.tilesLoaded ? 'yes' : 'no'}
          </p>
          <p>basemapUnavailable: {basemap.basemapUnavailable ? 'yes' : 'no'}</p>
          <p>
            zoom: {basemap.probe.zoom.toFixed(2)} center: {basemap.probe.lng.toFixed(4)},{basemap.probe.lat.toFixed(4)}
          </p>
          <p>features: {Array.isArray(graphFeatureCollection.features) ? graphFeatureCollection.features.length : 0}</p>
          <p>enhancedBounds: {enhancedLayerBounds ? enhancedLayerBounds.map(value => value.toFixed(3)).join(',') : 'none'}</p>
          {basemapGraphDebug ? (
            <>
              <p>styleReady: {basemapGraphDebug.styleReady ? 'yes' : 'no'} source: {basemapGraphDebug.activeSourceId}</p>
              <p>sourceFeatures: {String(basemapGraphDebug.activeSourceFeatures ?? 'n/a')} inactive: {String(basemapGraphDebug.inactiveSourceFeatures ?? 'n/a')}</p>
              <p>layers: points={basemapGraphDebug.pointsLayer ? 'yes' : 'no'} routes={basemapGraphDebug.routesLayer ? 'yes' : 'no'} clusters={basemapGraphDebug.clusterLayer ? 'yes' : 'no'}</p>
            </>
          ) : null}
          {basemap.mapError ? <p className="text-red-700 dark:text-red-300">err: {basemap.mapError}</p> : null}
        </aside>
      ) : null}
      {!debug && !showSvgFallback && shouldShowMapLibreErrorOverlay ? (
        <output className={`absolute inset-0 flex items-center justify-center text-xs ${UI_THEME_TOKENS.panel.overlayBg} ${UI_THEME_TOKENS.text.secondary}`} aria-label="Geospatial map error">
          {basemap.mapError}
        </output>
      ) : null}
    </main>
  )
}
