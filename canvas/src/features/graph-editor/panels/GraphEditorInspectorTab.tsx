import React from 'react'
import { useShallow } from 'zustand/react/shallow'

import { useGraphStore } from '@/hooks/useGraphStore'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import type { GraphData, GraphEdge, GraphNode } from '@/lib/graph/types'
import { isSketchPath, readNodeSketch, type Sketch, type SketchMark } from '@/lib/graph/canvasSketch'
import { readSubgraphs, subgraphGroupId, writeSubgraphs } from '@/lib/graph/subgraphs'
import type { GraphSchema } from '@/lib/graph/schema'
import { readGroupBoundsOverrideSource } from '@/lib/canvas/groupBoundsOverrides'
import { resetGroupBoundsOverrideInStore } from '@/lib/canvas/groupBoundsOverridesStore'
import { TwoColumnEditorGrid } from '@/features/panels/ui/TwoColumnEditorGrid'
import { PanelField, PanelReadOnlyField, PanelSelect, PanelTextInput } from '@/lib/ui/panelFormControls'
import { PanelColorPicker } from '@/lib/ui/PanelColorPicker'

function SketchPartInspector({ node, sketch }: { node: GraphNode; sketch: Sketch }) {
  const [part, setPart] = React.useState(0)
  const index = Math.min(part, sketch.marks.length - 1)
  const mark = sketch.marks[index]
  const update = (change: Partial<SketchMark>) => {
    const store = useGraphStore.getState()
    const current = store.graphData?.nodes.find(n => n.id === node.id)
    const latest = current && readNodeSketch(current)
    if (!current || !latest || !latest.marks[index] || store.canvasAuthoringTurn) return
    const marks = latest.marks.map((m, i) => i === index ? { ...m, ...change } : m)
    store.updateNode(node.id, { properties: { ...current.properties, 'visual:sketch': { ...latest, marks } } })
  }
  return <fieldset className="space-y-2">
    <legend>Drawing</legend>
    <PanelField label="Part"><PanelSelect aria-label="Drawing part" value={String(index)} onValueChange={v => setPart(Number(v))}>
      {sketch.marks.map((_, i) => <option value={i} key={i}>Stroke {i + 1}</option>)}
    </PanelSelect></PanelField>
    <TwoColumnEditorGrid>
      <PanelField label="Ink"><PanelColorPicker aria-label="Stroke color" value={mark.stroke === 'none' ? '#243548' : mark.stroke}
        onValueChange={stroke => update({ stroke })} /></PanelField>
      <PanelField label="Fill"><PanelColorPicker aria-label="Fill color" value={mark.fill === 'none' ? '#ffffff' : mark.fill}
        onValueChange={fill => update({ fill })} /></PanelField>
      <PanelField label="Width"><input type="number" aria-label="Stroke width" min={0} max={16} step={0.5} value={mark.width}
        onChange={event => { const width = event.target.valueAsNumber; if (Number.isFinite(width) && width >= 0 && width <= 16) update({ width }) }} /></PanelField>
    </TwoColumnEditorGrid>
    <PanelField label="Path"><PanelTextInput key={index + mark.d} aria-label="Stroke path" defaultValue={mark.d} maxLength={2048}
      onInput={event => event.currentTarget.setCustomValidity('')}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
      onBlur={event => {
        const field = event.currentTarget
        const d = field.value.trim()
        if (!isSketchPath(d)) {
          field.setCustomValidity('Enter a complete vector path starting with M.')
          field.reportValidity()
        } else if (d !== mark.d) update({ d })
      }} /></PanelField>
  </fieldset>
}

export function GraphEditorInspectorTab() {
  const {
    graphData,
    schema,
    selectedNodeId,
    selectedEdgeId,
    selectedGroupId,
    updateNode,
    updateEdge,
    setGraphDataPreservingLayout,
    addHistory,
  } = useGraphStore(
    useShallow(s => ({
      graphData: s.graphData as GraphData | null,
      schema: s.schema as GraphSchema,
      selectedNodeId: (typeof s.selectedNodeId === 'string' ? s.selectedNodeId : null) as string | null,
      selectedEdgeId: (typeof s.selectedEdgeId === 'string' ? s.selectedEdgeId : null) as string | null,
      selectedGroupId: (typeof s.selectedGroupId === 'string' ? s.selectedGroupId : null) as string | null,
      updateNode: s.updateNode,
      updateEdge: s.updateEdge,
      setGraphDataPreservingLayout: s.setGraphDataPreservingLayout,
      addHistory: s.addHistory,
    })),
  )

  const subgraphs = React.useMemo(() => readSubgraphs(graphData), [graphData])

  const selectedNode: GraphNode | null = React.useMemo(() => {
    if (!graphData || !selectedNodeId) return null
    return (graphData.nodes || []).find(n => String(n.id || '') === selectedNodeId) || null
  }, [graphData, selectedNodeId])

  const selectedEdge: GraphEdge | null = React.useMemo(() => {
    if (!graphData || !selectedEdgeId) return null
    return (graphData.edges || []).find(e => String(e.id || '') === selectedEdgeId) || null
  }, [graphData, selectedEdgeId])

  const selectedSubgraph = React.useMemo(() => {
    if (!graphData || !selectedGroupId) return null
    const match = selectedGroupId.startsWith('subgraph:') ? selectedGroupId.slice('subgraph:'.length) : ''
    if (!match) return null
    return subgraphs.find(sg => sg.id === match) || null
  }, [graphData, selectedGroupId, subgraphs])

  const selectedGroupBoundsOverride = React.useMemo(() => {
    if (!graphData || !schema || !selectedGroupId) return { source: null, bounds: null } as { source: 'node' | 'schema' | null; bounds: unknown }
    const nodes = Array.isArray(graphData.nodes) ? (graphData.nodes as GraphNode[]) : ([] as GraphNode[])
    return readGroupBoundsOverrideSource({ groupId: selectedGroupId, graphNodes: nodes, schema })
  }, [graphData, schema, selectedGroupId])

  const nodeSubgraphId = React.useMemo(() => {
    if (!selectedNodeId) return ''
    const sg = subgraphs.find(s => s.memberNodeIds.includes(selectedNodeId))
    return sg ? sg.id : ''
  }, [selectedNodeId, subgraphs])

  const setNodeSubgraph = React.useCallback(
    (nextId: string) => {
      if (!graphData || !selectedNodeId) return
      const next = subgraphs.map(sg => {
        const has = sg.memberNodeIds.includes(selectedNodeId)
        if (sg.id === nextId) {
          if (has) return sg
          return { ...sg, memberNodeIds: Array.from(new Set([...sg.memberNodeIds, selectedNodeId])).sort((a, b) => a.localeCompare(b)) }
        }
        if (!has) return sg
        return { ...sg, memberNodeIds: sg.memberNodeIds.filter(id => id !== selectedNodeId) }
      })
      const nextData = writeSubgraphs(graphData, next)
      setGraphDataPreservingLayout(nextData)
      addHistory('Move Node to Subgraph')
    },
    [addHistory, graphData, selectedNodeId, setGraphDataPreservingLayout, subgraphs],
  )

  if (!graphData) {
    return <p className={`text-sm ${UI_THEME_TOKENS.text.secondary}`}>Select a node, edge, or subgraph.</p>
  }

  if (selectedNode) {
    const sketch = readNodeSketch(selectedNode)
    return (
      <section className="space-y-3" aria-label="Inspector node">
        <section className={`text-xs font-medium ${UI_THEME_TOKENS.text.secondary}`}>Node</section>
        <section className={`font-mono text-xs ${UI_THEME_TOKENS.text.secondary}`}>{selectedNode.id}</section>
        <PanelField label="Label">
          <PanelTextInput
            className="mt-1 text-sm"
            value={String(selectedNode.label || '')}
            onChange={e => updateNode(selectedNode.id, { label: e.target.value })}
            aria-label="Node label"
          />
        </PanelField>
        <PanelField label="Type">
          <PanelTextInput
            className="mt-1 text-sm"
            value={String(selectedNode.type || '')}
            onChange={e => updateNode(selectedNode.id, { type: e.target.value })}
            aria-label="Node type"
          />
        </PanelField>
        {sketch && !sketch.caption && <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={selectedNode.properties?.['visual:hideLabel'] !== true}
            onChange={e => updateNode(selectedNode.id, { properties: { ...selectedNode.properties, 'visual:hideLabel': !e.target.checked } })} />
          Show label on the canvas
        </label>}
        {sketch && <SketchPartInspector key={selectedNode.id} node={selectedNode} sketch={sketch} />}
        <PanelField label="Subgraph">
          <PanelSelect
            className="mt-1 text-sm"
            value={nodeSubgraphId}
            onValueChange={selectedValueInput => setNodeSubgraph(selectedValueInput)}
            aria-label="Node subgraph"
          >
            <option value="">None</option>
            {subgraphs.map(sg => (
              <option key={sg.id} value={sg.id}>
                {sg.label}
              </option>
            ))}
          </PanelSelect>
        </PanelField>
      </section>
    )
  }

  if (selectedEdge) {
    return (
      <section className="space-y-3" aria-label="Inspector edge">
        <section className={`text-xs font-medium ${UI_THEME_TOKENS.text.secondary}`}>Edge</section>
        <section className={`font-mono text-xs ${UI_THEME_TOKENS.text.secondary}`}>{selectedEdge.id}</section>
        <PanelField label="Label">
          <PanelTextInput
            className="mt-1 text-sm"
            value={String(selectedEdge.label || '')}
            onChange={e => updateEdge(selectedEdge.id, { label: e.target.value })}
            aria-label="Edge label"
          />
        </PanelField>
        <TwoColumnEditorGrid>
          <PanelReadOnlyField label="Source" value={String(selectedEdge.source)} valueClassName="mt-0.5 font-mono" />
          <PanelReadOnlyField label="Target" value={String(selectedEdge.target)} valueClassName="mt-0.5 font-mono" />
        </TwoColumnEditorGrid>
      </section>
    )
  }

  if (selectedSubgraph) {
    return (
      <section className="space-y-3" aria-label="Inspector subgraph">
        <section className={`text-xs font-medium ${UI_THEME_TOKENS.text.secondary}`}>Subgraph</section>
        <section className={`font-mono text-xs ${UI_THEME_TOKENS.text.secondary}`}>{subgraphGroupId(selectedSubgraph.id)}</section>
        <PanelReadOnlyField label="Nodes" value={`${selectedSubgraph.memberNodeIds.length} nodes`} valueClassName="text-sm" />
        {selectedGroupBoundsOverride.source ? (
          <section className="space-y-2" aria-label="Bounds override">
            <section className={`text-xs ${UI_THEME_TOKENS.text.tertiary}`}>Bounds override</section>
            <PanelReadOnlyField label="Source" value={selectedGroupBoundsOverride.source} />
            <button
              type="button"
              className={`w-full rounded-md border px-2 py-1 text-xs ${UI_THEME_TOKENS.input.border} ${UI_THEME_TOKENS.button.text} ${UI_THEME_TOKENS.button.hoverBg}`}
              onClick={() => {
                resetGroupBoundsOverrideInStore(subgraphGroupId(selectedSubgraph.id))
              }}
            >
              Reset bounds to auto
            </button>
          </section>
        ) : null}
      </section>
    )
  }

  if (selectedGroupId) {
    return (
      <section className="space-y-3" aria-label="Inspector group">
        <section className={`text-xs font-medium ${UI_THEME_TOKENS.text.secondary}`}>Group</section>
        <section className={`font-mono text-xs ${UI_THEME_TOKENS.text.secondary}`}>{selectedGroupId}</section>
        {selectedGroupBoundsOverride.source ? (
          <section className="space-y-2" aria-label="Bounds override">
            <section className={`text-xs ${UI_THEME_TOKENS.text.tertiary}`}>Bounds override</section>
            <PanelReadOnlyField label="Source" value={selectedGroupBoundsOverride.source} />
            <button
              type="button"
              className={`w-full rounded-md border px-2 py-1 text-xs ${UI_THEME_TOKENS.input.border} ${UI_THEME_TOKENS.button.text} ${UI_THEME_TOKENS.button.hoverBg}`}
              onClick={() => {
                resetGroupBoundsOverrideInStore(selectedGroupId)
              }}
            >
              Reset bounds to auto
            </button>
          </section>
        ) : (
          <section className={`text-xs ${UI_THEME_TOKENS.text.tertiary}`}>No bounds override set.</section>
        )}
      </section>
    )
  }

  return <p className={`text-sm ${UI_THEME_TOKENS.text.secondary}`}>Select a node, edge, or subgraph.</p>
}
