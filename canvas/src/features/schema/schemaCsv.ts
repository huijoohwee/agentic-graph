import type { GraphSchema, PropertySpec } from '@/lib/graph/schema'
import { generateDelimitedText, parseDelimitedText, rowsToRecords } from '@/lib/delimited-text/delimitedText'

const FIELDS = ['row_type', 'name', 'owner', 'type']

export function exportSchemaAsCSV(schema: GraphSchema): string {
  const rows: unknown[][] = []
  const nodeTypes = schema.catalog?.nodeTypes || []
  const edgeLabels = schema.catalog?.edgeLabels || []
  nodeTypes.forEach(nt => rows.push(['node_type', nt, '', '']))
  edgeLabels.forEach(el => rows.push(['edge_label', el, '', '']))
  const nodeProps = schema.propertySchemas?.node || {}
  Object.keys(nodeProps).forEach(owner => {
    Object.keys(nodeProps[owner] || {}).forEach(p => {
      const spec = nodeProps[owner][p]
      rows.push(['property_node', p, owner, spec.type])
    })
  })
  const edgeProps = schema.propertySchemas?.edge || {}
  Object.keys(edgeProps).forEach(owner => {
    Object.keys(edgeProps[owner] || {}).forEach(p => {
      const spec = edgeProps[owner][p]
      rows.push(['property_edge', p, owner, spec.type])
    })
  })
  // This file is read back by loadSchemaFromCSV, so names are written exactly as they are.
  return generateDelimitedText(rows, { fields: FIELDS, newline: '\n', escapeFormulaCells: false }) + '\n'
}

const asPropType = (t: string): PropertySpec['type'] => {
  const s = (t || '').trim()
  if (s === 'number' || s === 'boolean' || s === 'array' || s === 'object') return s
  return 'string'
}

export function loadSchemaFromCSV(text: string): GraphSchema {
  const base: GraphSchema = {
    nodeStyles: {}, edgeStyles: {}, labelStyles: {}, behavior: { allowEdgeCreation: true, allowNodeDrag: true },
    layout: { forces: {} }, endpointMatrix: {}, cardinality: { nodeType: {}, edgeLabel: {} }, templates: { node: {}, edge: {} },
    performance: { lod: {}, caps: {} }, accessibility: {}, legend: {}, rules: [], nodeShapes: {}, nodeSizes: {}, nodeStroke: {}, edgeRouting: { curvatureByLabel: {}, mode: 'straight' },
    catalog: { nodeTypes: [], edgeLabels: [] }, propertySchemas: { node: {}, edge: {} }, serialization: {}
  }
  const parsed = parseDelimitedText(text.replace(/^\uFEFF/, ''), { delimiter: ',', header: true })
  const headers = (parsed.headers || []).map(header => header.trim().toLowerCase())
  for (const row of rowsToRecords(parsed.rows, headers)) {
    const [rt, name, owner, type] = FIELDS.map(field => row[field] || '')
    if (!name) continue
    if (rt === 'node_type') base.catalog!.nodeTypes.push(name)
    else if (rt === 'edge_label') base.catalog!.edgeLabels.push(name)
    else if (rt === 'property_node') {
      const cur = base.propertySchemas!.node![owner] || {}
      cur[name] = { type: asPropType(type) }
      base.propertySchemas!.node![owner] = cur
    } else if (rt === 'property_edge') {
      const cur = base.propertySchemas!.edge![owner] || {}
      cur[name] = { type: asPropType(type) }
      base.propertySchemas!.edge![owner] = cur
    }
  }
  return base
}
