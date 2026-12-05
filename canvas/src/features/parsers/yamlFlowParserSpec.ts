import { load as parseYaml } from 'js-yaml'
import type { GraphData, GraphEdge, GraphNode } from '@/lib/graph/types'
import { tryParseMarkdownFrontmatterFlowGraph } from './markdownFrontmatterFlowGraph'
import { toParserId, type ParserSpec } from './types'

const isYamlFileName = (name: string): boolean => {
  const lower = String(name || '').trim().toLowerCase()
  return lower.endsWith('.yaml') || lower.endsWith('.yml')
}

const looksLikeStandaloneFlowYaml = (text: string): boolean => {
  const trimmed = String(text || '').trim()
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('---')) return false
  return /^(?:flow|nodes|widget_bundle)\s*:/m.test(trimmed) && /^(?:edges|connections|subgraphs|nodes)\s*:/m.test(trimmed)
}

const coercePlainYamlNodesEdges = (parsed: Record<string, unknown>): GraphData | null => {
  const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : null
  const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : Array.isArray(parsed.connections) ? parsed.connections : []
  if (!rawNodes || rawNodes.length === 0) return null
  const nodes: GraphNode[] = []
  for (let i = 0; i < rawNodes.length; i += 1) {
    const item = rawNodes[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const id = String(rec.id ?? rec.key ?? `node_${i + 1}`).trim()
    if (!id) continue
    const label = String(rec.label ?? rec.name ?? rec.title ?? id).trim() || id
    const type = String(rec.type ?? rec.kind ?? 'Concept').trim() || 'Concept'
    const x = typeof rec.x === 'number' && Number.isFinite(rec.x) ? rec.x : undefined
    const y = typeof rec.y === 'number' && Number.isFinite(rec.y) ? rec.y : undefined
    nodes.push({
      id,
      label,
      type,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      properties: (rec.properties && typeof rec.properties === 'object' && !Array.isArray(rec.properties)
        ? (rec.properties as Record<string, never>)
        : {}),
    })
  }
  if (nodes.length === 0) return null
  const edges: GraphEdge[] = []
  for (let i = 0; i < rawEdges.length; i += 1) {
    const item = rawEdges[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const source = String(rec.source ?? rec.from ?? '').trim()
    const target = String(rec.target ?? rec.to ?? '').trim()
    if (!source || !target) continue
    edges.push({
      id: String(rec.id ?? `edge_${i + 1}`).trim() || `edge_${i + 1}`,
      source,
      target,
      label: String(rec.label ?? rec.type ?? 'flow').trim() || 'flow',
      properties: {},
    })
  }
  return {
    type: 'Graph',
    nodes,
    edges,
    metadata: { kind: 'yaml-graph' },
  }
}

export const yamlFlowSpec: ParserSpec = {
  id: toParserId('yaml'),
  name: 'YAML Flow / Graph (.yaml/.yml)',
  match: (name, text) => isYamlFileName(name) || looksLikeStandaloneFlowYaml(text),
  parse: (name, text) => {
    const raw = String(text || '').trim()
    if (!raw) return { graphData: { type: 'Graph', nodes: [], edges: [], metadata: {} }, warnings: ['Empty YAML document'] }
    const wrapped = raw.startsWith('---') ? raw : `---\n${raw}\n---\n`
    const flowParsed = tryParseMarkdownFrontmatterFlowGraph(name || 'diagram.yaml', wrapped)
    if (flowParsed) return flowParsed

    try {
      const parsed = parseYaml(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const direct = coercePlainYamlNodesEdges(parsed as Record<string, unknown>)
        if (direct) return { graphData: direct, warnings: [] }
      }
      return { graphData: { type: 'Graph', nodes: [], edges: [], metadata: {} }, warnings: ['YAML did not contain flow/nodes structure'] }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { graphData: { type: 'Graph', nodes: [], edges: [], metadata: {} }, warnings: [`YAML parse error: ${msg}`] }
    }
  },
}
