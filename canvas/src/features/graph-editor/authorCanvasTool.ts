import yaml from 'js-yaml'
import { useGraphStore } from '@/hooks/useGraphStore'
import type { GraphState } from '@/hooks/store/types'
import { upsertTopLevelFrontmatterSectionMarkdownText } from '@/hooks/store/graph-data-slice/graphDataFrontmatterSections'
import { extractYamlFrontmatterBlock } from '@/lib/markdown/frontmatter'
import { isFrontmatterFlowGraph } from '@/lib/graph/frontmatterMode'
import { createStroke, readNodeSketch, sketchProperties, type SketchPen, type SketchPoint } from '@/lib/graph/canvasSketch'
import { unwrapGraphCellValue } from '@/lib/graph/nodeProperties'
import type { GraphNode } from '@/lib/graph/types'
import { disableAutoZoomModesForUserGesture } from '@/lib/canvas/auto-zoom-modes'
import { createUniqueId } from '@/lib/ids'
import { createSubgraph } from '@/lib/graph/subgraphs'
import { finalizeEdgeAuthoring } from '@/features/edge-creation/authoring'
import { isWorkspaceCameraInitializationBlocked } from '@/features/workspace-table/workspaceTableSsot'
import { validateNodeProperties } from '@/features/schema/validation'
import { runCanvasAuthoringTurn } from './canvasAuthoringTurn'
import { editableFlow, writeFlow, type AuthoringFlow } from './canvasAuthoringFlow'
import { isShapeKind, isTextSketch, noteMark, restyleMarks, shapeMark, textColor, textMark, type ShapeKind, type SketchStyle } from './canvasSketchFigures'

type Frame = { x: number; y: number; width: number; height: number }
export type ToolIntent = { tool: 'node'; x: number; y: number }
  | { tool: 'stroke'; points: SketchPoint[]; pen: SketchPen; opacity?: number }
  | { tool: ShapeKind | 'text' | 'note'; frame: Frame; style: SketchStyle }
  | { tool: 'erase'; ids: string[] }
  | { tool: 'duplicate'; ids: string[] }
  | { tool: 'restyle'; ids: string[]; change: Partial<SketchStyle> }
  | { tool: 'move'; id: string; x: number; y: number }
  | { tool: 'edge'; source: string; target: string }
  | { tool: 'subgraph'; members: string[] }

const names = { erase: 'Erase figures', duplicate: 'Duplicate figures', restyle: 'Restyle figures', move: 'Move figure' } as const
const rowId = (row: Record<string, unknown>, key = 'id') => String(unwrapGraphCellValue(row[key]) ?? '')
// A page background is part of the drawing's paper, not a figure to erase or restyle.
export const isSketchFigure = (node: GraphNode) => !!readNodeSketch(node) && node.properties?.['visual:sketchBackground'] !== true
const withOpacity = (opacity: number | undefined) => opacity === undefined || opacity >= 1 ? {} : { 'visual:opacity': opacity }

// Property edits store each value as a typed cell beside the row's own fields. Fold a figure's cells back into
// plain properties. This keeps one copy of the drawing, and keeps a dense document within the authoring limit.
const rowFields = new Set(['id', 'label', 'type', 'position', 'properties'])
export function foldSketchCells(text: string) {
  if (!/visual:sketch["']?: \{key:/.test(text)) return text
  const block = extractYamlFrontmatterBlock(text)
  const flow = block && (yaml.load(block.yamlText) as { flow?: { nodes?: unknown } } | undefined)?.flow
  if (!flow || !Array.isArray(flow.nodes)) return text
  const nodes = flow.nodes.map((row: Record<string, unknown>) => {
    if (!row || !('visual:sketch' in row)) return row
    const cells = Object.entries(row).map(([key, value]) => [key, unwrapGraphCellValue(value)] as const)
    return { ...Object.fromEntries(cells.filter(([key]) => rowFields.has(key))),
      properties: { ...Object.fromEntries(cells.filter(([key]) => !rowFields.has(key))), ...unwrapGraphCellValue(row.properties) as object } }
  })
  return upsertTopLevelFrontmatterSectionMarkdownText({ rawText: text, sectionKey: 'flow', sectionValue: { ...flow, nodes } })
}

function drawnNode(tool: ShapeKind | 'text' | 'note', { x, y, width, height }: Frame, style: SketchStyle) {
  const position = { x, y }, label = tool.charAt(0).toUpperCase() + tool.slice(1)
  const mark = isShapeKind(tool) ? shapeMark(tool, style) : tool === 'text' ? textMark(style) : noteMark(style.color)
  return { type: 'Sketch', label, position, properties: { ...sketchProperties({ caption: false, marks: [mark] }, width, height),
    'visual:hideLabel': isShapeKind(tool), ...(tool === 'text' ? { 'visual:labelColor': textColor(mark) } : {}), ...withOpacity(style.opacity) } }
}

export async function authorCanvasTool(intent: ToolIntent) {
  const state = useGraphStore.getState()
  if (state.canvasAuthoringTurn || isWorkspaceCameraInitializationBlocked(state)) throw new Error('Canvas is read-only.')
  // Editing by hand ends Fit to screen, as panning does. Otherwise every edit would refit the view.
  disableAutoZoomModesForUserGesture(state)
  const data = state.graphData ?? { type: 'Graph', nodes: [], edges: [] }
  const sourceOwned = state.workspaceViewMode === 'editor' || isFrontmatterFlowGraph(data) || !data.nodes.length
  const edit = (change: (flow: AuthoringFlow) => AuthoringFlow) => runCanvasAuthoringTurn(state, new AbortController(),
    intent.tool in names ? names[intent.tool as keyof typeof names] : 'Add canvas ' + intent.tool,
    async (initial: GraphState) => {
      const plain = { ...initial, markdownDocumentText: foldSketchCells(initial.markdownDocumentText ?? '') }
      return writeFlow(plain, change(editableFlow(plain)))
    })
  const used = new Set(data.nodes.map(n => n.id))
  if (intent.tool === 'stroke') {
    const stroke = createStroke(intent.points, intent.pen, true)
    const id = createUniqueId('sketch-stroke-', used)
    await edit(flow => ({ ...flow, nodes: [...flow.nodes, { ...stroke, id, properties: { ...stroke.properties, ...withOpacity(intent.opacity) } }] }))
    return id
  }
  if (intent.tool === 'move') {
    const { id, x, y } = intent, node = data.nodes.find(n => n.id === id)
    if (!node || Math.hypot((node.x ?? 0) - x, (node.y ?? 0) - y) < .5) return
    await edit(flow => ({ ...flow, nodes: flow.nodes.map(row => rowId(row) === id ? { ...row, position: { x, y } } : row) }))
    return id
  }
  if (intent.tool === 'erase' || intent.tool === 'duplicate' || intent.tool === 'restyle') {
    const figures = new Map(data.nodes.filter(n => intent.ids.includes(n.id) && isSketchFigure(n)).map(n => [n.id, n]))
    if (!figures.size) throw new Error('Select a drawn figure first.')
    if (intent.tool === 'erase') {
      // A document flow needs at least one node. The store owns clearing the last one.
      if (figures.size === data.nodes.length) { for (const id of figures.keys()) state.removeNode(id); return }
      await edit(flow => {
        const groups = flow.subgraphs?.map(group => ({ ...group,
          memberNodeIds: (group.memberNodeIds as unknown[]).filter(id => !figures.has(String(unwrapGraphCellValue(id)))) })).filter(group => group.memberNodeIds.length)
        return { ...flow, nodes: flow.nodes.filter(row => !figures.has(rowId(row))),
          edges: flow.edges.filter(row => !figures.has(rowId(row, 'source')) && !figures.has(rowId(row, 'target'))),
          ...(flow.subgraphs ? { subgraphs: groups } : {}) }
      })
      return
    }
    if (intent.tool === 'restyle') {
      const { change } = intent
      await edit(flow => ({ ...flow, nodes: flow.nodes.map(row => {
        const node = figures.get(rowId(row))
        if (!node) return row
        const sketch = readNodeSketch(node)!, marks = restyleMarks(sketch.marks, change)
        return { ...row, properties: { ...node.properties, ...row.properties as object, 'visual:sketch': { ...sketch, marks },
          ...(isTextSketch(sketch) ? { 'visual:labelColor': textColor(marks[0]) } : {}),
          ...(change.opacity === undefined ? {} : { 'visual:opacity': change.opacity }) } }
      }) }))
      return
    }
    const copies = new Map<string, string>()
    for (const id of figures.keys()) {
      const copy = createUniqueId('sketch-copy-', used)
      used.add(copy)
      copies.set(id, copy)
    }
    const usedEdges = new Set(data.edges.map(e => e.id))
    await edit(flow => ({ ...flow,
      nodes: [...flow.nodes, ...flow.nodes.flatMap(row => {
        const node = figures.get(rowId(row))
        return node ? [{ ...row, id: copies.get(node.id)!, position: { x: (node.x ?? 0) + 24, y: (node.y ?? 0) + 24 } }] : []
      })],
      edges: [...flow.edges, ...flow.edges.flatMap(row => {
        const source = copies.get(rowId(row, 'source')), target = copies.get(rowId(row, 'target'))
        if (!source || !target) return []
        const id = createUniqueId('sketch-copy-link-', usedEdges)
        usedEdges.add(id)
        return [{ ...row, id, source, target }]
      })] }))
    return [...copies.values()]
  }
  if (intent.tool === 'node') {
    const id = createUniqueId('node', used)
    const node = { id, type: 'Concept', label: 'Node ' + (data.nodes.length + 1), x: intent.x, y: intent.y,
      properties: { ...state.schema.templates?.node?.Concept } }
    if (!validateNodeProperties(state.schema, id, node, data)) throw new Error('A required node property is missing.')
    if (!sourceOwned) return state.addNode(node)
    return edit(flow => ({ ...flow, nodes: [...flow.nodes, { id, label: node.label, type: node.type, properties: node.properties, position: { x: node.x, y: node.y } }] }))
  }
  if (intent.tool === 'edge') {
    if (![intent.source, intent.target].every(id => data.nodes.some(node => node.id === id))) throw new Error('Choose two current nodes.')
    const result = finalizeEdgeAuthoring({ mode: 'create', data, schema: state.schema, label: 'linksTo', selectedEdgeId: null,
      from: { nodeId: intent.source, portKey: null }, to: { nodeId: intent.target, portKey: null } })
    if (result.kind !== 'create') throw new Error(result.kind === 'select-existing' ? 'This edge already exists.' : 'The schema rejected this edge.')
    if (!sourceOwned) return state.addEdge(result.edge)
    return edit(flow => ({ ...flow, edges: [...flow.edges, { ...result.edge }] }))
  }
  if (intent.tool === 'subgraph') {
    const members = intent.members.filter(id => data.nodes.some(node => node.id === id))
    if (!members.length) throw new Error('Select a node to group.')
    if (!sourceOwned) {
      const result = state.createUserSubgraph({ memberNodeIds: members })
      if ('message' in result) throw new Error(result.message)
      return
    }
    const { subgraph } = createSubgraph(data, { nodeIds: members, autoBounds: true })
    return edit(flow => ({ ...flow, subgraphs: [...flow.subgraphs ?? [], { ...subgraph }] }))
  }
  const id = createUniqueId('sketch-' + intent.tool + '-', used)
  const node = drawnNode(intent.tool, intent.frame, intent.style)
  await edit(flow => ({ ...flow, nodes: [...flow.nodes, { ...node, id }] }))
  return id
}
