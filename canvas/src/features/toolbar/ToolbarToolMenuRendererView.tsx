import { ResponsiveSelectRow } from '@/lib/ui/responsiveControlRows'
import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useRendererPanelState } from '@/features/panels/hooks/useRendererPanelState'
import RenderSettingsSection from '@/lib/panels/views/RenderSettingsSection.impl'
import { CollapsibleSection, ExpandCollapseAllButton, PanelDisclosureGroup, PanelTabHeader, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import { RendererPaletteSettings } from '@/features/toolbar/ui/RendererPaletteSettings'
import { RendererHoverSettings } from '@/features/toolbar/ui/RendererHoverSettings'
import { useGraphStore } from '@/hooks/useGraphStore'
import { DesignWireframeSettings } from '@/features/toolbar/ui/DesignWireframeSettings'
import { FlowchartRendererSettings } from '@/features/toolbar/ui/FlowchartRendererSettings'
import { RadarGalaxyRendererSettings } from '@/features/toolbar/ui/RadarGalaxyRendererSettings'
import { EdgeTypesRendererSettings } from '@/features/toolbar/ui/EdgeTypesRendererSettings'
import { RendererGraphTopologySummary } from '@/features/toolbar/ui/RendererGraphTopologySummary'
import type { GraphSchema } from '@/lib/graph/schema'
import { readLayoutMode2d, type LayoutMode2d } from '@/lib/graph/layoutMode'
import { isFlowchartCanvas2dRenderer, isD3Like2dRenderer } from '@/lib/config.render'
import { useRendererInspectionGraph } from './floatingPanelBridge'

const WorkspaceTableModeControlLazy = React.lazy(async () => {
  const module = await import('@/features/workspace-table/ui/WorkspaceTableModeControl')
  return { default: module.WorkspaceTableModeControl }
})

export function ToolbarToolMenuRendererView(props: {
  onRegisterActions?: (actions: {
    apply?: () => void
    reset?: () => void
    applyDisabled?: boolean
    resetDisabled?: boolean
  }) => void
}) {
  const onRegisterActions = props.onRegisterActions
  const inspectionGraph = useRendererInspectionGraph()
  const {
    canvasRenderMode,
    canvas2dRenderer,
    schema,
    setSchema,
  } = useGraphStore(
    useShallow(s => ({
      canvasRenderMode: s.canvasRenderMode,
      canvas2dRenderer: s.canvas2dRenderer,
      schema: s.schema,
      setSchema: s.setSchema,
    })),
  )

  const { richMediaPanelMode, setRichMediaPanelMode } = useGraphStore(
    useShallow(s => ({
      richMediaPanelMode: s.richMediaPanelMode,
      setRichMediaPanelMode: s.setRichMediaPanelMode,
    })),
  )

  const appliedLayoutMode = readLayoutMode2d(schema)
  const [layoutModeDraft, setLayoutModeDraft] = React.useState<LayoutMode2d>(appliedLayoutMode)

  React.useEffect(() => {
    setLayoutModeDraft(appliedLayoutMode)
  }, [appliedLayoutMode])

  const applyRendererDraft = React.useCallback(() => {
    if (layoutModeDraft === appliedLayoutMode) return
    const current = useGraphStore.getState().schema as GraphSchema
    setSchema({ ...current, layout: { ...(current.layout || {}), mode: layoutModeDraft } })
  }, [appliedLayoutMode, layoutModeDraft, setSchema])

  const resetRendererDraft = React.useCallback(() => {
    setLayoutModeDraft(appliedLayoutMode)
  }, [appliedLayoutMode])

  const rendererDraftUnchanged = layoutModeDraft === appliedLayoutMode

  React.useEffect(() => {
    if (!onRegisterActions) return
    onRegisterActions({
      apply: applyRendererDraft,
      reset: resetRendererDraft,
      applyDisabled: rendererDraftUnchanged,
      resetDisabled: rendererDraftUnchanged,
    })
  }, [applyRendererDraft, onRegisterActions, rendererDraftUnchanged, resetRendererDraft])

  const showDesignWireframeUi = canvasRenderMode === '2d' && canvas2dRenderer === 'design'
  const showFlowchartUi = canvasRenderMode === '2d' && isFlowchartCanvas2dRenderer(canvas2dRenderer)
  const showRadarGalaxyUi = !inspectionGraph && canvasRenderMode === '2d' && isD3Like2dRenderer(canvas2dRenderer)
  const disclosure = useRendererPanelState('floatingPanel')
  const sections = usePanelDisclosureGroup()
  const allowLayoutModeSelection = !!inspectionGraph || isD3Like2dRenderer(canvas2dRenderer)

  React.useEffect(() => {
    if (allowLayoutModeSelection) return
    setLayoutModeDraft(appliedLayoutMode)
  }, [allowLayoutModeSelection, appliedLayoutMode])

  return (
    <section className="agentic-panel-tab-layout">
      <PanelTabHeader title="Renderer" actions={
        <ExpandCollapseAllButton allCollapsed={sections.allCollapsed} onExpandAll={sections.expandAll} onCollapseAll={sections.collapseAll} />
      } />
      <div className="agentic-panel-tab-body">
        <section aria-label="Renderer settings">
          <PanelDisclosureGroup group={sections.group}>
            <RendererGraphTopologySummary graph={inspectionGraph ?? undefined} {...disclosure('topology')}>
              <React.Suspense fallback={null}>
                <WorkspaceTableModeControlLazy />
              </React.Suspense>
            </RendererGraphTopologySummary>
            <CollapsibleSection headingAs="h3" title="Appearance" {...disclosure('appearance')}>
              <RendererPaletteSettings />
              <RendererHoverSettings />
            </CollapsibleSection>
            <RenderSettingsSection
              inspection={!!inspectionGraph}
              layoutSettings={{ selectedLayoutMode: layoutModeDraft, onSelectLayoutMode: setLayoutModeDraft, disabled: !allowLayoutModeSelection }}
              disclosure={disclosure}
            />
            <EdgeTypesRendererSettings {...disclosure('edgeTypes')} />
            {showRadarGalaxyUi ? <RadarGalaxyRendererSettings {...disclosure('radar')} /> : null}
            {showFlowchartUi ? <FlowchartRendererSettings {...disclosure('flowchart')} /> : null}
            <CollapsibleSection headingAs="h3" title="Rich media" {...disclosure('richMedia')}>
              <ResponsiveSelectRow
                label="Panel mode"
                value={richMediaPanelMode}
                onChange={next => setRichMediaPanelMode(next === 'embed' ? 'embed' : 'snapshot')}
              >
                <option value="snapshot">Snapshot preview</option>
                <option value="embed">Interactive embed</option>
              </ResponsiveSelectRow>
            </CollapsibleSection>
            {showDesignWireframeUi ? <DesignWireframeSettings {...disclosure('design')} /> : null}
          </PanelDisclosureGroup>
        </section>
      </div>
    </section>
  )
}
