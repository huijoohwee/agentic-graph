import yaml from 'js-yaml'
import type { GraphData } from '@/lib/graph/types'
import { readSubgraphs } from '@/lib/graph/subgraphs'
import { createUniqueId } from '@/lib/ids'
import { extractYamlFrontmatterBlock } from '@/lib/markdown/frontmatter'
import { upsertTopLevelFrontmatterSectionMarkdownText } from '@/hooks/store/graph-data-slice/graphDataFrontmatterSections'
import { withMarkdownDocumentSourceMetadata } from '@/hooks/store/graph-data-slice/markdownDocumentSourceGraph'
import { builtInParsers } from '@/features/parsers/default'
import type { GraphState } from '@/hooks/store/types'
import { editableFlow, stageFlow, writeFlow, type AuthoringFlow } from './canvasAuthoringFlow'

export type DiagramNodePatch = {
  id?: string
  label: string
  type?: string
  shape?: string
  groupId?: string
  x?: number
  y?: number
}

export type DiagramEdgePatch = {
  id?: string
  source: string
  target: string
  label?: string
  relation?: string
}

export type DiagramSubgraphPatch = {
  id?: string
  label: string
  memberNodeIds: string[]
}

export type CanvasDiagramAuthoringSpec = {
  mode?: 'replace' | 'merge' | 'patch'
  format?: 'flow' | 'mermaid'
  title?: string
  mermaid?: string
  nodes?: DiagramNodePatch[]
  edges?: DiagramEdgePatch[]
  subgraphs?: DiagramSubgraphPatch[]
  removeNodeIds?: string[]
  removeEdgeIds?: string[]
  paths?: string[][]
  offlineFallback?: boolean
}

const MERMAID_FENCE_RE = /```mermaid[^\n]*\r?\n([\s\S]*?)```/i
const SHAPE_BY_NODE_TYPE: Record<string, string> = {
  decision: 'diamond',
  condition: 'diamond',
  gateway: 'diamond',
  database: 'cylinder',
  storage: 'cylinder',
  store: 'cylinder',
  trigger: 'stadium',
  start: 'stadium',
  end: 'stadium',
  actor: 'stadium',
  user: 'stadium',
}

const cleanLabel = (value: unknown, max = 80): string =>
  String(value ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

const slugifyId = (value: string, fallback = 'node'): string => {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return slug || fallback
}

export function detectRequestedMermaidFamily(prompt: string, activeMermaid?: string | null): string | null {
  const text = prompt.trim()
  if (/\b(?:sequence\s+diagram|sequencediagram)\b/i.test(text)) return 'sequenceDiagram'
  if (/\b(?:er\s+diagram|entity[-\s]+relationship\s+diagram|erdiagram)\b/i.test(text)) return 'erDiagram'
  if (/\b(?:class\s+diagram|classdiagram)\b/i.test(text)) return 'classDiagram'
  if (/\b(?:state\s+diagram|statediagram(?:-v2)?)\b/i.test(text)) return 'stateDiagram-v2'
  if (/\b(?:git\s*graph|commit\s+graph)\b/i.test(text)) return 'gitGraph'
  if (/\bgantt(?:\s+chart|\s+diagram|\s+timeline)?\b/i.test(text)) return 'gantt'
  if (/\bmind\s*map\b/i.test(text)) return 'mindmap'
  if (activeMermaid && !/\b(?:flow\s*yaml|frontmatter\s+flow|convert\s+to\s+flow)\b/i.test(text)) {
    const header = activeMermaid.trim().split(/\r?\n/, 1)[0]?.trim() || ''
    if (/^(?:sequenceDiagram|erDiagram|classDiagram|stateDiagram(?:-v2)?|gitGraph|gantt|mindmap)\b/.test(header)) {
      return header.split(/\s+/)[0] || null
    }
  }
  return null
}

export function extractBoundedCanvasDiagramContext(state: GraphState): string | null {
  const docText = String(state.markdownDocumentText || '')
  const mermaidMatch = MERMAID_FENCE_RE.exec(docText)
  if (mermaidMatch?.[1]?.trim()) {
    const snippet = mermaidMatch[1].trim().slice(0, 3_600)
    return `Current active Mermaid diagram:\n\`\`\`mermaid\n${snippet}\n\`\`\``
  }
  const graph = state.graphData
  if (!graph?.nodes?.length) return null
  const nodes = graph.nodes.slice(0, 48).map(node => ({
    id: node.id,
    label: cleanLabel(node.label || node.id, 80),
    type: cleanLabel(node.type || 'Concept', 32),
  }))
  const edges = (graph.edges || []).slice(0, 64).map(edge => ({
    id: edge.id,
    source: String(edge.source || ''),
    target: String(edge.target || ''),
    label: cleanLabel(edge.label || '', 48),
  }))
  const subgraphs = readSubgraphs(graph).slice(0, 12).map(group => ({
    id: group.id,
    label: cleanLabel(group.label || group.id, 64),
    memberNodeIds: group.memberNodeIds.slice(0, 32),
  }))
  return `Current active canvas graph (preserve existing node/edge/subgraph IDs when refining):\n${JSON.stringify({ nodes, edges, subgraphs })}`
}

const stripThinkingAndFences = (raw: string): string => {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const jsonFence = /```(?:json)?\s*([\s\S]*?)```/i.exec(withoutThink)
  if (jsonFence?.[1]?.trim().startsWith('{')) return jsonFence[1].trim()
  const firstBrace = withoutThink.indexOf('{')
  const lastBrace = withoutThink.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) return withoutThink.slice(firstBrace, lastBrace + 1)
  return withoutThink
}

export function parseProviderDiagramSpec(rawText: string): CanvasDiagramAuthoringSpec {
  const trimmed = String(rawText || '').trim()
  if (!trimmed) throw new Error('The provider returned no diagram content. Try rephrasing the request.')
  const mermaidFence = MERMAID_FENCE_RE.exec(trimmed)
  if (mermaidFence?.[1]?.trim() && !trimmed.trimStart().startsWith('{')) {
    return { mode: 'replace', format: 'mermaid', mermaid: mermaidFence[1].trim() }
  }
  const candidate = stripThinkingAndFences(trimmed)
  let parsed: unknown = null
  try {
    parsed = JSON.parse(candidate)
  } catch {
    try {
      const yamlBlock = extractYamlFrontmatterBlock(trimmed)
      parsed = yaml.load(yamlBlock ? yamlBlock.yamlText : candidate)
    } catch {
      throw new Error('The provider returned an invalid diagram. Retry or enter connected steps directly.')
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The provider returned an invalid diagram. Retry or enter connected steps directly.')
  }
  const record = parsed as Record<string, unknown>
  const nestedFlow = record.flow && typeof record.flow === 'object' && !Array.isArray(record.flow)
    ? (record.flow as Record<string, unknown>)
    : null
  const source = nestedFlow ? { ...record, ...nestedFlow } : record
  const mode = source.mode === 'replace' || source.mode === 'merge' || source.mode === 'patch' ? source.mode : undefined
  const mermaid = typeof source.mermaid === 'string' ? source.mermaid.replace(/^```mermaid[^\n]*\r?\n|```$/gi, '').trim() : ''
  if (source.format === 'mermaid' || mermaid) {
    if (!mermaid) throw new Error('Mermaid diagram payload was empty.')
    return { mode: mode ?? 'replace', format: 'mermaid', title: cleanLabel(source.title, 80) || undefined, mermaid }
  }
  const rawPaths = Array.isArray(source.paths) ? source.paths : null
  const paths = rawPaths
    ? rawPaths
      .filter((p): p is unknown[] => Array.isArray(p) && p.length >= 2 && p.length <= 32)
      .slice(0, 32)
      .map(p => p.map(item => cleanLabel(item, 80)).filter(Boolean))
      .filter(p => p.length >= 2)
    : undefined
  const nodes = Array.isArray(source.nodes)
    ? source.nodes.slice(0, 48).flatMap((item): DiagramNodePatch[] => {
        if (!item || typeof item !== 'object') return []
        const row = item as Record<string, unknown>
        const label = cleanLabel(row.label ?? row.title ?? row.name ?? row.id, 80)
        const id = cleanLabel(row.id, 64) || undefined
        if (!label && !id) return []
        return [{
          id,
          label: label || id!,
          type: cleanLabel(row.type, 32) || undefined,
          shape: cleanLabel(row.shape, 24) || undefined,
          groupId: cleanLabel(row.groupId ?? row.subgraphId, 64) || undefined,
          x: typeof row.x === 'number' && Number.isFinite(row.x) ? row.x : undefined,
          y: typeof row.y === 'number' && Number.isFinite(row.y) ? row.y : undefined,
        }]
      })
    : undefined
  const edges = Array.isArray(source.edges)
    ? source.edges.slice(0, 96).flatMap((item): DiagramEdgePatch[] => {
        if (!item || typeof item !== 'object') return []
        const row = item as Record<string, unknown>
        const src = cleanLabel(row.source ?? row.from, 80)
        const dst = cleanLabel(row.target ?? row.to, 80)
        if (!src || !dst) return []
        return [{
          id: cleanLabel(row.id, 64) || undefined,
          source: src,
          target: dst,
          label: row.label !== undefined ? cleanLabel(row.label, 64) : undefined,
          relation: cleanLabel(row.relation, 48) || undefined,
        }]
      })
    : undefined
  const subgraphs = Array.isArray(source.subgraphs)
    ? source.subgraphs.slice(0, 16).flatMap((item): DiagramSubgraphPatch[] => {
        if (!item || typeof item !== 'object') return []
        const row = item as Record<string, unknown>
        const rawMembers = Array.isArray(row.memberNodeIds) ? row.memberNodeIds : Array.isArray(row.nodeIds) ? row.nodeIds : []
        const members = rawMembers.map(m => cleanLabel(m, 80)).filter(Boolean)
        const label = cleanLabel(row.label ?? row.title ?? row.id, 80)
        if (!label || !members.length) return []
        return [{ id: cleanLabel(row.id, 64) || undefined, label, memberNodeIds: members }]
      })
    : undefined
  const removeNodeIds = Array.isArray(source.removeNodeIds)
    ? source.removeNodeIds.map(id => cleanLabel(id, 80)).filter(Boolean)
    : undefined
  const removeEdgeIds = Array.isArray(source.removeEdgeIds)
    ? source.removeEdgeIds.map(id => cleanLabel(id, 80)).filter(Boolean)
    : undefined

  if (!nodes?.length && !edges?.length && !paths?.length && !removeNodeIds?.length && !removeEdgeIds?.length) {
    throw new Error('The provider returned an invalid diagram. Retry or enter connected steps directly.')
  }
  return {
    mode,
    format: 'flow',
    title: cleanLabel(source.title, 80) || undefined,
    nodes,
    edges,
    subgraphs,
    removeNodeIds,
    removeEdgeIds,
    paths,
  }
}

export function buildOfflineFallbackDiagramSpec(prompt: string, state: GraphState): CanvasDiagramAuthoringSpec {
  const mermaidFamily = detectRequestedMermaidFamily(prompt)
  const stripped = prompt
    .trim()
    .replace(/^\/canvas\.project(?:\s+[@#][\w.-]+)+\s*/i, '')
    .replace(/^(?:please\s+)?(?:sketch|draw|diagram|create|generate|build|make|design|draft|visualize|render)\b(?:\s+(?:a|an|the))?(?:\s+[\w-]+){0,2}?\s+(?:of|for|showing|about|with)?\s*/i, '')
    .replace(/[.!?]+$/, '')
    .trim()
  if (mermaidFamily === 'sequenceDiagram') {
    const topic = cleanLabel(stripped || 'Request flow', 48)
    return {
      mode: 'replace',
      format: 'mermaid',
      title: topic,
      mermaid: `sequenceDiagram\n  participant User\n  participant Service\n  participant Store\n  User->>Service: ${topic}\n  Service->>Store: Validate & persist\n  Store-->>Service: Confirmed\n  Service-->>User: Response`,
      offlineFallback: true,
    }
  }
  const hasExisting = Boolean(state.graphData?.nodes?.length)
  const addMatch = /^(?:please\s+)?(?:add|insert|append)\s+(?:a\s+|an\s+)?(?:node|step|stage|service)?\s*["']?([^"'\n,.;]{2,48})["']?(?:\s+(?:after|from|connected\s+to)\s+["']?([^"'\n,.;]{2,48})["']?)?/i.exec(prompt.trim())
  if (hasExisting && addMatch?.[1]) {
    const newLabel = cleanLabel(addMatch[1], 64)
    const anchor = addMatch[2] ? cleanLabel(addMatch[2], 64) : cleanLabel(state.graphData!.nodes.at(-1)?.label || state.graphData!.nodes.at(-1)?.id, 64)
    return {
      mode: 'patch',
      format: 'flow',
      nodes: [{ label: newLabel, type: 'Process' }],
      edges: anchor ? [{ source: anchor, target: newLabel, label: 'next' }] : [],
      offlineFallback: true,
    }
  }
  const clauses = stripped
    .split(/\s*(?:,|;|->|→|\bthen\b|\band\s+then\b|\bfollowed\s+by\b)\s*/i)
    .map(part => cleanLabel(part, 56))
    .filter(Boolean)
  const steps = clauses.length >= 2
    ? clauses.slice(0, 8)
    : ['Trigger: ' + cleanLabel(stripped || 'Start', 40), 'Process & Validate', 'Complete & Deliver']
  return {
    mode: hasExisting ? 'merge' : 'replace',
    format: 'flow',
    title: cleanLabel(stripped || 'Diagram', 64),
    paths: [steps],
    offlineFallback: true,
  }
}

function stageMermaidAuthoringSpec(state: GraphState, spec: CanvasDiagramAuthoringSpec) {
  const title = spec.title || 'Mermaid Diagram'
  const block = `\`\`\`mermaid\n${spec.mermaid!.trim()}\n\`\`\``
  const current = String(state.markdownDocumentText || '')
  let nextText: string
  if (current.trim() && MERMAID_FENCE_RE.test(current) && spec.mode !== 'merge') {
    nextText = current.replace(MERMAID_FENCE_RE, block)
  } else if (current.trim() && spec.mode === 'merge') {
    nextText = `${current.trimEnd()}\n\n${block}\n`
  } else {
    const header = yaml.dump({
      title,
      kgCanvasSurfaceMode: '2d',
      kgCanvasRenderMode: '2d',
    }, { noRefs: true, lineWidth: -1 })
    nextText = `---\n${header}---\n\n# ${title}\n\n${block}\n`
  }
  const docName = state.markdownDocumentName || 'Canvas.md'
  const mdParser = builtInParsers.find(p => p.id === 'markdown') ?? builtInParsers[0]!
  const parsed = mdParser.parse(docName, nextText)
  const graph: GraphData = state.markdownDocumentName
    ? withMarkdownDocumentSourceMetadata(parsed.graphData, state.markdownDocumentName, null)
    : parsed.graphData
  const historyLabel = `${spec.mode === 'patch' ? 'Updated' : 'Authored'} Mermaid diagram (${graph.nodes.length} nodes, ${graph.edges.length} edges)${spec.offlineFallback ? ' · local fallback' : ''}`
  return { text: nextText, graph, historyLabel }
}

export function stageDiagramAuthoringSpec(state: GraphState, spec: CanvasDiagramAuthoringSpec) {
  if (spec.format === 'mermaid' && spec.mermaid) {
    return stageMermaidAuthoringSpec(state, spec)
  }
  const existing = editableFlow(state)
  const isReplace = spec.mode === 'replace' || !existing.nodes.length
  const baseNodes = isReplace ? [] : existing.nodes.map(row => ({ ...row }))
  const baseEdges = isReplace ? [] : existing.edges.map(row => ({ ...row }))
  const baseSubgraphs = isReplace ? [] : (existing.subgraphs ?? []).map(row => ({ ...row }))

  const resolveExistingNodeId = (ref: string): string | null => {
    const needle = ref.trim().toLowerCase()
    const byId = baseNodes.find(n => String(n.id || '').trim().toLowerCase() === needle)
    if (byId) return String(byId.id)
    const byLabel = baseNodes.find(n => String(n.label || '').trim().toLowerCase() === needle)
    return byLabel ? String(byLabel.id) : null
  }

  if (spec.removeNodeIds?.length) {
    const doomed = new Set<string>()
    for (const raw of spec.removeNodeIds) {
      const resolved = resolveExistingNodeId(raw) ?? raw.trim()
      if (resolved) doomed.add(resolved)
    }
    for (let i = baseNodes.length - 1; i >= 0; i--) {
      if (doomed.has(String(baseNodes[i]?.id || ''))) baseNodes.splice(i, 1)
    }
    for (let i = baseEdges.length - 1; i >= 0; i--) {
      const e = baseEdges[i]!
      if (doomed.has(String(e.source || '')) || doomed.has(String(e.target || ''))) baseEdges.splice(i, 1)
    }
    for (let i = baseSubgraphs.length - 1; i >= 0; i--) {
      const sg = baseSubgraphs[i]!
      const members = Array.isArray(sg.memberNodeIds) ? sg.memberNodeIds.filter(m => !doomed.has(String(m))) : []
      if (!members.length) baseSubgraphs.splice(i, 1)
      else sg.memberNodeIds = members
    }
  }
  if (spec.removeEdgeIds?.length) {
    const doomedEdges = new Set(spec.removeEdgeIds.map(id => id.trim()))
    for (let i = baseEdges.length - 1; i >= 0; i--) {
      if (doomedEdges.has(String(baseEdges[i]?.id || ''))) baseEdges.splice(i, 1)
    }
  }

  const usedIds = new Set<string>([
    ...baseNodes.map(n => String(n.id || '')),
    ...baseEdges.map(e => String(e.id || '')),
    ...baseSubgraphs.map(g => String(g.id || '')),
  ].filter(Boolean))
  const mintId = (prefix: string) => {
    const next = createUniqueId(prefix, usedIds)
    usedIds.add(next)
    return next
  }

  const unchangedNodeIds = new Set(baseNodes.map(n => String(n.id || '')).filter(Boolean))
  const yBase = baseNodes.length
    ? baseNodes.reduce((max, n) => {
        const pos = n.position && typeof n.position === 'object' ? (n.position as { y?: unknown }).y : undefined
        return Math.max(max, typeof pos === 'number' && Number.isFinite(pos) ? pos : 0)
      }, 0) + (spec.mode === 'merge' ? 180 : 130)
    : 0
  let addedNodeCount = 0
  const aliasToNodeId = new Map<string, string>()
  for (const n of baseNodes) {
    const id = String(n.id || '')
    const label = String(n.label || '')
    if (id) aliasToNodeId.set(id.toLowerCase(), id)
    if (label) aliasToNodeId.set(label.toLowerCase(), id)
  }

  const upsertNode = (patch: DiagramNodePatch): string => {
    const matchedId = (patch.id && aliasToNodeId.get(patch.id.toLowerCase()))
      || (spec.mode !== 'merge' ? aliasToNodeId.get(patch.label.toLowerCase()) : undefined)
    if (matchedId) {
      const target = baseNodes.find(n => String(n.id) === matchedId)
      if (target) {
        if (patch.label) target.label = patch.label
        if (patch.type) target.type = patch.type
        if (patch.shape) {
          target.properties = { ...(target.properties as Record<string, unknown> | undefined), 'visual:shape': patch.shape }
        }
        unchangedNodeIds.delete(matchedId)
        aliasToNodeId.set(patch.label.toLowerCase(), matchedId)
        return matchedId
      }
    }
    const desiredId = patch.id && !usedIds.has(patch.id) ? patch.id : mintId(`node-${slugifyId(patch.label)}-`)
    usedIds.add(desiredId)
    const idx = addedNodeCount++
    const inferredShape = patch.shape || SHAPE_BY_NODE_TYPE[(patch.type || '').toLowerCase()] || 'rect'
    baseNodes.push({
      id: desiredId,
      label: patch.label,
      type: patch.type || 'Concept',
      position: {
        x: patch.x ?? (idx % 4) * 210,
        y: patch.y ?? (yBase + Math.floor(idx / 4) * 130),
      },
      properties: { 'visual:shape': inferredShape, 'visual:width': 164, 'visual:height': 58 },
    })
    if (patch.id) aliasToNodeId.set(patch.id.toLowerCase(), desiredId)
    aliasToNodeId.set(patch.label.toLowerCase(), desiredId)
    return desiredId
  }

  const groupMembers = new Map<string, { label: string; members: Set<string> }>()
  for (const nodePatch of spec.nodes ?? []) {
    const nodeId = upsertNode(nodePatch)
    if (nodePatch.groupId) {
      const bucket = groupMembers.get(nodePatch.groupId) ?? { label: nodePatch.groupId, members: new Set<string>() }
      bucket.members.add(nodeId)
      groupMembers.set(nodePatch.groupId, bucket)
    }
  }

  for (const chain of spec.paths ?? []) {
    let prev = ''
    for (const stepLabel of chain) {
      const nodeId = upsertNode({ label: stepLabel })
      if (prev && !baseEdges.some(e => e.source === prev && e.target === nodeId)) {
        baseEdges.push({ id: mintId('edge-'), source: prev, target: nodeId, label: 'next' })
      }
      prev = nodeId
    }
  }

  for (const edgePatch of spec.edges ?? []) {
    const srcId = aliasToNodeId.get(edgePatch.source.toLowerCase()) ?? upsertNode({ label: edgePatch.source })
    const dstId = aliasToNodeId.get(edgePatch.target.toLowerCase()) ?? upsertNode({ label: edgePatch.target })
    const existingEdge = baseEdges.find(e =>
      (edgePatch.id && String(e.id) === edgePatch.id) || (e.source === srcId && e.target === dstId),
    )
    if (existingEdge) {
      if (edgePatch.label !== undefined) existingEdge.label = edgePatch.label
      if (edgePatch.relation) existingEdge.relation = edgePatch.relation
    } else {
      const edgeId = edgePatch.id && !usedIds.has(edgePatch.id) ? edgePatch.id : mintId('edge-')
      usedIds.add(edgeId)
      baseEdges.push({
        id: edgeId,
        source: srcId,
        target: dstId,
        label: edgePatch.label ?? 'flows to',
        ...(edgePatch.relation ? { relation: edgePatch.relation } : {}),
      })
    }
  }

  for (const sg of spec.subgraphs ?? []) {
    const resolvedMembers = sg.memberNodeIds
      .map(ref => aliasToNodeId.get(ref.toLowerCase()))
      .filter((id): id is string => Boolean(id))
    if (!resolvedMembers.length) continue
    const existingSg = baseSubgraphs.find(g =>
      (sg.id && String(g.id) === sg.id) || String(g.label || '').toLowerCase() === sg.label.toLowerCase(),
    )
    if (existingSg) {
      existingSg.label = sg.label
      existingSg.memberNodeIds = Array.from(new Set([...(existingSg.memberNodeIds as string[] || []), ...resolvedMembers]))
    } else {
      const sgId = sg.id && !usedIds.has(sg.id) ? sg.id : mintId('group-')
      usedIds.add(sgId)
      baseSubgraphs.push({ id: sgId, label: sg.label, memberNodeIds: Array.from(new Set(resolvedMembers)) })
    }
  }
  for (const [groupKey, bucket] of groupMembers.entries()) {
    if (baseSubgraphs.some(g => String(g.id) === groupKey || String(g.label).toLowerCase() === groupKey.toLowerCase())) continue
    baseSubgraphs.push({ id: mintId('group-'), label: bucket.label, memberNodeIds: Array.from(bucket.members) })
  }

  const nextFlow: AuthoringFlow = {
    nodes: baseNodes,
    edges: baseEdges,
    ...(baseSubgraphs.length ? { subgraphs: baseSubgraphs } : {}),
  }
  const viewDefaults = {
    kgCanvasSurfaceMode: '2d',
    kgCanvasRenderMode: '2d',
    kgCanvas2dRenderer: 'd3',
    kgFrontmatterModeEnabled: true,
  }
  const title = spec.title || 'Diagram'
  let staged: { text: string; graph: GraphData }
  if (!state.markdownDocumentText?.trim()) {
    const freshText = '---\n' + yaml.dump({ title, ...viewDefaults, flow: nextFlow }, { noRefs: true, lineWidth: -1 }) + `---\n\n# ${title}\n`
    staged = stageFlow(state.markdownDocumentName, freshText)
  } else {
    let baseText = state.markdownDocumentText
    for (const [k, v] of Object.entries(viewDefaults)) {
      baseText = upsertTopLevelFrontmatterSectionMarkdownText({ rawText: baseText, sectionKey: k, sectionValue: v })
    }
    staged = writeFlow({ ...state, markdownDocumentText: baseText }, nextFlow, unchangedNodeIds)
  }
  const verb = isReplace ? 'Authored' : spec.mode === 'patch' ? 'Updated' : 'Merged'
  const historyLabel = `${verb} diagram (${staged.graph.nodes.length} nodes, ${staged.graph.edges.length} edges)${spec.offlineFallback ? ' · local fallback' : ''}`
  return { ...staged, historyLabel }
}
