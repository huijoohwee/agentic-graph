import type { GraphData } from '@/lib/graph/types'
import { readFlowEdgePortKey } from '@/lib/graph/flowPorts'
import { readGraphEdgeEndpoints } from '@/lib/graph/edgeEndpoints'
import { unwrapGraphCellValue } from '@/lib/graph/nodeProperties'
import { readSubgraphs } from '@/lib/graph/subgraphs'
import type { FlowConfig } from './config'
import { buildFlowHandleId, computeFlowHandlesByNode } from './handles'
import { resolveDynamicNodeDimensions, type DagreNodeInput } from './layout'

type ElkPortSide = 'WEST' | 'EAST' | 'NORTH' | 'SOUTH'

export type ElkNode = {
  id: string
  width: number
  height: number
  groupId?: string
  ports?: Array<{ id: string; properties?: Record<string, string> }>
}

export type ElkEdge = {
  id: string
  sources: string[]
  targets: string[]
}

export type ElkGraph = {
  id: string
  layoutOptions: Record<string, string>
  children: ElkNode[]
  edges: ElkEdge[]
}

type ElkLayoutChild = { id?: unknown; x?: unknown; y?: unknown }
type ElkLayoutResult = { children?: unknown }

type ParsedPortEndpoint = { nodeId: string; portIndex: number; portCount: number }

const parsePortOwnerMap = (nodes: ElkNode[]): Map<string, ParsedPortEndpoint> => {
  const map = new Map<string, ParsedPortEndpoint>()
  for (const node of nodes) {
    const ports = node.ports || []
    const bySideCount = new Map<string, number>()
    for (const p of ports) {
      const side = p.properties?.['elk.port.side'] || 'EAST'
      bySideCount.set(side, (bySideCount.get(side) || 0) + 1)
    }
    for (const p of ports) {
      const side = p.properties?.['elk.port.side'] || 'EAST'
      const idx = Number.parseInt(p.properties?.['elk.port.index'] || '0', 10)
      map.set(p.id, {
        nodeId: node.id,
        portIndex: Number.isFinite(idx) && idx >= 0 ? idx : 0,
        portCount: Math.max(1, bySideCount.get(side) || 1),
      })
    }
  }
  return map
}

function solvePortAwareLayeredElkGraph(graph: ElkGraph): { children: Array<{ id: string; x: number; y: number }> } {
  const nodes = graph.children
  if (nodes.length === 0) return { children: [] }
  const isHorizontal = (graph.layoutOptions['elk.direction'] || 'RIGHT').toUpperCase() !== 'DOWN'
  const nodeSpacing = Math.max(8, Number(graph.layoutOptions['elk.spacing.nodeNode']) || 24)
  const layerSpacing = Math.max(16, Number(graph.layoutOptions['elk.layered.spacing.nodeNodeBetweenLayers']) || 48)

  const nodeById = new Map<string, ElkNode>()
  const modelOrder = new Map<string, number>()
  nodes.forEach((n, idx) => {
    nodeById.set(n.id, n)
    modelOrder.set(n.id, idx)
  })
  const portOwners = parsePortOwnerMap(nodes)

  type DirectedLink = { u: string; v: string; outIdx: number; outTotal: number; inIdx: number; inTotal: number }
  const rawLinks: DirectedLink[] = []
  for (const edge of graph.edges) {
    const srcPort = portOwners.get(edge.sources[0] || '')
    const tgtPort = portOwners.get(edge.targets[0] || '')
    const u = srcPort?.nodeId || String(edge.sources[0] || '').split(':')[0] || ''
    const v = tgtPort?.nodeId || String(edge.targets[0] || '').split(':')[0] || ''
    if (!u || !v || u === v || !nodeById.has(u) || !nodeById.has(v)) continue
    rawLinks.push({
      u,
      v,
      outIdx: srcPort?.portIndex ?? 0,
      outTotal: srcPort?.portCount ?? 1,
      inIdx: tgtPort?.portIndex ?? 0,
      inTotal: tgtPort?.portCount ?? 1,
    })
  }

  // Deterministic cycle-breaking via DFS along model order so DAG layering always terminates.
  const adj = new Map<string, DirectedLink[]>()
  for (const id of nodeById.keys()) adj.set(id, [])
  const state = new Map<string, 0 | 1 | 2>()
  const dagLinks: DirectedLink[] = []
  const tempAdj = new Map<string, DirectedLink[]>()
  for (const id of nodeById.keys()) tempAdj.set(id, [])
  for (const link of rawLinks) tempAdj.get(link.u)!.push(link)

  const dfs = (u: string) => {
    state.set(u, 1)
    for (const link of tempAdj.get(u) || []) {
      const st = state.get(link.v) || 0
      if (st === 1) {
        dagLinks.push({ u: link.v, v: link.u, outIdx: link.inIdx, outTotal: link.inTotal, inIdx: link.outIdx, inTotal: link.outTotal })
      } else {
        dagLinks.push(link)
        if (st === 0) dfs(link.v)
      }
    }
    state.set(u, 2)
  }
  for (const n of nodes) {
    if ((state.get(n.id) || 0) === 0) dfs(n.id)
  }

  const inDeg = new Map<string, number>()
  const preds = new Map<string, DirectedLink[]>()
  for (const id of nodeById.keys()) {
    inDeg.set(id, 0)
    preds.set(id, [])
  }
  for (const link of dagLinks) {
    adj.get(link.u)!.push(link)
    preds.get(link.v)!.push(link)
    inDeg.set(link.v, (inDeg.get(link.v) || 0) + 1)
  }

  const rank = new Map<string, number>()
  const queue: string[] = []
  for (const n of nodes) {
    rank.set(n.id, 0)
    if ((inDeg.get(n.id) || 0) === 0) queue.push(n.id)
  }
  let head = 0
  while (head < queue.length) {
    const u = queue[head++]!
    const ru = rank.get(u) || 0
    for (const link of adj.get(u) || []) {
      if ((rank.get(link.v) || 0) < ru + 1) rank.set(link.v, ru + 1)
      const nextIn = (inDeg.get(link.v) || 1) - 1
      inDeg.set(link.v, nextIn)
      if (nextIn === 0) queue.push(link.v)
    }
  }

  // Pull source roots tight to their earliest successor layer.
  for (const n of nodes) {
    if ((preds.get(n.id)?.length || 0) === 0 && (adj.get(n.id)?.length || 0) > 0) {
      let minSucc = Number.POSITIVE_INFINITY
      for (const link of adj.get(n.id)!) minSucc = Math.min(minSucc, rank.get(link.v) || 1)
      if (Number.isFinite(minSucc) && minSucc > 1) rank.set(n.id, minSucc - 1)
    }
  }

  const maxRank = Math.max(0, ...Array.from(rank.values()))
  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => [])
  for (const n of nodes) layers[rank.get(n.id) || 0]!.push(n.id)

  const crossSize = (id: string) => {
    const n = nodeById.get(id)!
    return isHorizontal ? n.height : n.width
  }
  const mainSize = (id: string) => {
    const n = nodeById.get(id)!
    return isHorizontal ? n.width : n.height
  }
  const portDelta = (id: string, idx: number, total: number) =>
    (((idx + 1) / (total + 1)) - 0.5) * crossSize(id)

  const crossCenter = new Map<string, number>()
  const placeLayerCenters = (layer: string[]) => {
    let cursor = 0
    let prevGroup = ''
    const rawCenters: number[] = []
    for (let i = 0; i < layer.length; i += 1) {
      const id = layer[i]!
      const gId = nodeById.get(id)?.groupId || ''
      if (i > 0) {
        cursor += gId !== prevGroup && (gId || prevGroup) ? Math.round(nodeSpacing * 1.75) : nodeSpacing
      }
      const size = crossSize(id)
      rawCenters.push(cursor + size / 2)
      cursor += size
      prevGroup = gId
    }
    const mid = cursor / 2
    for (let i = 0; i < layer.length; i += 1) {
      crossCenter.set(layer[i]!, rawCenters[i]! - mid)
    }
  }

  const groupOrderRank = new Map<string, number>()
  for (const n of nodes) {
    if (n.groupId && !groupOrderRank.has(n.groupId)) groupOrderRank.set(n.groupId, groupOrderRank.size + 1)
  }

  for (const layer of layers) {
    layer.sort((a, b) => {
      const ga = groupOrderRank.get(nodeById.get(a)?.groupId || '') || 0
      const gb = groupOrderRank.get(nodeById.get(b)?.groupId || '') || 0
      if (ga !== gb) return ga - gb
      return (modelOrder.get(a) || 0) - (modelOrder.get(b) || 0)
    })
    placeLayerCenters(layer)
  }

  const sortLayerWithPortBarycenters = (layer: string[], forward: boolean) => {
    if (layer.length <= 1) return
    const desired = new Map<string, number>()
    for (const id of layer) {
      const incident = forward ? (preds.get(id) || []) : (adj.get(id) || [])
      if (incident.length === 0) {
        desired.set(id, crossCenter.get(id) || 0)
        continue
      }
      let sum = 0
      for (const link of incident) {
        if (forward) {
          sum += (crossCenter.get(link.u) || 0) + portDelta(link.u, link.outIdx, link.outTotal) - portDelta(id, link.inIdx, link.inTotal)
        } else {
          sum += (crossCenter.get(link.v) || 0) + portDelta(link.v, link.inIdx, link.inTotal) - portDelta(id, link.outIdx, link.outTotal)
        }
      }
      desired.set(id, sum / incident.length)
    }
    const groupBarycenter = new Map<string, { sum: number; count: number }>()
    for (const id of layer) {
      const gId = nodeById.get(id)?.groupId || ''
      if (!gId) continue
      const cur = groupBarycenter.get(gId) || { sum: 0, count: 0 }
      cur.sum += desired.get(id) || 0
      cur.count += 1
      groupBarycenter.set(gId, cur)
    }
    layer.sort((a, b) => {
      const ga = nodeById.get(a)?.groupId || ''
      const gb = nodeById.get(b)?.groupId || ''
      if (ga !== gb && (ga || gb)) {
        const ba = ga ? groupBarycenter.get(ga)!.sum / groupBarycenter.get(ga)!.count : (desired.get(a) || 0)
        const bb = gb ? groupBarycenter.get(gb)!.sum / groupBarycenter.get(gb)!.count : (desired.get(b) || 0)
        if (Math.abs(ba - bb) > 0.5) return ba - bb
      }
      const diff = (desired.get(a) || 0) - (desired.get(b) || 0)
      if (Math.abs(diff) > 0.5) return diff
      return (modelOrder.get(a) || 0) - (modelOrder.get(b) || 0)
    })
    placeLayerCenters(layer)
  }

  for (let pass = 0; pass < 4; pass += 1) {
    for (let r = 1; r < layers.length; r += 1) sortLayerWithPortBarycenters(layers[r]!, true)
    for (let r = layers.length - 2; r >= 0; r -= 1) sortLayerWithPortBarycenters(layers[r]!, false)
  }

  // Center each layer around the global max span so symmetric fan-outs align cleanly.
  const layerSpan = layers.map(layer => {
    if (layer.length === 0) return 0
    const first = layer[0]!
    const last = layer[layer.length - 1]!
    return ((crossCenter.get(last) || 0) + crossSize(last) / 2) - ((crossCenter.get(first) || 0) - crossSize(first) / 2)
  })
  const maxCrossSpan = Math.max(0, ...layerSpan)
  const crossOffset = maxCrossSpan / 2

  let mainCursor = 0
  const children: Array<{ id: string; x: number; y: number }> = []
  for (let r = 0; r < layers.length; r += 1) {
    const layer = layers[r]!
    if (layer.length === 0) continue
    const layerMainMax = Math.max(...layer.map(mainSize))
    for (const id of layer) {
      const cw = crossSize(id)
      const mw = mainSize(id)
      const crossTopLeft = (crossCenter.get(id) || 0) - cw / 2 + crossOffset
      const mainTopLeft = mainCursor + (layerMainMax - mw) / 2
      children.push({
        id,
        x: Math.round(isHorizontal ? mainTopLeft : crossTopLeft),
        y: Math.round(isHorizontal ? crossTopLeft : mainTopLeft),
      })
    }
    mainCursor += layerMainMax + layerSpacing
  }
  return { children }
}

export async function buildElkLayout(args: {
  graphData: Pick<GraphData, 'nodes' | 'edges'> & { metadata?: Record<string, unknown> }
  config: FlowConfig
  layout?: (graph: ElkGraph) => Promise<unknown>
}): Promise<Record<string, { x: number; y: number }>> {
  const nodeList = Array.isArray(args.graphData?.nodes) ? args.graphData.nodes : []
  const edgeList = Array.isArray(args.graphData?.edges) ? args.graphData.edges : []

  const config = args.config
  const portId = (nodeId: string, handleId: string) => `${nodeId}:${handleId}`
  const inPortSide: ElkPortSide = config.elk.direction === 'RIGHT' ? 'WEST' : 'NORTH'
  const outPortSide: ElkPortSide = config.elk.direction === 'RIGHT' ? 'EAST' : 'SOUTH'

  const subgraphByMember = new Map<string, string>()
  for (const sg of readSubgraphs(args.graphData as GraphData)) {
    for (const memberId of sg.memberNodeIds) {
      if (!subgraphByMember.has(memberId)) subgraphByMember.set(memberId, sg.id)
    }
  }

  const nodeById = new Set<string>()
  for (let i = 0; i < nodeList.length; i += 1) {
    const id = String(nodeList[i]?.id || '').trim()
    if (id) nodeById.add(id)
  }

  const handlesByNode = computeFlowHandlesByNode({
    nodes: nodeList as ReadonlyArray<{ id: unknown }>,
    edges: edgeList as ReadonlyArray<{ id: unknown; source: unknown; target: unknown }>,
  })

  const elkNodes: ElkNode[] = nodeList
    .map(n => {
      const id = String(n?.id || '').trim()
      if (!id) return null
      const handles = handlesByNode[id] || { in: [], out: [] }
      const ports: Array<{ id: string; properties?: Record<string, string> }> = []
      for (let i = 0; i < handles.in.length; i += 1) {
        ports.push({
          id: portId(id, handles.in[i].id),
          properties: { 'elk.port.side': inPortSide, 'elk.port.index': String(i) },
        })
      }
      for (let i = 0; i < handles.out.length; i += 1) {
        ports.push({
          id: portId(id, handles.out[i].id),
          properties: { 'elk.port.side': outPortSide, 'elk.port.index': String(i) },
        })
      }
      const dims = resolveDynamicNodeDimensions(n as unknown as DagreNodeInput, {
        widthPx: config.node.widthPx,
        heightPx: config.node.heightPx,
      })
      const maxPortSideCount = Math.max(handles.in.length, handles.out.length)
      const portMinHeight = maxPortSideCount > 1
        ? (maxPortSideCount + 1) * Math.max(14, config.handle.lineHeightPx)
        : dims.heightPx
      const props = (n?.properties || {}) as Record<string, unknown>
      const rawGroup = String(
        subgraphByMember.get(id) ||
        unwrapGraphCellValue(props['flow:subgraphId'] ?? props['mermaid:subgraphId'] ?? props.subgraphId ?? (n as { group?: unknown } | null)?.group ?? '') ||
        '',
      ).trim()
      return {
        id,
        width: dims.widthPx,
        height: config.elk.direction === 'RIGHT' ? Math.max(dims.heightPx, portMinHeight) : dims.heightPx,
        ...(rawGroup ? { groupId: rawGroup } : {}),
        ports,
      } satisfies ElkNode
    })
    .filter(Boolean) as ElkNode[]

  const elkEdges: ElkEdge[] = edgeList
    .map(e => {
      const id = String(e?.id || '').trim()
      const { src: source, tgt: target } = readGraphEdgeEndpoints(e)
      if (!id || !source || !target || !nodeById.has(source) || !nodeById.has(target)) return null
      const sourcePortKey = readFlowEdgePortKey(e as never, 'source') || id
      const targetPortKey = readFlowEdgePortKey(e as never, 'target') || id
      return {
        id,
        sources: [portId(source, buildFlowHandleId({ dir: 'out', edgeId: sourcePortKey }))],
        targets: [portId(target, buildFlowHandleId({ dir: 'in', edgeId: targetPortKey }))],
      } satisfies ElkEdge
    })
    .filter(Boolean) as ElkEdge[]

  const graph: ElkGraph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': config.elk.algorithm,
      'elk.direction': config.elk.direction,
      'elk.spacing.nodeNode': String(config.elk.nodeNodeSpacingPx),
      'elk.spacing.edgeNode': String(config.elk.edgeNodeSpacingPx),
      'elk.portConstraints': 'FIXED_SIDE',
      ...(config.elk.algorithm === 'layered'
        ? {
            'elk.edgeRouting': 'ORTHOGONAL',
            'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
            'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
            'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
            'elk.layered.spacing.nodeNodeBetweenLayers': String(config.elk.layerSpacingPx),
          }
        : {}),
    },
    children: elkNodes,
    edges: elkEdges,
  }

  const timeoutMs = Math.max(200, Math.floor(config.elk.layoutTimeoutMs))
  const layout =
    typeof args.layout === 'function'
      ? args.layout
      : async (inputGraph: ElkGraph) => solvePortAwareLayeredElkGraph(inputGraph)

  const timed = await Promise.race([
    layout(graph),
    new Promise((_, reject) => setTimeout(() => reject(new Error('elk layout timeout')), timeoutMs)),
  ])

  const children = Array.isArray((timed as ElkLayoutResult)?.children)
    ? ((timed as ElkLayoutResult).children as unknown[])
    : []
  const out: Record<string, { x: number; y: number }> = {}
  for (let i = 0; i < children.length; i += 1) {
    const c = children[i] as ElkLayoutChild
    const id = String(c?.id ?? '').trim()
    const x = typeof c?.x === 'number' ? c.x : NaN
    const y = typeof c?.y === 'number' ? c.y : NaN
    if (id && Number.isFinite(x) && Number.isFinite(y)) out[id] = { x, y }
  }
  return out
}
