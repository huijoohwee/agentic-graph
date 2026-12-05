import dagre from 'dagre'
import { buildGraphDocumentMetaKey, buildGraphMetaKeyIgnoringPending } from '@/lib/graph/graphMetaKey'
import { unwrapGraphCellValue } from '@/lib/graph/nodeProperties'

export { buildGraphMetaKey } from '@/lib/graph/graphMetaKey'
export { buildGraphMetaKeyIgnoringPending } from '@/lib/graph/graphMetaKey'

export type DagreSubgraphSpec = {
  id: string
  parentId?: string | null
  memberNodeIds?: ReadonlyArray<string>
}

export type DagreNodeInput = {
  id: string
  width?: number
  height?: number
  parentId?: string | null
  group?: string | null
  properties?: Record<string, unknown>
}

export type DagreEdgeInput = {
  id?: string
  source: string
  target: string
}

export type DagreDetailedLayoutResult = {
  positions: Record<string, { x: number; y: number }>
  groupBounds: Record<string, { x: number; y: number; width: number; height: number }>
  edgeBendPoints: Record<string, Array<{ x: number; y: number }>>
}

export function buildFlowZoomGraphMetaKey(args: {
  canvas2dRenderer: unknown
  graphData: { metadata?: unknown } | null
}): string {
  if (String(args.canvas2dRenderer || '') === 'storyboard') {
    const documentKey = buildGraphDocumentMetaKey(args.graphData)
    if (documentKey) return documentKey
  }
  return buildGraphMetaKeyIgnoringPending(args.graphData)
}

export function deriveRankdir(args: { flowRankdir: unknown; schemaOrientation?: unknown }): 'TB' | 'LR' {
  const r = String(args.flowRankdir || '').toUpperCase()
  if (r === 'LR') return 'LR'
  const o = args.schemaOrientation
  if (o === 'horizontal') return 'LR'
  return 'TB'
}

const readPositiveDim = (raw: unknown): number | null => {
  const unwrapped = unwrapGraphCellValue(raw)
  const num = typeof unwrapped === 'number' ? unwrapped : typeof unwrapped === 'string' ? Number(unwrapped) : NaN
  return Number.isFinite(num) && num > 0 ? Math.max(16, Math.round(num)) : null
}

export function resolveDynamicNodeDimensions(
  node: DagreNodeInput,
  fallback: { widthPx: number; heightPx: number },
): { widthPx: number; heightPx: number } {
  const props = node.properties || {}
  const w =
    readPositiveDim(node.width) ??
    readPositiveDim(props['flow:width']) ??
    readPositiveDim(props['mermaid:width']) ??
    readPositiveDim(props.width) ??
    fallback.widthPx
  const h =
    readPositiveDim(node.height) ??
    readPositiveDim(props['flow:height']) ??
    readPositiveDim(props['mermaid:height']) ??
    readPositiveDim(props.height) ??
    fallback.heightPx
  return { widthPx: Math.max(1, Math.floor(w)), heightPx: Math.max(1, Math.floor(h)) }
}

const readNodeParentRaw = (node: DagreNodeInput): string => {
  const props = node.properties || {}
  const candidate =
    node.parentId ??
    props['flow:subgraphId'] ??
    props['mermaid:subgraphId'] ??
    props.subgraphId ??
    props.parentId ??
    node.group ??
    ''
  return String(unwrapGraphCellValue(candidate) || '').trim()
}

const hasAncestorCycle = (startId: string, targetParent: string, parentById: Map<string, string>): boolean => {
  let cursor: string | undefined = targetParent
  const visited = new Set<string>([startId])
  while (cursor) {
    if (visited.has(cursor)) return true
    visited.add(cursor)
    cursor = parentById.get(cursor)
  }
  return false
}

export function buildDagreLayoutDetailed(args: {
  nodes: ReadonlyArray<DagreNodeInput>
  edges: ReadonlyArray<DagreEdgeInput>
  rankdir: 'TB' | 'LR'
  nodeSize?: { widthPx: number; heightPx: number }
  spacingPx?: { nodesep?: number; ranksep?: number }
  subgraphs?: ReadonlyArray<DagreSubgraphSpec>
}): DagreDetailedLayoutResult {
  const defaultWidthPx = Math.max(1, Math.floor(args.nodeSize?.widthPx ?? 180))
  const defaultHeightPx = Math.max(1, Math.floor(args.nodeSize?.heightPx ?? 48))
  const nodesepRaw = args.spacingPx?.nodesep
  const ranksepRaw = args.spacingPx?.ranksep
  const nodesep = typeof nodesepRaw === 'number' && Number.isFinite(nodesepRaw) ? Math.max(0, Math.floor(nodesepRaw)) : undefined
  const ranksep = typeof ranksepRaw === 'number' && Number.isFinite(ranksepRaw) ? Math.max(0, Math.floor(ranksepRaw)) : undefined

  const g = new dagre.graphlib.Graph({ compound: true })
  g.setGraph({ rankdir: args.rankdir, ...(nodesep != null ? { nodesep } : {}), ...(ranksep != null ? { ranksep } : {}) })
  g.setDefaultEdgeLabel(() => ({}))

  const leafNodeIds = new Set<string>()
  const nodeDims = new Map<string, { widthPx: number; heightPx: number }>()
  for (let i = 0; i < args.nodes.length; i += 1) {
    const node = args.nodes[i]
    const id = String(node?.id || '').trim()
    if (!id || leafNodeIds.has(id)) continue
    const dims = resolveDynamicNodeDimensions(node, { widthPx: defaultWidthPx, heightPx: defaultHeightPx })
    leafNodeIds.add(id)
    nodeDims.set(id, dims)
    g.setNode(id, { width: dims.widthPx, height: dims.heightPx })
  }

  const containerKey = (rawGroupId: string) => `__sg__:${rawGroupId}`
  const rawGroupByContainer = new Map<string, string>()
  const ensureContainer = (rawGroupId: string): string => {
    const clean = String(rawGroupId || '').trim()
    const cid = containerKey(clean)
    if (!rawGroupByContainer.has(cid)) {
      rawGroupByContainer.set(cid, clean)
      g.setNode(cid, { label: clean })
    }
    return cid
  }

  const parentById = new Map<string, string>()
  const subgraphs = Array.isArray(args.subgraphs) ? args.subgraphs : []
  for (let i = 0; i < subgraphs.length; i += 1) {
    const sg = subgraphs[i]
    const sgId = String(sg?.id || '').trim()
    if (!sgId) continue
    const cid = ensureContainer(sgId)
    const parentRaw = String(sg?.parentId || '').trim()
    if (parentRaw && parentRaw !== sgId) {
      const parentCid = ensureContainer(parentRaw)
      if (!hasAncestorCycle(cid, parentCid, parentById)) {
        parentById.set(cid, parentCid)
      }
    }
    const members = Array.isArray(sg?.memberNodeIds) ? sg.memberNodeIds : []
    for (let m = 0; m < members.length; m += 1) {
      const memberId = String(members[m] || '').trim()
      if (!leafNodeIds.has(memberId)) continue
      parentById.set(memberId, cid)
    }
  }

  for (let i = 0; i < args.nodes.length; i += 1) {
    const node = args.nodes[i]
    const id = String(node?.id || '').trim()
    if (!id || parentById.has(id)) continue
    const rawParent = readNodeParentRaw(node)
    if (!rawParent || rawParent === id) continue
    const cid = ensureContainer(rawParent)
    parentById.set(id, cid)
    if (leafNodeIds.has(rawParent) && !parentById.has(rawParent)) {
      parentById.set(rawParent, cid)
    }
  }

  for (const [childId, parentId] of parentById.entries()) {
    try {
      ;(g as unknown as { setParent?: (v: string, parent?: string) => void }).setParent?.(childId, parentId)
    } catch {
      void 0
    }
  }

  const edgeKeys: Array<{ key: string; s: string; t: string }> = []
  for (let i = 0; i < args.edges.length; i += 1) {
    const e = args.edges[i]
    const s = String(e?.source || '').trim()
    const t = String(e?.target || '').trim()
    if (!s || !t || !leafNodeIds.has(s) || !leafNodeIds.has(t)) continue
    g.setEdge(s, t)
    edgeKeys.push({ key: String(e?.id || `${s}->${t}:${i}`), s, t })
  }

  dagre.layout(g)

  const positions: Record<string, { x: number; y: number }> = {}
  const groupBounds: Record<string, { x: number; y: number; width: number; height: number }> = {}
  g.nodes().forEach(id => {
    const n = g.node(id) as { x: number; y: number; width?: number; height?: number } | undefined
    if (!n || !Number.isFinite(n.x) || !Number.isFinite(n.y)) return
    const rawGroup = rawGroupByContainer.get(String(id))
    if (rawGroup) {
      const gw = typeof n.width === 'number' && Number.isFinite(n.width) ? n.width : defaultWidthPx
      const gh = typeof n.height === 'number' && Number.isFinite(n.height) ? n.height : defaultHeightPx
      groupBounds[rawGroup] = { x: n.x - gw / 2, y: n.y - gh / 2, width: gw, height: gh }
      return
    }
    const dims = nodeDims.get(String(id)) || { widthPx: defaultWidthPx, heightPx: defaultHeightPx }
    positions[String(id)] = {
      x: n.x - dims.widthPx / 2,
      y: n.y - dims.heightPx / 2,
    }
  })

  const edgeBendPoints: Record<string, Array<{ x: number; y: number }>> = {}
  for (let i = 0; i < edgeKeys.length; i += 1) {
    const { key, s, t } = edgeKeys[i]
    const routed = g.edge(s, t) as { points?: Array<{ x: number; y: number }> } | undefined
    const pts = Array.isArray(routed?.points)
      ? routed.points.filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => ({ x: p.x, y: p.y }))
      : []
    if (pts.length >= 2) edgeBendPoints[key] = pts
  }

  return { positions, groupBounds, edgeBendPoints }
}

export function buildDagreLayout(args: {
  nodes: ReadonlyArray<DagreNodeInput>
  edges: ReadonlyArray<DagreEdgeInput>
  rankdir: 'TB' | 'LR'
  nodeSize?: { widthPx: number; heightPx: number }
  spacingPx?: { nodesep?: number; ranksep?: number }
  subgraphs?: ReadonlyArray<DagreSubgraphSpec>
  edgeBendPointsOut?: Record<string, Array<{ x: number; y: number }>>
}): Record<string, { x: number; y: number }> {
  const detailed = buildDagreLayoutDetailed(args)
  if (args.edgeBendPointsOut) {
    for (const [k, pts] of Object.entries(detailed.edgeBendPoints)) {
      args.edgeBendPointsOut[k] = pts
    }
  }
  return detailed.positions
}

export function buildFastGridLayout(args: {
  nodes: ReadonlyArray<{ id: string }>
  nodeSize?: { widthPx: number; heightPx: number }
  paddingPx?: number
  maxCols?: number
}): Record<string, { x: number; y: number }> {
  const widthPx = Math.max(1, Math.floor(args.nodeSize?.widthPx ?? 180))
  const heightPx = Math.max(1, Math.floor(args.nodeSize?.heightPx ?? 48))
  const paddingPx = Math.max(0, Math.floor(args.paddingPx ?? 40))
  const nodes = Array.isArray(args.nodes) ? args.nodes : []
  const n = nodes.length
  if (n === 0) return {}

  const maxColsRaw = typeof args.maxCols === 'number' && Number.isFinite(args.maxCols) ? Math.floor(args.maxCols) : 0
  const cols = Math.max(1, Math.min(maxColsRaw || Math.ceil(Math.sqrt(n)), 200))
  const cellW = widthPx + paddingPx
  const cellH = heightPx + paddingPx

  const out: Record<string, { x: number; y: number }> = {}
  for (let i = 0; i < n; i += 1) {
    const id = String(nodes[i].id || '').trim()
    if (!id) continue
    const col = i % cols
    const row = Math.floor(i / cols)
    out[id] = {
      x: col * cellW,
      y: row * cellH,
    }
  }
  return out
}
