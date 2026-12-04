import assert from 'node:assert/strict'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useGeospatialPoiPreviewRuntime } from '@/components/StoryboardWidgetCanvas/runtime/useGeospatialPoiPreviewRuntime'
import {
  buildGrabMapsPoiRichMediaPreviewPayload,
  GEOSPATIAL_POI_PREVIEW_NODE_ID,
  GRABMAPS_POI_RICH_MEDIA_PREVIEW_EVENT,
  type GrabMapsPoiRichMediaPreviewPayload,
} from '@/features/geospatial/grabMapsPoiRichMedia'
import { useGeospatialPoiPreviewNode } from '@/features/geospatial/useGeospatialPoiPreviewNode'
import type { GraphData, GraphNode } from '@/lib/graph/types'
import { buildRichMediaPanelNode, isRichMediaPanelNode } from '@/lib/render/richMediaPanelNode'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { readUtf8 } from './geospatialHostIntegrationTestUtils'

export const testGeospatialPoiPreviewUsesTransientExistingPanelRuntime = () => {
  const componentSource = (name: string) =>
    readUtf8(path.resolve(process.cwd(), 'src', 'components', name))
  const overlay = componentSource('CanvasViewportGeospatialOverlay.tsx')
  const start = overlay.indexOf('const renderPoiInRichMediaPanel =')
  const end = overlay.indexOf('const selectGameModeGeoActor =', start)
  assert.ok(start >= 0 && end > start, 'The Canvas POI handoff must be present')
  const callback = overlay.slice(start, end)
  assert.match(callback, /buildGrabMapsPoiRichMediaPreviewPayload\(/)
  assert.match(callback, /publishGrabMapsPoiRichMediaPreview\(payload\)/)
  assert.doesNotMatch(callback, /\b(?:addNode|updateNode|updateOpenWidgetNodeIds)\s*\(/,
    'Opening a preview must leave authored graph and widget state untouched')
  assert.match(componentSource('CanvasViewport.tsx'), /<GeospatialStoryboardWidgetPanels\b/)
  assert.match(componentSource('GeospatialStoryboardWidgetPanels.tsx'), /geospatialPoiPreviewNode=\{previewNode\}/)
  assert.match(componentSource('StoryboardWidgetCanvas.runtime.tsx'), /useGeospatialPoiPreviewRuntime\(\{/)

  const existing = buildRichMediaPanelNode({ id: 'existing-panel' })
  const authored: GraphData = { type: 'Graph', nodes: [existing], edges: [] }
  const collision: GraphNode = {
    id: GEOSPATIAL_POI_PREVIEW_NODE_ID, type: 'note', label: 'Ordinary authored node', properties: {},
  }
  const withoutPanel: GraphData = { ...authored, nodes: [collision] }
  const before = structuredClone({ authored, withoutPanel })
  const storedOpenWidgetNodeIds = ['already-open']
  const detail = { label: 'Local test place', lng: 103.8, lat: 1.3 }
  type Snapshot = {
    openIds: string[]
    pending: GraphNode | null
    pendingById: Record<string, GraphNode>
  }
  let snapshot: Snapshot | undefined

  function PreviewHarness({ documentKey, graphData }: { documentKey: string; graphData: GraphData }) {
    const node = useGeospatialPoiPreviewNode(documentKey, graphData)
    const [pending, setPendingOverlayNode] = React.useState<GraphNode | null>(null)
    const [pendingById, setPendingOverlayNodesById] = React.useState<Record<string, GraphNode>>({})
    const [, setLastDroppedWidgetToken] = React.useState(0)
    const pendingOverlayNodeIdRef = React.useRef<string | null>(null)
    const lastDroppedWidgetNodeIdRef = React.useRef<string | null>(null)
    const { openWidgetNodeIds } = useGeospatialPoiPreviewRuntime({
      enabled: true, node, baseGraphData: graphData, storedOpenWidgetNodeIds,
      pendingOverlayNodeIdRef, lastDroppedWidgetNodeIdRef, setLastDroppedWidgetToken,
      setPendingOverlayNode, setPendingOverlayNodesById,
    })
    React.useLayoutEffect(() => {
      snapshot = { openIds: openWidgetNodeIds, pending, pendingById }
    }, [openWidgetNodeIds, pending, pendingById])
    return null
  }

  function readSnapshot(): Snapshot {
    assert.ok(snapshot, 'The POI preview runtime must be mounted')
    return snapshot
  }

  const { dom, restore } = initJsdomHarness()
  const root = createRoot(dom.window.document.body.appendChild(dom.window.document.createElement('div')))
  const render = (documentKey: string, graphData: GraphData) => act(() => {
    root.render(React.createElement(PreviewHarness, { documentKey, graphData }))
  })
  const dispatchPreview = (payload: GrabMapsPoiRichMediaPreviewPayload) => act(() => {
    dom.window.dispatchEvent(new dom.window.CustomEvent(GRABMAPS_POI_RICH_MEDIA_PREVIEW_EVENT, { detail: payload }))
  })
  try {
    render('authored', authored)
    const reuse = buildGrabMapsPoiRichMediaPreviewPayload({ detail, graphData: authored, selectedNodeId: existing.id })
    assert.equal(reuse.targetNodeId, existing.id)
    dispatchPreview(reuse)
    const reused = readSnapshot()
    assert.deepEqual(reused.openIds, [existing.id])
    assert.ok(reused.pending)
    assert.equal(reused.pending.id, existing.id)
    assert.equal(reused.pending.properties.outputSrcDoc, reuse.srcDoc)
    assert.notEqual(reused.pending, existing)

    render('without-panel', withoutPanel)
    assert.deepEqual(readSnapshot().openIds, ['already-open'])
    const fallback = buildGrabMapsPoiRichMediaPreviewPayload({ detail, graphData: withoutPanel })
    assert.equal(fallback.targetNodeId, `${GEOSPATIAL_POI_PREVIEW_NODE_ID}-2`)
    dispatchPreview(fallback)
    const transient = readSnapshot()
    assert.ok(isRichMediaPanelNode(transient.pending))
    assert.equal(transient.pending?.id, fallback.targetNodeId)
    assert.equal(transient.pending?.properties.outputSrcDoc, fallback.srcDoc)
    assert.deepEqual(transient.openIds, [fallback.targetNodeId])
    assert.equal(transient.pendingById[fallback.targetNodeId], transient.pending)

    render('next-document', withoutPanel)
    assert.equal(readSnapshot().pending, null)
    assert.equal(readSnapshot().pendingById[fallback.targetNodeId], undefined)
    assert.deepEqual(readSnapshot().openIds, ['already-open'])
    assert.deepEqual({ authored, withoutPanel }, before)
    assert.deepEqual(storedOpenWidgetNodeIds, ['already-open'])
  } finally {
    act(() => root.unmount())
    restore()
  }
}
