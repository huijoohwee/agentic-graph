import { buildDagreLayoutDetailed, type DagreSubgraphSpec } from '@/components/FlowCanvas/layout'
import { readGraphEdgeEndpoints } from '@/lib/graph/edgeEndpoints'
import { readNodeProperties } from '@/lib/graph/nodeProperties'
import type { GraphData, GraphNode } from '@/lib/graph/types'

const inferMermaidRankdir = (graphData: GraphData, rawText: string): 'TB' | 'LR' => {
  for (const n of graphData.nodes || []) {
    if (String(n?.type || '') !== 'MermaidDiagram') continue
    const code = String((n.properties as Record<string, unknown> | undefined)?.code || '')
    if (/^\s*(?:graph|flowchart)\s+(?:LR|RL)\b/im.test(code)) return 'LR'
    if (/^\s*(?:graph|flowchart)\s+(?:TB|TD|BT)\b/im.test(code)) return 'TB'
  }
  if (/\b(?:graph|flowchart)\s+(?:LR|RL)\b/i.test(rawText)) return 'LR'
  return 'TB'
}

export function applySyncMermaidGeometryFallback(graphData: GraphData, rawText = ''): GraphData {
  const nodes = Array.isArray(graphData?.nodes) ? graphData.nodes : []
  const edges = Array.isArray(graphData?.edges) ? graphData.edges : []
  const mermaidNodes = nodes.filter(n => String(n?.type || '') === 'MermaidNode')
  if (mermaidNodes.length === 0) return graphData

  const alreadyPositioned = mermaidNodes.every(n => typeof n.x === 'number' && Number.isFinite(n.x) && typeof n.y === 'number' && Number.isFinite(n.y))
  if (alreadyPositioned) return graphData

  const subgraphMap = new Map<string, { id: string; parentId: string | null; memberNodeIds: string[] }>()
  for (const n of nodes) {
    if (String(n?.type || '') !== 'MermaidSubgraph') continue
    const id = String(n.id || '')
    const props = readNodeProperties(n)
    const parentId = typeof props['visual:parentId'] === 'string' ? props['visual:parentId'] : null
    subgraphMap.set(id, { id, parentId, memberNodeIds: [] })
  }

  const dagreEdges: Array<{ id: string; source: string; target: string }> = []
  const mermaidIdSet = new Set(mermaidNodes.map(n => String(n.id)))
  for (const e of edges) {
    const { src, tgt } = readGraphEdgeEndpoints(e)
    const lbl = String(e?.label || '')
    if (lbl === 'hasMermaidNode' && subgraphMap.has(src) && mermaidIdSet.has(tgt)) {
      subgraphMap.get(src)!.memberNodeIds.push(tgt)
    } else if (lbl === 'pointsTo' && mermaidIdSet.has(src) && mermaidIdSet.has(tgt)) {
      dagreEdges.push({ id: String(e.id || `${src}->${tgt}`), source: src, target: tgt })
    }
  }

  const subgraphs: DagreSubgraphSpec[] = Array.from(subgraphMap.values())
  const rankdir = inferMermaidRankdir(graphData, rawText)
  const detailed = buildDagreLayoutDetailed({
    nodes: mermaidNodes.map(n => ({ id: String(n.id), properties: readNodeProperties(n) })),
    edges: dagreEdges,
    rankdir,
    nodeSize: { widthPx: 180, heightPx: 52 },
    spacingPx: { nodesep: 32, ranksep: 56 },
    subgraphs,
  })

  const nextNodes: GraphNode[] = nodes.map((n, order) => {
    const id = String(n.id || '')
    if (String(n.type || '') === 'MermaidNode') {
      if (typeof n.x === 'number' && Number.isFinite(n.x) && typeof n.y === 'number' && Number.isFinite(n.y)) return n
      const topLeft = detailed.positions[id]
      if (!topLeft) return n
      const props = { ...readNodeProperties(n) }
      const w = typeof props['visual:width'] === 'number' ? (props['visual:width'] as number) : 180
      const h = typeof props['visual:height'] === 'number' ? (props['visual:height'] as number) : 52
      const cx = topLeft.x + w / 2
      const cy = topLeft.y + h / 2
      props['visual:width'] = w
      props['visual:height'] = h
      if (props['visual:zIndex'] == null) props['visual:zIndex'] = order
      return { ...n, x: cx, y: cy, fx: cx, fy: cy, properties: props as never }
    }
    if (String(n.type || '') === 'MermaidSubgraph') {
      const props = { ...readNodeProperties(n) }
      if (props['visual:bounds']) return n
      const bounds = detailed.groupBounds[id]
      if (!bounds) return n
      props['visual:bounds'] = bounds
      return { ...n, properties: props as never }
    }
    return n
  })

  return { ...graphData, nodes: nextNodes }
}
