import { exportSchemaAsCSV, loadSchemaFromCSV } from '@/features/schema/schemaCsv'
import { parseCsvToGraph } from '@/lib/graph/csv'
import type { GraphSchema } from '@/lib/graph/schema'

export function testParseKindCsv() {
  const header = 'kind,id,name,type,degree,source,target,edge_type,weight\n'
  const rows = [
    ['node','n1','Node 1','Company','3','','','',''],
    ['node','n2','Node 2','Investor','1','','','',''],
    ['edge','e1','','','', 'n1','n2','InvestedIn','2']
  ].map(cols => cols.map(v => '"' + String(v).replace(/"/g,'""') + '"').join(',')).join('\n')
  const csv = header + rows + '\n'
  const g = parseCsvToGraph(csv)
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) throw new Error('graph not parsed')
  if (g.nodes.length !== 2) throw new Error('nodes length mismatch')
  if (g.edges.length !== 1) throw new Error('edges length mismatch')
  const e = g.edges[0]
  if (String(e.source) !== 'n1' || String(e.target) !== 'n2') throw new Error('edge endpoints mismatch')
  if (e.label !== 'InvestedIn') throw new Error('edge label mismatch')
}

export function testSchemaCsvKeepsNamesWithCommasAndQuotes() {
  const catalog = { nodeTypes: ['Bank, retail', 'Say "hi"', 'Two\nlines', '=Plain'], edgeLabels: ['owns, in part'] }
  const propertySchemas = { node: { 'Bank, retail': { 'Tier 1, ratio': { type: 'number' } } }, edge: { 'owns, in part': { share: { type: 'string' } } } }
  const csv = exportSchemaAsCSV({ catalog, propertySchemas } as unknown as GraphSchema)
  for (const text of [csv, '\uFEFF' + csv.replace(/\n$/, '\r\n')]) {
    const read = loadSchemaFromCSV(text)
    if (JSON.stringify(read.catalog) !== JSON.stringify(catalog)) throw new Error(`schema names changed: ${JSON.stringify(read.catalog)}`)
    if (JSON.stringify(read.propertySchemas) !== JSON.stringify(propertySchemas)) throw new Error(`schema properties changed: ${JSON.stringify(read.propertySchemas)}`)
  }
  if (loadSchemaFromCSV('').catalog?.nodeTypes?.length !== 0) throw new Error('an empty file should give an empty schema')
}

export function testCsvNodeValuesKeepIdsAndPostcodes() {
  const values: Record<string, string | number> = { postcode: '018956', phone: '+6591234567', uen: '1234567890123456789', code: '1E5', count: 12, change: -5.5, share: 0.05 }
  const graph = parseCsvToGraph(`id,label,type,${Object.keys(values).join(',')}\nn1,Node 1,Place,${Object.values(values).join(',')}\n`)
  const read = (graph?.nodes?.[0]?.properties || {}) as Record<string, unknown>
  for (const [key, value] of Object.entries(values)) if (read[key] !== value) throw new Error(`${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(read[key])}`)
}
