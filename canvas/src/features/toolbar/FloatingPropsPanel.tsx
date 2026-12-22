import { ExpandCollapseAllButton, PanelDisclosureGroup, PanelTabHeader, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import React from 'react'

import { useGraphStore } from '@/hooks/useGraphStore'
import type { WidgetRegistryEntry } from '@/features/storyboard-widget-manager/widgetRegistryTypes'
import { isPropsPanelWidgetPaletteEntry } from '@/features/storyboard-widget-manager/registryTemplates'
import WidgetPalette from '@/features/toolbar/WidgetPalette'
import { GroupPanelPaletteAction } from '@/features/toolbar/GroupPanelPaletteAction'

import { useAgentRunWorkspace } from '@/features/agent-ready/agentRunInspectionStore'
import DashboardWidgetPalette from '@/components/DashboardCanvas/DashboardWidgetPalette'

const EMPTY_WIDGET_REGISTRY: WidgetRegistryEntry[] = []

export function FloatingPropsPanel() {
  const inspection = useAgentRunWorkspace()
  const sections = usePanelDisclosureGroup()
  const effectiveWidgetRegistry = useGraphStore(s => s.effectiveWidgetRegistry ?? EMPTY_WIDGET_REGISTRY)
  const canvasRenderMode = useGraphStore(s => s.canvasRenderMode)
  const canvas2dRenderer = useGraphStore(s => s.canvas2dRenderer)
  const widgetPaletteEntries = React.useMemo(
    () => (Array.isArray(effectiveWidgetRegistry) ? effectiveWidgetRegistry : []).filter(isPropsPanelWidgetPaletteEntry),
    [effectiveWidgetRegistry],
  )
  const storyboardRendererActive = !inspection && canvasRenderMode === '2d' && canvas2dRenderer === 'storyboard'
  const widgetDragEnabled = storyboardRendererActive && widgetPaletteEntries.length > 0

  const dashboardActive = !!inspection || (canvasRenderMode === '2d' && canvas2dRenderer === 'dashboard')

  return (
    <PanelDisclosureGroup group={sections.group}><section
      className="agentic-panel-tab-layout"
      aria-label="Props Panel"
      data-kg-props-panel-surface="widget-palette"
    >
      <PanelTabHeader title="Props Panel" actions={sections.hasSections ? <ExpandCollapseAllButton allCollapsed={sections.allCollapsed} onExpandAll={sections.expandAll} onCollapseAll={sections.collapseAll} /> : undefined} />
      <div className="agentic-panel-tab-body">
        {!storyboardRendererActive && !dashboardActive ? (
          <p className="agentic-panel-section-description" role="status">
            Switch 2D Mode to 2D Renderer: Storyboard to drag widgets onto the canvas.
          </p>
        ) : null}
        <section aria-label="Props sections">
          <GroupPanelPaletteAction active={storyboardRendererActive} flushTop={storyboardRendererActive || dashboardActive} />
          <WidgetPalette entries={widgetPaletteEntries} dragEnabled={widgetDragEnabled} dashboardActive={dashboardActive}>
            {dashboardActive && <DashboardWidgetPalette />}
          </WidgetPalette>
        </section>
      </div>
    </section></PanelDisclosureGroup>
  )
}
