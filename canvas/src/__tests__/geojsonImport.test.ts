import assert from 'node:assert/strict'
import { parseGraph } from '@/lib/graph/io/adapter'
import { InvalidTransitCollection } from '@/lib/graph/io/geojsonToGraphData'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const readGeo = (file: string) => readFileSync(createRequire(import.meta.url).resolve(`agentic-geo/data/${file}`), 'utf8')

// The licence requires the map to credit its boundaries, so Geo's description must carry the credit and both links.
const assertSingaporeAreaCredit = () => {
  const file = 'manifests/sg-planning-areas.json'
  const map = readFileSync(resolve(process.cwd(), '..', 'gympgrph', 'src', 'features', 'geospatial', 'sceneDirectory.ts'), 'utf8')
  assert.ok(map.includes(`import('agentic-geo/data/${file}?raw')`))
  const { attribution } = JSON.parse(readGeo(file))
  assert.match(attribution.credit, /Urban Redevelopment Authority.*Singapore Open Data Licence/)
  for (const link of [attribution.sourceUrl, attribution.licenceUrl]) assert.match(link, /^https:\/\/data\.gov\.sg\//)
}

const assertSingaporeRailImports = () => {
  const text = readGeo('sg/rail.geojson')
  const { data } = parseGraph('stations.geojson', text)
  // Both counts come from Geo's own files, so a newer LTA edition needs no change here.
  assert.equal(data.nodes.length, JSON.parse(readGeo('sg/rail-manifest.json')).review.stopCount)
  const { routes } = JSON.parse(text).transit as { routes: { id: string; stops: string[] }[] }
  const segments = new Set(routes.flatMap(route => route.stops.slice(1).map((to, i) => [route.id, route.stops[i], to].join('|'))))
  assert.equal(data.edges.length, segments.size)
  assert.equal((data.metadata?.transitAttribution as { source?: string }).source, 'LTA MRT Station Exit')
  const labels = new Map(data.nodes.map(node => [node.id, node.label]))
  const eastWest = data.edges.filter(edge => edge.label === 'East-West Line')
  assert.deepEqual([labels.get(String(eastWest[0].source)), labels.get(String(eastWest[0].target))], ['Pasir Ris', 'Tampines'])
  assert.ok(data.edges.every(edge => edge.properties.bidirectional === true && labels.has(String(edge.source)) && labels.has(String(edge.target))))
}

export const testGeoJsonImport = () => {
  const geoJsonText = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: 'Test Point' },
        geometry: { type: 'Point', coordinates: [103.8, 1.3] },
      },
    ],
  })

  const { data } = parseGraph('test.geojson', geoJsonText)

  if (data.context !== 'geojson') {
    throw new Error(`Expected context=geojson, got ${data.context}`)
  }
  if (!data.nodes || data.nodes.length !== 1) {
    throw new Error(`Expected 1 node, got ${data.nodes?.length}`)
  }
  const n = data.nodes[0]
  const props = n.properties as Record<string, unknown>
  const geo = props.geo as { lat: number; lng: number } | undefined
  if (!geo || typeof geo.lat !== 'number' || typeof geo.lng !== 'number') {
    throw new Error('Node missing valid geo properties')
  }
  if (Math.abs(geo.lng - 103.8) > 0.0001 || Math.abs(geo.lat - 1.3) > 0.0001) {
    throw new Error(`Geo coordinates mismatch: ${JSON.stringify(geo)}`)
  }
  const packet = {
    type: 'FeatureCollection',
    attribution: { source:'Test', licence:'Fixture', accessedOn:'2026-01-01', inputSha256:'a'.repeat(64) },
    transit:{schema:'transit-stops/v1',kind:'schedule',routes:[{id:'L',name:'Local',mode:'Bus',stops:['07','7']}]},
    features:['07','7'].map(id=>({id,type:'Feature',properties:{name:id,category:'Transit'},
      geometry:{type:'Point',coordinates:[103.8,1.3]}})),
  }
  const load = () => parseGraph('stops.geojson', JSON.stringify(packet)).data
  const network = load()
  if (network.edges.length !== 1 || network.edges[0].source !== network.nodes[0].id ||
      network.edges[0].target !== network.nodes[1].id || network.edges[0].properties.bidirectional !== false ||
      !network.metadata?.transitAttribution) throw Error('Lost ordered transit link or attribution')
  packet.transit.routes[0].stops.push('unknown')
  assert.throws(load, InvalidTransitCollection, 'Dangling transit link accepted')
  packet.transit.routes[0].stops.pop()
  packet.attribution.licence = ' '
  assert.throws(load, InvalidTransitCollection, 'Unattributed transit stops accepted')
  packet.attribution.licence = 'Fixture'
  packet.features.length = 0
  assert.throws(load, InvalidTransitCollection, 'Empty transit collection accepted')
  assertSingaporeRailImports()
  assertSingaporeAreaCredit()
}

export const testGeoJsonImportWithForeignMembers = () => {
  const geoJsonText = JSON.stringify({
    type: 'FeatureCollection',
    metadata: { name: 'singapoly-like' },
    agentGraph: { edges: [{ source: 1, target: 2, type: 'district' }] },
    features: [
      {
        type: 'Feature',
        id: 1,
        properties: { name: 'Point A' },
        geometry: { type: 'Point', coordinates: [103.81, 1.31] },
      },
      {
        type: 'Feature',
        id: 2,
        properties: { name: 'Point B' },
        geometry: { type: 'Point', coordinates: [103.91, 1.35] },
      },
    ],
  })

  const { data } = parseGraph('singapoly-like.json', geoJsonText)
  if (data.context !== 'geojson') {
    throw new Error(`Expected context=geojson for foreign-member FeatureCollection, got ${data.context}`)
  }
  if (!Array.isArray(data.nodes) || data.nodes.length !== 2) {
    throw new Error(`Expected 2 geojson nodes, got ${data.nodes?.length}`)
  }
  const hasGeo = data.nodes.every(node => {
    const props = (node.properties || {}) as Record<string, unknown>
    const geo = props.geo as Record<string, unknown> | undefined
    return !!geo && Number.isFinite(geo.lat as number) && Number.isFinite(geo.lng as number)
  })
  if (!hasGeo) throw new Error('Expected all nodes to include properties.geo.{lat,lng}')
}

export const testGraphIoAdapterReusesSharedPlainObjectGuardForGeoJsonRoots = () => {
  const filePath = resolve(process.cwd(), 'src', 'lib', 'graph', 'io', 'adapter.ts')
  const text = readFileSync(filePath, 'utf8')
  if (!text.includes('const jsonRecord = readPlainObject(json)')) {
    throw new Error('expected graph io adapter to reuse the shared local plain-object helper for json roots')
  }
  if (!text.includes("if (t === 'FeatureCollection' || t === 'Feature')")) {
    throw new Error('expected geojson root detection to stay centralized in the adapter parse funnel')
  }
  if (!text.includes('const t = jsonRecord.type')) {
    throw new Error('expected geojson type reads to flow through the shared local plain-object helper')
  }
  if (text.includes("const t = (json as Record<string, unknown>).type")) {
    throw new Error('expected geojson type reads to stop coercing the json root inline')
  }
}

export const testGeoJsonBuilderReusesSharedPlainObjectGuard = () => {
  const filePath = resolve(process.cwd(), 'src', 'lib', 'graph', 'io', 'geojsonToGraphData.ts')
  const text = readFileSync(filePath, 'utf8')
  if (!text.includes("import { isPlainObject } from '@/lib/graph/value'")) {
    throw new Error('expected geojson graph builder to reuse the shared plain-object guard upstream')
  }
  if (!text.includes('const readPlainObject = (value: unknown): Record<string, unknown> | null => {')) {
    throw new Error('expected geojson graph builder to centralize plain-object coercion in one local helper')
  }
  if (!text.includes('const g = readPlainObject(geom) as GeoJsonGeometry | null')) {
    throw new Error('expected geojson geometry reads to reuse the shared local plain-object helper')
  }
  if (!text.includes('const f = readPlainObject(featuresRaw[i]) as GeoJsonFeature | null')) {
    throw new Error('expected geojson feature reads to reuse the shared local plain-object helper')
  }
  if (text.includes('const isRecord = (v: unknown): v is Record<string, unknown> =>')) {
    throw new Error('expected geojson graph builder to stop defining a local record guard')
  }
}

export const testGeoJsonExporterReusesSharedPlainObjectGuard = () => {
  const filePath = resolve(process.cwd(), 'src', 'lib', 'graph', 'io', 'geojson.ts')
  const text = readFileSync(filePath, 'utf8')
  if (!text.includes("import { isPlainObject } from '@/lib/graph/value'")) {
    throw new Error('expected geojson exporter to reuse the shared plain-object guard upstream')
  }
  if (!text.includes('if (!isPlainObject(geoRaw)) return null')) {
    throw new Error('expected geojson exporter geo point reads to reuse the shared plain-object guard')
  }
  if (text.includes("if (!geoRaw || typeof geoRaw !== 'object' || Array.isArray(geoRaw)) return null")) {
    throw new Error('expected geojson exporter to stop coercing geo objects inline')
  }
}
