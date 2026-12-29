import assert from 'node:assert/strict'
import { createSgPlanningAreaIndex } from 'agentic-geo/boundaries'
import { buildGeospatialOverlayGraphData } from '@/features/geospatial/geospatialOverlayGraphData'
import { buildGrabMapsPoiRichMediaPreviewPayload, readGraphNodePoiDetail } from '@/features/geospatial/grabMapsPoiRichMedia'
import { hasSgAdministrativeNodes, withSgPlanningArea } from '@/features/geospatial/sgPlanningAreas'

export const testGrabMapsMarkdownPoiTablesProduceGeospatialOverlayNodes = () => {
  const markdownText = [
    '# GrabMaps Nearby Example',
    '',
    '| # | name | poi_id | street | postcode | location (lat,lng) | business_type |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | Lau Pa Sat | poi-1 | Raffles Quay | 048582 | 1.2801, 103.8502 | hawker |',
    '| 2 | Maxwell Food Centre | poi-2 | Kadayanallur St | 069184 | 1.2803, 103.8445 | hawker |',
    '',
  ].join('\n')

  const baseGraph = {
    type: 'Graph',
    context: 'workspace',
    metadata: { kind: 'workspace', source: 'workspace:test', graphId: 'workspace:workspace:test' },
    nodes: [],
    edges: [],
  }

  const overlay = buildGeospatialOverlayGraphData({
    graphData: baseGraph as any,
    markdownText,
    sourceDocumentPath: 'workspace:grabmaps-poi-geodata-table.md',
    sourceFiles: [],
  })

  const nodes = Array.isArray((overlay as any).nodes) ? ((overlay as any).nodes as any[]) : []
  if (nodes.length === 0) {
    const meta = ((overlay as any).metadata || {}) as any
    const debug = meta.kgGeospatialOverlayDebug
    throw new Error(`Expected GrabMaps markdown POI tables to produce overlay nodes, got 0 (debug=${JSON.stringify(debug)})`)
  }
  const nodesWithGeo = nodes.filter(n => {
    const props = (n?.properties || {}) as any
    const geo = props.geo as any
    const lat = Number(geo?.lat)
    const lng = Number(geo?.lng)
    return Number.isFinite(lat) && Number.isFinite(lng)
  })
  if (nodesWithGeo.length === 0) {
    throw new Error('Expected GrabMaps overlay nodes to carry properties.geo.{lat,lng}')
  }
  const nodesWithAdmin = nodesWithGeo.filter(n => {
    const props = (n?.properties || {}) as any
    const admin = props.admin as any
    return admin && admin.countryCode === 'SGP' && typeof admin.postalDistrict === 'string'
  })
  if (nodesWithAdmin.length === 0) {
    throw new Error('Expected at least one geospatial overlay node to include derived SGP admin fields')
  }
}

export const testSingaporePlacesUsePublishedDistrictsAndOfficialPlanningAreas = () => {
  // Postcodes, coordinates and areas of the hawker centres match the reviewed NEA edition in agentic-data.
  // The last place names Orchard in its street but stands in Bedok, so its area must come from the coordinates.
  const expected = {
    'Lau Pa Sat': ['048582', '1.2807, 103.8504', 'Raffles Quay', '01', 'Downtown Core'],
    'Maxwell Food Centre': ['069184', '1.2803, 103.8447', 'Kadayanallur St', '01', 'Downtown Core'],
    'New Upper Changi Road Blk 208B': ['462208', '1.3248, 103.9306', 'New Upper Changi Rd', '16', 'Bedok'],
    'Chong Pang Market': ['760104', '1.4314, 103.8285', 'Yishun Ring Rd', '27', 'Yishun'],
    'Misleading Street': ['460016', '1.3240, 103.9300', 'Orchard Rd', '16', 'Bedok'],
  }
  const overlay = buildGeospatialOverlayGraphData({
    graphData: { type: 'Graph', context: 'workspace', metadata: { kind: 'workspace', source: 'workspace:sg-areas', graphId: 'workspace:sg-areas' }, nodes: [], edges: [] },
    markdownText: ['| # | name | poi_id | street | postcode | location (lat,lng) | business_type |', '| --- | --- | --- | --- | --- | --- | --- |',
      ...Object.entries(expected).map(([name, [postcode, location, street]], i) => `| ${i} | ${name} | sg-${i} | ${street} | ${postcode} | ${location} | hawker |`),
      '| 9 | Unlisted Sector | sg-9 | Bedok Rd | 740001 | 1.3240, 103.9300 | hawker |'].join('\n'),
    sourceDocumentPath: 'workspace:sg-areas.md',
    sourceFiles: [],
  })
  assert.equal(hasSgAdministrativeNodes(overlay), true)
  assert.equal(hasSgAdministrativeNodes({ nodes: [{ properties: { name: 'No address' } }, {}] }), false)
  const areas = createSgPlanningAreaIndex()
  const detailOf = (name: string) => {
    const node = overlay.nodes.find(item => item.label === name)
    assert.ok(node, name)
    const detail = readGraphNodePoiDetail(node, name)
    assert.ok(detail, name)
    return detail
  }
  for (const [name, [postalCode, , , postalDistrict, planningArea]] of Object.entries(expected)) {
    const detail = detailOf(name), before = structuredClone(detail)
    const admin = { countryCode: 'SGP', city: 'Singapore City', postalCode, postalSector: postalCode.slice(0, 2), postalDistrict }
    assert.deepEqual(detail.properties?.admin, admin, name)
    assert.equal(withSgPlanningArea(detail, null), detail, 'Without boundaries the card must omit the area, not guess it')
    const enriched = withSgPlanningArea(detail, areas)
    assert.deepEqual(enriched.properties?.admin, { ...admin, planningArea }, name)
    assert.deepEqual(detail, before, 'The source detail must not change')
    const { srcDoc } = buildGrabMapsPoiRichMediaPreviewPayload({ detail: enriched, graphData: null })
    assert.ok(srcDoc.includes(planningArea) && srcDoc.includes(postalDistrict), name)
  }
  assert.equal(detailOf('Unlisted Sector').properties?.admin, undefined, 'An unlisted sector must not get a district')
  const bedok = detailOf('Misleading Street')
  for (const [lng, lat] of [[103.9, 0.5], [181, 1.3], [103.9, 91], [Number.NaN, 1.3]])
    assert.equal(withSgPlanningArea({ ...bedok, lng, lat }, areas).properties?.admin, bedok.properties?.admin)
}
