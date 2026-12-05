import type { GraphData, GraphEdge, GraphNode } from '@/lib/graph/types'
import { readGraphEdgeEndpoints } from '@/lib/graph/edgeEndpoints'
import { unwrapGraphCellValue } from '@/lib/graph/nodeProperties'
import { readSubgraphs } from '@/lib/graph/subgraphs'
import { readFrontmatterMermaidCode } from './mermaidFrontmatterCode'

export type MermaidFlowDirection = 'TD' | 'TB' | 'LR' | 'RL' | 'BT'

export type SerializeGraphToMermaidOptions = {
  direction?: MermaidFlowDirection
  preferExistingMermaidSource?: boolean
  activeMarkdownText?: string | null
  includeStyles?: boolean
}

const DOC_STRUCTURAL_EDGE_LABELS = new Set([
  'hasMermaidNode',
  'hasMermaidSubgraph',
  'hasMermaidDiagram',
  'hasSection',
  'hasParagraph',
  'hasCodeBlock',
  'hasTable',
  'hasList',
  'hasListItem',
  'nextSection',
])

const DOC_WRAPPER_NODE_TYPES = new Set([
  'Document',
  'MermaidDiagram',
  'MermaidSubgraph',
])

const MERMAID_RESERVED_IDS = new Set([
  'end', 'subgraph', 'graph', 'flowchart', 'direction', 'style', 'linkStyle', 'classDef', 'class', 'click',
])

const readFencedOrFrontmatterMermaidFromMarkdown = (markdownText: string | null | undefined): string => {
  const raw = String(markdownText || '').trim()
  if (!raw) return ''
  const fence = /```(?:mermaid|mmd)\s*\n([\s\S]*?)```/i.exec(raw)
  if (fence?.[1]?.trim()) return fence[1].trim()
  return ''
}

const escapeMermaidQuoted = (value: string): string =>
  String(value || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/"/g, '#quot;')
    .trim()

const escapeEdgeLabel = (value: string): string =>
  String(value || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '/')
    .trim()

const sanitizeMermaidId = (raw: string, used: Set<string>, fallbackPrefix: string): string => {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
  let base = cleaned || fallbackPrefix
  if (/^[0-9]/.test(base)) base = `n_${base}`
  if (MERMAID_RESERVED_IDS.has(base)) base = `n_${base}`
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}_${suffix++}`
  }
  used.add(candidate)
  return candidate
}

const formatNodeShapeToken = (id: string, label: string, node: GraphNode): string => {
  const props = (node.properties || {}) as Record<string, unknown>
  const shape = String(
    unwrapGraphCellValue(props['visual:shape'] ?? props['flow:shape'] ?? props.shape ?? ''),
  ).trim().toLowerCase()
  const safeLabel = escapeMermaidQuoted(label || id)
  if (shape === 'diamond' || shape === 'rhombus' || String(node.type || '').toLowerCase() === 'decision') {
    return `${id}{"${safeLabel}"}`
  }
  if (shape === 'circle' || shape === 'doublecircle') {
    return `${id}(("${safeLabel}"))`
  }
  if (shape === 'hex' || shape === 'hexagon') {
    return `${id}{{"${safeLabel}"}}`
  }
  if (shape === 'stadium' || shape === 'pill' || shape === 'round') {
    return `${id}(["${safeLabel}"])`
  }
  return `${id}["${safeLabel}"]`
}

function serializeSequenceProjection(nodes: GraphNode[], edges: GraphEdge[]): string {
  const usedIds = new Set<string>()
  const idByNodeId = new Map<string, string>()
  const participants = nodes.filter(n => Boolean((n.properties as Record<string, unknown> | undefined)?.sequenceParticipant))
  const lines: string[] = ['sequenceDiagram']

  for (const p of participants) {
    const props = (p.properties || {}) as Record<string, unknown>
    const rawName = String(unwrapGraphCellValue(props.nodeName) || p.id || '').trim()
    const safeId = sanitizeMermaidId(rawName, usedIds, 'P')
    idByNodeId.set(String(p.id), safeId)
    const label = String(unwrapGraphCellValue(props.label) || p.label || rawName).trim()
    if (label && label !== safeId) {
      lines.push(`  participant ${safeId} as ${label.replace(/\r?\n+/g, ' ')}`)
    } else {
      lines.push(`  participant ${safeId}`)
    }
  }

  const seqEdges = edges
    .filter(e => {
      const { src, tgt } = readGraphEdgeEndpoints(e)
      return idByNodeId.has(src) && idByNodeId.has(tgt)
    })
    .sort((a, b) => {
      const oa = Number((a.properties as Record<string, unknown> | undefined)?.sequenceOrdinal ?? 0)
      const ob = Number((b.properties as Record<string, unknown> | undefined)?.sequenceOrdinal ?? 0)
      return oa - ob
    })

  for (const e of seqEdges) {
    const { src, tgt } = readGraphEdgeEndpoints(e)
    const from = idByNodeId.get(src)!
    const to = idByNodeId.get(tgt)!
    const props = (e.properties || {}) as Record<string, unknown>
    const kind = String(unwrapGraphCellValue(props.sequenceKind) || '').trim()
    const label = String(unwrapGraphCellValue(props.label) || e.label || '').replace(/\r?\n+/g, ' ').trim()
    if (kind === 'note') {
      lines.push(`  Note over ${from === to ? from : `${from},${to}`}: ${label || 'Note'}`)
      continue
    }
    const arrow = String(unwrapGraphCellValue(props.sequenceArrow) || '->>').trim() || '->>'
    lines.push(`  ${from}${arrow}${to}: ${label || 'message'}`)
  }

  return lines.join('\n')
}

export function serializeGraphToMermaid(
  graphData: GraphData | null | undefined,
  options?: SerializeGraphToMermaidOptions,
): string {
  const existingCode =
    readFrontmatterMermaidCode(graphData) ||
    readFencedOrFrontmatterMermaidFromMarkdown(options?.activeMarkdownText)

  if (options?.preferExistingMermaidSource === true && existingCode.trim()) {
    return existingCode.trim()
  }

  const rawNodes = Array.isArray(graphData?.nodes) ? graphData!.nodes : []
  const rawEdges = Array.isArray(graphData?.edges) ? graphData!.edges : []

  const hasMermaidNodes = rawNodes.some(n => String(n?.type || '') === 'MermaidNode')
  const candidateNodes = rawNodes.filter(n => {
    const t = String(n?.type || '')
    if (!n?.id || DOC_WRAPPER_NODE_TYPES.has(t)) return false
    if (hasMermaidNodes) return t === 'MermaidNode'
    return true
  })

  if (candidateNodes.length === 0) {
    if (existingCode.trim()) return existingCode.trim()
    const fallbackDir = options?.direction || 'LR'
    return `flowchart ${fallbackDir}`
  }

  const isSequence =
    candidateNodes.every(n => Boolean((n.properties as Record<string, unknown> | undefined)?.sequenceParticipant)) &&
    rawEdges.some(e => Boolean((e.properties as Record<string, unknown> | undefined)?.sequenceEventId))
  if (isSequence) {
    return serializeSequenceProjection(candidateNodes, rawEdges)
  }

  const metaRankdir = String(
    (graphData?.metadata as Record<string, unknown> | undefined)?.rankdir ??
    ((graphData?.metadata as Record<string, unknown> | undefined)?.frontmatterFlowSettings as Record<string, unknown> | undefined)?.rankdir ??
    '',
  ).toUpperCase()
  const direction: MermaidFlowDirection =
    options?.direction ||
    (metaRankdir === 'TB' || metaRankdir === 'TD' || metaRankdir === 'LR' || metaRankdir === 'RL' || metaRankdir === 'BT'
      ? (metaRankdir as MermaidFlowDirection)
      : 'LR')

  const usedIds = new Set<string>()
  const mmdIdByNodeId = new Map<string, string>()
  const nodeById = new Map<string, GraphNode>()
  for (const node of candidateNodes) {
    const id = String(node.id)
    nodeById.set(id, node)
    const props = (node.properties || {}) as Record<string, unknown>
    const preferred = String(unwrapGraphCellValue(props.nodeName) || id)
    mmdIdByNodeId.set(id, sanitizeMermaidId(preferred, usedIds, 'node'))
  }

  type SubgraphBucket = { id: string; mmdId: string; label: string; parentId: string | null; memberIds: string[]; childSubgraphs: string[] }
  const subgraphs = new Map<string, SubgraphBucket>()

  for (const sg of readSubgraphs(graphData)) {
    const members = sg.memberNodeIds.filter(id => nodeById.has(id))
    if (members.length === 0 && !sg.parentId) continue
    subgraphs.set(sg.id, {
      id: sg.id,
      mmdId: sanitizeMermaidId(sg.id, usedIds, 'sg'),
      label: sg.label || sg.id,
      parentId: sg.parentId || null,
      memberIds: [...members],
      childSubgraphs: [],
    })
  }

  for (const n of rawNodes) {
    if (String(n?.type || '') !== 'MermaidSubgraph') continue
    const sgId = String(n.id)
    if (subgraphs.has(sgId)) continue
    const props = (n.properties || {}) as Record<string, unknown>
    const rawName = String(unwrapGraphCellValue(props.subgraphName) || n.label || sgId)
    const parentRaw = String(unwrapGraphCellValue(props['visual:parentId']) || '').trim() || null
    subgraphs.set(sgId, {
      id: sgId,
      mmdId: sanitizeMermaidId(rawName, usedIds, 'sg'),
      label: String(n.label || rawName),
      parentId: parentRaw,
      memberIds: [],
      childSubgraphs: [],
    })
  }

  const assignedNodes = new Set<string>()
  for (const bucket of subgraphs.values()) {
    bucket.memberIds = bucket.memberIds.filter(id => {
      if (assignedNodes.has(id)) return false
      assignedNodes.add(id)
      return true
    })
  }

  for (const e of rawEdges) {
    const { src, tgt } = readGraphEdgeEndpoints(e)
    if (String(e.label || '') === 'hasMermaidNode' && subgraphs.has(src) && nodeById.has(tgt) && !assignedNodes.has(tgt)) {
      subgraphs.get(src)!.memberIds.push(tgt)
      assignedNodes.add(tgt)
    } else if (String(e.label || '') === 'hasMermaidSubgraph' && subgraphs.has(src) && subgraphs.has(tgt)) {
      const child = subgraphs.get(tgt)!
      if (!child.parentId) child.parentId = src
    }
  }

  for (const bucket of subgraphs.values()) {
    if (bucket.parentId && subgraphs.has(bucket.parentId) && bucket.parentId !== bucket.id) {
      subgraphs.get(bucket.parentId)!.childSubgraphs.push(bucket.id)
    } else {
      bucket.parentId = null
    }
  }

  const lines: string[] = [`flowchart ${direction}`]
  const emittedSubgraphs = new Set<string>()
  const emitSubgraph = (sgId: string, indent: string) => {
    if (emittedSubgraphs.has(sgId)) return
    emittedSubgraphs.add(sgId)
    const sg = subgraphs.get(sgId)
    if (!sg) return
    if (sg.memberIds.length === 0 && sg.childSubgraphs.length === 0) return
    lines.push(`${indent}subgraph ${sg.mmdId} ["${escapeMermaidQuoted(sg.label)}"]`)
    for (const childSgId of sg.childSubgraphs) emitSubgraph(childSgId, `${indent}  `)
    for (const nodeId of sg.memberIds) {
      const node = nodeById.get(nodeId)
      const mmdId = mmdIdByNodeId.get(nodeId)
      if (!node || !mmdId) continue
      const props = (node.properties || {}) as Record<string, unknown>
      const label = String(unwrapGraphCellValue(props.label) || node.label || nodeId)
      lines.push(`${indent}  ${formatNodeShapeToken(mmdId, label, node)}`)
    }
    lines.push(`${indent}end`)
  }

  for (const sg of subgraphs.values()) {
    if (!sg.parentId) emitSubgraph(sg.id, '  ')
  }

  for (const node of candidateNodes) {
    const nodeId = String(node.id)
    if (assignedNodes.has(nodeId)) continue
    const mmdId = mmdIdByNodeId.get(nodeId)!
    const props = (node.properties || {}) as Record<string, unknown>
    const label = String(unwrapGraphCellValue(props.label) || node.label || nodeId)
    lines.push(`  ${formatNodeShapeToken(mmdId, label, node)}`)
  }

  for (const edge of rawEdges) {
    const rawLabel = String(edge?.label || '').trim()
    if (DOC_STRUCTURAL_EDGE_LABELS.has(rawLabel)) continue
    const { src, tgt } = readGraphEdgeEndpoints(edge)
    const srcMmd = mmdIdByNodeId.get(src)
    const tgtMmd = mmdIdByNodeId.get(tgt)
    if (!srcMmd || !tgtMmd) continue
    const props = (edge.properties || {}) as Record<string, unknown>
    const displayLabel = String(
      unwrapGraphCellValue(props['frontmatter:displayLabel'] ?? props.label ?? '') ||
      (rawLabel === 'pointsTo' || rawLabel === 'flow' || rawLabel === 'next' ? '' : rawLabel),
    ).trim()
    const lineStyle = String(unwrapGraphCellValue(props['flow:lineStyle'] ?? props.lineStyle ?? '')).toLowerCase()
    const arrow = lineStyle === 'dashed' || lineStyle === 'dotted' ? '-.->' : lineStyle === 'thick' ? '==>' : '-->'
    if (displayLabel) {
      lines.push(`  ${srcMmd} ${arrow}|"${escapeEdgeLabel(displayLabel)}"| ${tgtMmd}`)
    } else {
      lines.push(`  ${srcMmd} ${arrow} ${tgtMmd}`)
    }
  }

  if (options?.includeStyles !== false) {
    for (const node of candidateNodes) {
      const mmdId = mmdIdByNodeId.get(String(node.id))
      if (!mmdId) continue
      const props = (node.properties || {}) as Record<string, unknown>
      const fill = String(unwrapGraphCellValue(props['visual:fill']) || '').trim()
      const stroke = String(unwrapGraphCellValue(props['visual:stroke']) || '').trim()
      const color = String(unwrapGraphCellValue(props['visual:color']) || '').trim()
      const parts: string[] = []
      if (fill) parts.push(`fill:${fill}`)
      if (stroke) parts.push(`stroke:${stroke}`)
      if (color) parts.push(`color:${color}`)
      if (parts.length > 0) lines.push(`  style ${mmdId} ${parts.join(',')}`)
    }
  }

  return lines.join('\n')
}

export function resolveMermaidExportText(args: {
  graphData?: GraphData | null
  markdownText?: string | null
  direction?: MermaidFlowDirection
}): string {
  const existing =
    readFrontmatterMermaidCode(args.graphData) ||
    readFencedOrFrontmatterMermaidFromMarkdown(args.markdownText)
  if (existing.trim()) return existing.trim()
  return serializeGraphToMermaid(args.graphData, {
    direction: args.direction,
    activeMarkdownText: args.markdownText,
  })
}
