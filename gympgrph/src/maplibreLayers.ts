import type { Feature, FeatureCollection } from 'geojson'
import { hashStringToHex } from 'grph-shared/hash/stringHash'
import type { ExtrusionLayerConfig } from 'grph-shared/geospatial/enhancedLayerContract'
import type { GeospatialPointStyleConfig } from './features/geospatial/pointStyleConfig.js'

const EMPTY_FEATURE_COLLECTION: FeatureCollection = { type: 'FeatureCollection', features: [] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function projectGeospatialAreaFeatures(value: unknown): Array<{ feature: Feature; signature: string }> {
  if (!isRecord(value) || value.type !== 'FeatureCollection' || !Array.isArray(value.features)) return []
  return value.features.flatMap((source, index) => {
    if (!isRecord(source) || !isRecord(source.geometry)) return []
    const geometryType = source.geometry.type
    const coordinates = source.geometry.coordinates
    if ((geometryType !== 'Polygon' && geometryType !== 'MultiPolygon') || !Array.isArray(coordinates) || !coordinates.length) return []
    const properties = isRecord(source.properties) ? source.properties : {}
    const rawId = source.id
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : `kg-area:${index + 1}`
    return [{
      feature: {
        type: 'Feature', id, geometry: { type: geometryType, coordinates } as Feature['geometry'],
        properties: { ...properties, id },
      },
      signature: hashStringToHex(JSON.stringify(source)),
    }]
  })
}

const pointColorExpression = (fallbackColor: string, pointStyleConfig?: GeospatialPointStyleConfig) => [
  'coalesce',
  ['get', 'kgColor'],
  [
  'match',
  ['get', 'kgCategory'],
  'airport',
  pointStyleConfig?.colors.airport || '#2563eb',
  'hotel',
  pointStyleConfig?.colors.hotel || '#7c3aed',
  'poi',
  pointStyleConfig?.colors.poi || '#ea580c',
  'route',
  pointStyleConfig?.colors.route || '#0f766e',
  pointStyleConfig?.colors.other || fallbackColor,
  ],
]
const pointRadiusByZoomExpression = (radiusMultiplier: number) => [
  'match',
  ['get', 'kgCategory'],
  'airport',
  8 * radiusMultiplier,
  'hotel',
  6.5 * radiusMultiplier,
  'poi',
  7.5 * radiusMultiplier,
  'route',
  5 * radiusMultiplier,
  6.5 * radiusMultiplier,
]

const hasStyleAttached = (map: any): boolean => {
  if (!map) return false
  try {
    if (map.style) return true
  } catch {
    void 0
  }
  try {
    if (typeof map.getStyle === 'function' && !!map.getStyle?.()) return true
  } catch {
    void 0
  }
  try {
    const hasLayerApi = typeof map.getLayer === 'function' && typeof map.addLayer === 'function'
    const hasSourceApi = typeof map.getSource === 'function' && typeof map.addSource === 'function'
    if (hasLayerApi && hasSourceApi && typeof map.isStyleLoaded === 'function' && map.isStyleLoaded() === true) return true
    if (hasLayerApi && hasSourceApi && typeof map.loaded === 'function' && map.loaded() === true) return true
  } catch {
    void 0
  }
  return false
}

const isStyleReady = (map: any): boolean => {
  if (!map) return false
  if (!hasStyleAttached(map)) return false
  try {
    if (map.style && typeof map.style._loaded === 'boolean') return map.style._loaded === true
  } catch {
    return false
  }
  try {
    if (typeof map.isStyleLoaded === 'function') return map.isStyleLoaded() === true
  } catch {
    return false
  }
  try {
    if (typeof map.loaded === 'function' && map.loaded() === true) return true
  } catch {
    void 0
  }
  try {
    const hasStyleObject = hasStyleAttached(map)
    const tilesLoaded = typeof map.areTilesLoaded === 'function' && map.areTilesLoaded() === true
    if (hasStyleObject && tilesLoaded) return true
  } catch {
    void 0
  }
  return false
}

export function isMapLibreStyleReady(map: any): boolean {
  return isStyleReady(map)
}

export function readGeoJsonSourceData(source: unknown): FeatureCollection | null {
  if (!source || typeof source !== 'object') return null
  try {
    const serialize = (source as {
      serialize?: () => { data?: unknown }
    }).serialize
    const data = typeof serialize === 'function'
      ? serialize.call(source)?.data
      : null
    if (
      data
      && typeof data === 'object'
      && (data as { type?: unknown }).type === 'FeatureCollection'
      && Array.isArray((data as { features?: unknown }).features)
    ) {
      return data as FeatureCollection
    }
  } catch {
    return null
  }
  return null
}

export function readMapLibreStyleSource(
  map: any,
  sourceId: string,
): unknown {
  try {
    const sources = map?.getStyle?.()?.sources
    return sources && typeof sources === 'object'
      ? sources[sourceId]
      : undefined
  } catch {
    return undefined
  }
}

export function hasExactGeoJsonStyleSource<
  Collection extends FeatureCollection,
>(
  source: unknown,
  expectedData: Collection,
  hasExactData: (
    expected: Collection,
    actual: unknown,
  ) => boolean,
): boolean {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return false
  }
  const record = source as Record<string, unknown>
  const keys = Object.keys(record)
  return keys.length === 2
    && keys.includes('type')
    && keys.includes('data')
    && record.type === 'geojson'
    && hasExactData(expectedData, record.data)
}

export function setGeoJsonSourceData(map: any, sourceId: string, fc: FeatureCollection): void {
  if (!map || !sourceId) return
  if (!isStyleReady(map)) return
  const src = map.getSource?.(sourceId)
  if (src && typeof src.setData === 'function') {
    src.setData(fc)
    return
  }
  if (!src && typeof map.addSource === 'function') {
    try {
      map.addSource(sourceId, { type: 'geojson', data: fc })
    } catch {
      void 0
    }
    return
  }
}

export function clearGeoJsonSourceData(map: any, sourceId: string): void {
  if (!map || !sourceId) return
  setGeoJsonSourceData(map, sourceId, EMPTY_FEATURE_COLLECTION)
}

export function ensureDatasetLayer(
  map: any,
  sourceId: string,
  color: string,
  options?: {
    cluster?: boolean
    pointStyleConfig?: GeospatialPointStyleConfig
  },
): void {
  if (!map || !sourceId) return
  if (!isStyleReady(map)) return
  const cluster = options?.cluster === true
  const radiusMultiplier = (() => {
    const n = Number(options?.pointStyleConfig?.radiusMultiplier)
    return Number.isFinite(n) ? Math.max(0.6, Math.min(2.4, n)) : 1
  })()
  const selectedFeature = () => ['any',
    ['==', ['get', 'kgSelected'], true],
    ['boolean', ['feature-state', 'selected'], false],
  ]
  const emphasizedFeature = () => ['any',
    selectedFeature(),
    ['boolean', ['feature-state', 'hovered'], false],
  ]

  if (!map.getSource?.(sourceId)) {
    try {
      map.addSource?.(sourceId, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster })
    } catch {
      void 0
    }
  }

  const addLayerOnce = (layer: any) => {
    if (map.getLayer?.(layer.id)) return
    try {
      map.addLayer?.(layer)
    } catch {
      void 0
    }
  }

  addLayerOnce({
    id: `${sourceId}:areas`,
    type: 'fill',
    source: sourceId,
    filter: ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']],
    paint: {
      'fill-color': ['coalesce', ['get', 'kgFillColor'], '#94a3b8'],
      'fill-opacity': ['coalesce', ['get', 'kgFillOpacity'], 0.55],
    },
  })

  addLayerOnce({
    id: `${sourceId}:area-outlines`,
    type: 'line',
    source: sourceId,
    filter: ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']],
    paint: {
      'line-color': ['coalesce', ['get', 'kgStrokeColor'], '#475569'],
      'line-width': ['coalesce', ['get', 'kgStrokeWidth'], 1],
      'line-opacity': ['coalesce', ['get', 'kgStrokeOpacity'], 0.8],
    },
  })

  if (cluster) {
    addLayerOnce({
      id: `${sourceId}:cluster-bubbles`,
      type: 'circle',
      source: sourceId,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': pointColorExpression(color, options?.pointStyleConfig),
        'circle-radius': ['step', ['get', 'point_count'], 14, 10, 18, 50, 24, 200, 30],
        'circle-opacity': 0.92,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    })
    addLayerOnce({
      id: `${sourceId}:cluster-count`,
      type: 'symbol',
      source: sourceId,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': '{point_count_abbreviated}',
        'text-font': ['Noto Sans Regular', 'Arial Unicode MS Regular'],
        'text-size': 12,
      },
      paint: { 'text-color': '#FFFFFF' },
    })
  }

  addLayerOnce({
    id: `${sourceId}:routes`,
    type: 'line',
    source: sourceId,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kgCategory'], 'route']],
    paint: {
      'line-color': ['coalesce', ['get', 'kgColor'], options?.pointStyleConfig?.colors.route || color],
      'line-width': ['case', emphasizedFeature(), ['+', ['coalesce', ['get', 'kgWidth'], 2.5], 1], ['coalesce', ['get', 'kgWidth'], 2.5]],
      'line-opacity': ['case', emphasizedFeature(), 1, ['*', ['coalesce', ['get', 'kgOpacity'], 0.62], 0.55]],
    },
  })

  addLayerOnce({
    id: `${sourceId}:infrastructure-lines`,
    type: 'line',
    source: sourceId,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kgCategory'], 'infrastructure']],
    paint: {
      'line-color': ['coalesce', ['get', 'kgColor'], '#64748b'],
      'line-width': ['case', emphasizedFeature(), ['+', ['coalesce', ['get', 'kgWidth'], 1.5], 1], ['coalesce', ['get', 'kgWidth'], 1.5]],
      'line-opacity': ['case', emphasizedFeature(), 1, ['*', ['coalesce', ['get', 'kgOpacity'], 0.62], 0.55]],
    },
  })

  addLayerOnce({
    id: `${sourceId}:points`,
    type: 'circle',
    source: sourceId,
    filter: cluster
      ? ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'point_count']]]
      : ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-color': [
        'case',
        selectedFeature(),
        '#2563eb',
        pointColorExpression(color, options?.pointStyleConfig),
      ],
      'circle-radius': [
        'case', selectedFeature(),
        ['*', pointRadiusByZoomExpression(radiusMultiplier), 0.82],
        pointRadiusByZoomExpression(radiusMultiplier),
      ],
      'circle-opacity': ['case', emphasizedFeature(), 1, 0.68],
      'circle-stroke-color': ['case', emphasizedFeature(), '#1d4ed8', '#ffffff'],
      'circle-stroke-width': ['case', selectedFeature(), 1.5, ['boolean', ['feature-state', 'hovered'], false], 2, 1.5],
      'circle-stroke-opacity': 0.95,
      'circle-blur': 0.05,
    },
  })

  addLayerOnce({
    id: `${sourceId}:labels`,
    type: 'symbol',
    source: sourceId,
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'kgLabelVisible'], true]],
    layout: {
      'text-field': ['coalesce', ['get', 'label'], ['get', 'id']],
      'text-font': ['Noto Sans Regular', 'Arial Unicode MS Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 4, 9, 10, 11, 16, 13],
      'text-offset': [0, 1.15],
      'text-anchor': 'top',
      'text-allow-overlap': false,
      'text-optional': true,
    },
    paint: {
      'text-color': '#172554',
      'text-halo-color': '#ffffff',
      'text-halo-width': 1.5,
      'text-halo-blur': 0.3,
    },
  })
}

export function buildExtrusionPaint(config: ExtrusionLayerConfig): Record<string, unknown> {
  return {
    'fill-extrusion-height': ['get', 'kgExtrusionHeightM'],
    'fill-extrusion-base': ['min', config.baseHeightMeters, ['get', 'kgExtrusionHeightM']],
    'fill-extrusion-color': config.fillColor,
    'fill-extrusion-opacity': config.fillOpacity,
  }
}

export function applyExtrusionLayerPaint(
  map: any,
  layerId: string,
  config: ExtrusionLayerConfig,
): void {
  if (!map || !layerId || !map.getLayer?.(layerId)) return
  for (const [property, value] of Object.entries(buildExtrusionPaint(config))) {
    try {
      map.setPaintProperty?.(layerId, property, value)
    } catch {
      void 0
    }
  }
}

export function ensureExtrusionLayer(
  map: any,
  sourceId: string,
  config: ExtrusionLayerConfig,
): boolean {
  if (!map || !sourceId || !isStyleReady(map)) return false
  if (!map.getSource?.(sourceId)) {
    try {
      map.addSource?.(sourceId, { type: 'geojson', data: EMPTY_FEATURE_COLLECTION })
    } catch (error) {
      console.error(`[kg-geo] Could not create extrusion source ${sourceId}.`, error)
      return false
    }
  }
  if (!map.getLayer?.(config.id)) {
    try {
      map.addLayer?.({
        id: config.id,
        type: 'fill-extrusion',
        source: sourceId,
        filter: [
          'any',
          ['==', ['geometry-type'], 'Polygon'],
          ['==', ['geometry-type'], 'MultiPolygon'],
        ],
        layout: { visibility: config.visible ? 'visible' : 'none' },
        paint: buildExtrusionPaint(config),
      })
    } catch (error) {
      console.error(`[kg-geo] Could not create extrusion layer ${config.id}.`, error)
      return false
    }
  }
  applyExtrusionLayerPaint(map, config.id, config)
  setExtrusionLayerVisibility(map, config.id, config.visible)
  return !!map.getLayer?.(config.id)
}

export function setExtrusionLayerVisibility(map: any, layerId: string, visible: boolean): void {
  if (!map || !layerId || !map.getLayer?.(layerId)) return
  try {
    map.setLayoutProperty?.(layerId, 'visibility', visible ? 'visible' : 'none')
  } catch {
    void 0
  }
}

export function removeExtrusionLayer(map: any, layerId: string, sourceId: string): void {
  if (!map) return
  try {
    if (map.getLayer?.(layerId)) map.removeLayer?.(layerId)
  } catch {
    void 0
  }
  try {
    if (map.getSource?.(sourceId)) map.removeSource?.(sourceId)
  } catch {
    void 0
  }
}
