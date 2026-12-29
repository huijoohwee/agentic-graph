import type { GrabMapsPoiRichMediaDetail } from './grabMapsPoiRichMedia'

type PlanningAreas = { lookupPoint(point: readonly [longitude: number, latitude: number]): { name: string } | null }

let loaded: PlanningAreas | null = null
let loading: Promise<PlanningAreas> | null = null

/** Loads Geo's planning-area boundaries once, and only when a Singapore address needs them. */
export function loadSgPlanningAreas(): Promise<PlanningAreas> {
  loading ??= Promise.all([
    import('agentic-geo/boundaries'),
    import('agentic-geo/data/sg/planning-areas.geojson?raw'),
  ]).then(([{ createSgPlanningAreaIndex }, { default: json }]) => (loaded = createSgPlanningAreaIndex(json)))
    .catch(error => { loading = null; throw error })
  return loading
}

const readSgAdmin = (properties: unknown): Record<string, unknown> | null => {
  const admin = (properties as { admin?: unknown } | null | undefined)?.admin as Record<string, unknown> | null | undefined
  return admin && typeof admin === 'object' && admin.countryCode === 'SGP' ? admin : null
}

export const hasSgAdministrativeNodes = (graphData: { nodes?: readonly { properties?: unknown }[] } | null | undefined): boolean =>
  graphData?.nodes?.some(node => readSgAdmin(node?.properties) !== null) ?? false

/** Readies the boundaries for one place. If they cannot load, its card leaves the planning area out. */
export async function prepareSgPlanningArea(detail: GrabMapsPoiRichMediaDetail): Promise<void> {
  if (readSgAdmin(detail.properties)) await loadSgPlanningAreas().catch(() => undefined)
}

/** Adds the official planning area at the place's coordinates. Without boundaries, or outside them, the detail is unchanged. */
export function withSgPlanningArea(
  detail: GrabMapsPoiRichMediaDetail,
  areas: PlanningAreas | null = loaded,
): GrabMapsPoiRichMediaDetail {
  const admin = readSgAdmin(detail.properties)
  if (!admin || !areas || !(Math.abs(detail.lng) <= 180) || !(Math.abs(detail.lat) <= 90)) return detail
  const area = areas.lookupPoint([detail.lng, detail.lat])
  return area ? { ...detail, properties: { ...detail.properties, admin: { ...admin, planningArea: area.name } } } : detail
}
