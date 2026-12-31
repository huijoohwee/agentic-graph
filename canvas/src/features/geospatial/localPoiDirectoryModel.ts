import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { importLocalPoiGeoJson, LOCAL_POI_MAX_BYTES, normalizePoiGeometry } from 'agentic-geo/local-poi'
import type { LocalPoiImportPolicy } from 'agentic-geo/local-poi'
import { readPlaceRecords, type PlaceRecords } from 'agentic-geo/place-records'
import { extractEmbeddedGeoJsonFeatureCollections } from '@/lib/markdown/embeddedGeoJson'

export { LOCAL_POI_MAX_BYTES } from 'agentic-geo/local-poi'
export const LOCAL_POI_VISIBLE_LIMIT = 50

export type LocalPoiPrecision = 'exact' | 'coarse'
export type LocalPoiCategory = 'shop' | 'store' | 'f&b' | 'plantation' | 'property'
export type LocalPoiProperties = {
  id: string
  name: string
  name_ms?: string
  name_zh?: string
  /** One of this directory's categories, the label a shared place file uses, or Region. */
  category: string
  region: string
  source: string
  source_ref: string
  updated: string
  license_ref: string
  precision: LocalPoiPrecision
  localPoiRole: 'place' | 'region'
  label: string
  kgCategory: string
  kgLabelVisible: boolean
  kgFillColor?: string
  kgFillOpacity?: number
}
export type LocalPoiFeature = Feature<Geometry, LocalPoiProperties>
export type LocalPoiFeatureCollection = FeatureCollection<Geometry, LocalPoiProperties> & { attribution: string }

export type LocalPoiManifest = {
  schema: 'agentic-graph/local-poi-manifest/v1'
  source: string
  license: string
  attribution: string
  inputBytes: number
  outputBytes: number
  inputSha256: string
  outputSha256: string
  sourceAsOf: string
  operatorAttestations: {
    rights: true
    publicFields: true
    exactPoints: boolean
    coarseRegionPolygons: boolean
  }
  pointCount: number
  regionCount: number
  withheldCount: number
  categories: string[]
  categoryCounts: Record<string, number>
}

export type LocalPoiApproval = {
  source: string
  license: string
  attribution: string
  rightsAttested: boolean
  publicFieldsReviewed: boolean
  approvedExactPoints: boolean
  approvedRegionPolygons: boolean
}

export type LocalPoiValidationResult =
  | { ok: true; featureCollection: LocalPoiFeatureCollection; manifest: LocalPoiManifest }
  | { ok: false; error: string }

const GEOSTACK_PLACES_SOURCE_PATH = 'docs/workspace-seeds/agentic-graph-maps-places.md'
const GEOSTACK_DEMO_SOURCE = 'geostack-synthetic-demo'
const GEOSTACK_DEMO_LICENSE = 'generated-demo-data'
const GEOSTACK_DEMO_ATTRIBUTION = 'Synthetic demonstration data; no real businesses or site recommendation.'
const LOCAL_POI_CATEGORIES = new Set<LocalPoiCategory>(['shop', 'store', 'f&b', 'plantation', 'property'])

type RecordValue = Record<string, unknown>

const isRecord = (value: unknown): value is RecordValue =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** Read only the canonical synthetic places fixture already used by the active map. */
export function buildActiveGeoStackPlacesPreview(sourcePath: string, markdownText: string): LocalPoiFeatureCollection | null {
  const normalizedPath = String(sourcePath || '').replace(/\\/gu, '/').replace(/^\/+|\/+$/gu, '')
  if (normalizedPath !== GEOSTACK_PLACES_SOURCE_PATH) return null
  const block = extractEmbeddedGeoJsonFeatureCollections(markdownText).find(candidate =>
    (candidate.featureCollection as unknown as RecordValue).attribution === GEOSTACK_DEMO_ATTRIBUTION,
  )
  if (!block) return null

  const features: LocalPoiFeature[] = []
  let pointCount = 0
  let regionCount = 0
  for (const raw of block.featureCollection.features) {
    if (!isRecord(raw) || !isRecord(raw.properties) || !isRecord(raw.geometry)) return null
    const props = raw.properties
    const id = boundedText(raw.id, 120)
    const name = boundedText(props.name, 120)
    const region = boundedText(props.region, 80)
    const sourceRef = boundedText(props.source_ref, 120)
    const updated = typeof props.updated === 'string' ? props.updated.trim() : ''
    if (!id?.startsWith('synthetic:demo-') || !name?.startsWith('Synthetic Demo') || !region || !sourceRef
      || props.source !== GEOSTACK_DEMO_SOURCE || props.license_ref !== GEOSTACK_DEMO_LICENSE || !isIsoDate(updated)) return null

    let role: 'place' | 'region'
    let category: LocalPoiProperties['category']
    let geometry: Geometry
    if (raw.geometry.type === 'Point' && props.precision === 'exact') {
      const point = normalizePoiGeometry(raw.geometry)
      const rawCategory = boundedText(props.category, 60)?.toLowerCase() ?? ''
      if (point?.type !== 'Point' || !LOCAL_POI_CATEGORIES.has(rawCategory as LocalPoiCategory)) return null
      role = 'place'
      category = rawCategory as LocalPoiCategory
      geometry = point
      pointCount += 1
    } else if (raw.geometry.type === 'Polygon' && props.role === 'region' && props.precision === 'coarse') {
      const polygon = normalizePoiGeometry(raw.geometry)
      if (polygon?.type !== 'Polygon' || id !== 'synthetic:demo-region') return null
      role = 'region'
      category = 'Region'
      geometry = polygon
      regionCount += 1
    } else return null

    features.push({
      type: 'Feature', id, geometry,
      properties: {
        id, name, category,
        region,
        source: GEOSTACK_DEMO_SOURCE,
        source_ref: sourceRef,
        updated,
        license_ref: GEOSTACK_DEMO_LICENSE,
        precision: props.precision as LocalPoiPrecision,
        localPoiRole: role,
        label: name,
        kgCategory: category,
        kgLabelVisible: role === 'place',
        ...(role === 'region' ? { kgFillColor: '#2563eb', kgFillOpacity: 0.2 } : {}),
      },
    })
  }
  if (pointCount !== 6 || regionCount !== 1) return null
  return {
    type: 'FeatureCollection',
    attribution: GEOSTACK_DEMO_ATTRIBUTION,
    features,
  }
}

const boundedText = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > maxLength || /[\u0000-\u001f\u007f]/u.test(text)) return null
  return text
}

const hasEmailAddress = (value: string): boolean =>
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu.test(value)

const hasPhoneNumber = (value: string): boolean => {
  const candidates: string[] = value.match(/(?:\+\d[\d().\s-]{5,}\d|\(\d{2,}\)[\d\s.-]{4,}\d|\d{2,}[-\s]\d{2,}[-\s]\d{2,})/gu) || []
  return candidates.some(candidate => {
    const digits = candidate.replace(/\D/gu, '').length
    return digits >= 7 && digits <= 15
  })
}

const hasContactDetails = (value: string): boolean => hasEmailAddress(value) || hasPhoneNumber(value)

const normalizeMetadata = (value: unknown): string | null => boundedText(value, 240)

const isIsoDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/**
 * Agentic Geo owns the place format that products share. Such a file carries its source credit as an object, which this
 * directory's own format never does. Returns null for any other file, including one that is too large or not JSON, and
 * throws when a shared file is malformed.
 */
function readSharedPlaces(text: string, byteLength: number): PlaceRecords | null {
  if (byteLength > LOCAL_POI_MAX_BYTES) return null
  let collection: unknown
  try { collection = JSON.parse(text.replace(/^\uFEFF/u, '')) } catch { return null }
  return isRecord(collection) && isRecord(collection.attribution) ? readPlaceRecords(collection) : null
}

export async function validateLocalPoiGeoJson(
  text: string,
  sourceBytes: Uint8Array,
  approval: LocalPoiApproval,
): Promise<LocalPoiValidationResult> {
  let shared: PlaceRecords | null
  try {
    shared = readSharedPlaces(String(text || ''), sourceBytes.byteLength)
  } catch (error) {
    return { ok: false, error: `${error instanceof Error ? error.message : 'Invalid place records'}.` }
  }
  // A shared file's own credit wins, so text left in the form from another file is never shown for it.
  const source = normalizeMetadata(shared?.credit.source ?? approval.source) ?? ''
  const license = normalizeMetadata(shared?.credit.licence ?? approval.license) ?? ''
  const attribution = normalizeMetadata(shared ? shared.credit.credit ?? shared.credit.source : approval.attribution) ?? ''
  const { rightsAttested, publicFieldsReviewed, approvedExactPoints, approvedRegionPolygons } = approval
  function reviewError(): string | null {
    if (!source || !license || !attribution) return 'Enter the source, license, and required attribution before loading the file.'
    if ([source, license, attribution].some(hasContactDetails)) return 'Use public source, license, and attribution text without personal contact details.'
    if (!rightsAttested) return 'Confirm that you have rights to use this dataset and provide its attribution.'
    if (!publicFieldsReviewed) return 'Confirm that public fields contain no personal names or contact details.'
    return null
  }
  const usedIds = new Set<string>()
  const project: LocalPoiImportPolicy<LocalPoiProperties>['project'] = (raw, given, role, featureNumber) => {
    const place = shared?.places[featureNumber - 1]
    const properties: RecordValue = place
      ? { name: place.name, category: place.category, region: place.area, source_ref: place.id, updated: shared.credit.asOf, precision: 'exact' }
      : given
    const precision = properties.precision
    const label = boundedText(properties.category, 60) ?? ''
    const categoryValue = place ? label : label.toLowerCase()
    if (role === 'place' && !(place ? label : LOCAL_POI_CATEGORIES.has(categoryValue as LocalPoiCategory))) {
      return { error: `Feature ${featureNumber} has an unsupported category.` }
    }
    const rawId = boundedText(raw.id ?? properties.id, 120)
    if (!rawId || !place && !/^[^:\s]+:[^:\s]+$/u.test(rawId)) {
      return { error: `Feature ${featureNumber} needs a stable source:id value.` }
    }
    if (usedIds.has(rawId)) return { error: `Feature ${featureNumber} repeats a stable ID.` }
    usedIds.add(rawId)
    const id = rawId
    const name = boundedText(properties.name, 120)
    const region = boundedText(properties.region, 80)
    const sourceRef = boundedText(properties.source_ref ?? rawId.split(':').slice(1).join(':'), 120)
    const updated = typeof properties.updated === 'string' ? properties.updated.trim() : ''
    if (!name || !region || !sourceRef || !isIsoDate(updated)) {
      return { error: `Feature ${featureNumber} is missing name, region, source reference, or ISO update date.` }
    }
    const rawSourceName = properties.source
    const rawLicenseRef = properties.license_ref
    const sourceName = rawSourceName == null || rawSourceName === '' ? source : boundedText(rawSourceName, 120)
    const licenseRef = rawLicenseRef == null || rawLicenseRef === '' ? license : boundedText(rawLicenseRef, 120)
    if (!sourceName || !licenseRef || /[\u0000-\u001f\u007f]/u.test(updated) || updated.length > 10) {
      return { error: `Feature ${featureNumber} has invalid provenance fields.` }
    }
    if ([rawId, sourceName, licenseRef].some(hasContactDetails)) {
      return { error: `Feature ${featureNumber} includes personal contact details in its provenance fields.` }
    }
    const category = role === 'place' ? categoryValue : 'Region'
    const rawNameMs = properties.name_ms == null ? '' : properties.name_ms
    const rawNameZh = properties.name_zh == null ? '' : properties.name_zh
    const nameMs = rawNameMs ? boundedText(rawNameMs, 120) : null
    const nameZh = rawNameZh ? boundedText(rawNameZh, 120) : null
    if ((rawNameMs && !nameMs) || (rawNameZh && !nameZh)) {
      return { error: `Feature ${featureNumber} has an invalid search alias.` }
    }
    if ([name, region, sourceRef, nameMs, nameZh].some(value => value !== null && hasContactDetails(value))) {
      return { error: `Feature ${featureNumber} includes an email address or phone number in a public directory field.` }
    }
    const outputProperties: LocalPoiProperties = {
      id,
      name,
      category,
      ...(nameMs ? { name_ms: nameMs } : {}),
      ...(nameZh ? { name_zh: nameZh } : {}),
      region,
      source: sourceName,
      source_ref: sourceRef,
      updated,
      license_ref: licenseRef,
      precision: precision as LocalPoiPrecision,
      localPoiRole: role,
      label: name,
      kgCategory: category,
      kgLabelVisible: role === 'place',
      ...(role === 'region' ? { kgFillColor: '#2563eb', kgFillOpacity: 0.2 } : {}),
    }
    return { id, properties: outputProperties }
  }
  const error = reviewError()
  const imported = await importLocalPoiGeoJson<LocalPoiProperties>(sourceBytes, error ? { error } : {
    attribution,
    accepts(type, properties) {
      // A shared place is an exact point. Its outlines are withheld, because this directory's polygons are coarse areas.
      if (shared) return type === 'Point' && approvedExactPoints
      return type === 'Point'
        ? properties.precision === 'exact' && approvedExactPoints
        : properties.role === 'region' && properties.precision === 'coarse' && approvedRegionPolygons
    },
    project,
  }, String(text || ''))
  if ('error' in imported) return imported
  const { featureCollection, provenance } = imported
  const { inputBytes, outputBytes, inputSha256, outputSha256, pointCount, regionCount, withheldCount } = provenance
  const categoryCounts = new Map<string, number>()
  let sourceAsOf = ''
  for (const { properties } of featureCollection.features) {
    if (properties.updated > sourceAsOf) sourceAsOf = properties.updated
    if (properties.localPoiRole === 'place') {
      categoryCounts.set(properties.category, (categoryCounts.get(properties.category) ?? 0) + 1)
    }
  }
  return {
    ok: true,
    featureCollection,
    manifest: {
      schema: 'agentic-graph/local-poi-manifest/v1',
      source,
      license,
      attribution,
      inputBytes,
      outputBytes,
      inputSha256,
      outputSha256,
      sourceAsOf,
      operatorAttestations: {
        rights: true,
        publicFields: true,
        exactPoints: approvedExactPoints,
        coarseRegionPolygons: approvedRegionPolygons,
      },
      pointCount,
      regionCount,
      withheldCount,
      categories: [...categoryCounts.keys()].sort(),
      categoryCounts: Object.fromEntries([...categoryCounts].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)),
    },
  }
}

export function searchLocalPoiFeatures(
  featureCollection: LocalPoiFeatureCollection,
  query: string,
  category: string,
): LocalPoiFeature[] {
  const normalizedQuery = String(query || '').trim().toLowerCase()
  return featureCollection.features.filter(feature => {
    const properties = feature.properties
    if (properties.localPoiRole === 'region' && (!normalizedQuery || category !== 'all')) return false
    if (category !== 'all' && properties.category !== category) return false
    if (!normalizedQuery) return true
    return `${properties.name}\n${properties.name_ms ?? ''}\n${properties.name_zh ?? ''}\n${properties.category}\n${properties.region}`
      .toLowerCase().includes(normalizedQuery)
  })
}

export function limitLocalPoiVisibleFeatures(features: LocalPoiFeature[]): LocalPoiFeature[] {
  return features.slice(0, LOCAL_POI_VISIBLE_LIMIT)
}
