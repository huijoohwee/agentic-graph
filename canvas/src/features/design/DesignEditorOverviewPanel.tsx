import { CollapsibleSection } from 'agentic-design-system/react/panels'
import React from 'react'
import { Layers, Palette } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'

import { useActiveGraphData } from '@/hooks/useActiveGraphData'
import { useGraphStore } from '@/hooks/useGraphStore'
import { readSnapGridConfigFromSchema } from '@/lib/canvas/gridSnap'
import { getIconSizeClass } from '@/lib/ui'
import { usePanelTypography } from '@/lib/ui/panelTypography'
import { UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME } from '@/lib/ui/responsiveElementClasses'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { cn } from '@/lib/utils'
import { DesignAgentVideoPanel } from '@/features/design/DesignAgentVideoPanel'
import { DesignSketchTools } from '@/features/design/DesignSketchTools'
import { summarizeDesignTokens } from '@/features/design/designTokenSummary'

export function DesignEditorOverviewPanel(props: {
  active: boolean
  sketching?: boolean
  hideSummary?: boolean
  onOpenLayers?: () => void
  onOpenTokens?: () => void
}) {
  const panelTypography = usePanelTypography()
  const graphData = useActiveGraphData()
  const {
    uiIconScale,
    uiIconStrokeWidth,
    graphDataRevision,
    designRendererNodes,
    selectedNodeId,
    selectedNodeIds,
    schema,
  } = useGraphStore(
    useShallow(s => ({
      uiIconScale: s.uiIconScale,
      uiIconStrokeWidth: s.uiIconStrokeWidth,
      graphDataRevision: s.graphDataRevision || 0,
      designRendererNodes: s.designRendererNodes,
      selectedNodeId: s.selectedNodeId,
      selectedNodeIds: Array.isArray(s.selectedNodeIds) ? s.selectedNodeIds : [],
      schema: s.schema,
    })),
  )

  const iconSizeClass = getIconSizeClass(uiIconScale)
  const snapGrid = React.useMemo(() => readSnapGridConfigFromSchema(schema), [schema])
  const tokenSummary = React.useMemo(
    () => summarizeDesignTokens({ graphData, graphRevision: graphDataRevision, maxEntries: 8 }),
    [graphData, graphDataRevision],
  )
  const selectedCount = React.useMemo(() => {
    const ids = selectedNodeIds.map(id => String(id || '').trim()).filter(Boolean)
    if (ids.length > 0) return Array.from(new Set(ids)).length
    return String(selectedNodeId || '').trim() ? 1 : 0
  }, [selectedNodeId, selectedNodeIds])
  const layerCount = props.sketching ? graphData?.nodes?.length ?? 0 : Array.isArray(designRendererNodes) ? designRendererNodes.length : 0

  const statClass = cn('agentic-panel-section-content rounded border py-[var(--agentic-control-padding-block)]', UI_THEME_TOKENS.panel.border, UI_THEME_TOKENS.panel.bg)

  return (
    <section className="min-h-full" aria-label="Design editor overview">
      {props.sketching && <DesignSketchTools />}

      <section className="agentic-panel-metric-grid" aria-label="Design editor state" hidden={props.hideSummary}>
        <section className={statClass}>
          <section className={cn(panelTypography.microLabelClass, UI_THEME_TOKENS.text.tertiary)}>Mode</section>
          <section className={cn('mt-0.5 truncate font-mono text-xs', UI_THEME_TOKENS.text.primary)}>
            {props.active ? 'design' : props.sketching ? 'canvas' : 'inactive'}
          </section>
        </section>
        <section className={statClass}>
          <section className={cn(panelTypography.microLabelClass, UI_THEME_TOKENS.text.tertiary)}>Selected</section>
          <section className={cn('mt-0.5 truncate font-mono text-xs', UI_THEME_TOKENS.text.primary)}>{selectedCount}</section>
        </section>
        <section className={statClass}>
          <section className={cn(panelTypography.microLabelClass, UI_THEME_TOKENS.text.tertiary)}>Layers</section>
          <button
            type="button"
            className={cn('mt-0.5 flex max-w-full items-center gap-1 truncate font-mono text-xs', UI_THEME_TOKENS.button.text, UI_THEME_TOKENS.button.hoverBg)}
            onClick={props.onOpenLayers}
            disabled={!props.onOpenLayers}
          >
            <Layers className="h-3 w-3 shrink-0" strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
            <span className="truncate">{layerCount}</span>
          </button>
        </section>
        <section className={statClass}>
          <section className={cn(panelTypography.microLabelClass, UI_THEME_TOKENS.text.tertiary)}>Snap</section>
          <section className={cn('mt-0.5 truncate font-mono text-xs', snapGrid.enabled ? UI_THEME_TOKENS.text.primary : UI_THEME_TOKENS.text.tertiary)}>
            {snapGrid.enabled ? 'on' : 'off'}
          </section>
        </section>
      </section>

      <section>
        <section aria-label="Design tokens state">
          <CollapsibleSection headingAs="h3" title="Tokens" defaultCollapsed={false} stickyHeader={false} actions={
            <button
              type="button"
              className={cn('App-toolbar__btn', UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME, 'gap-1', UI_THEME_TOKENS.button.text, UI_THEME_TOKENS.button.hoverBg, panelTypography.microLabelClass)}
              onClick={props.onOpenTokens}
              disabled={!props.onOpenTokens}
            >
              <Palette className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
              <span className="hidden sm:inline">Open</span>
            </button>
          }>
            <dl className="agentic-panel-metric-grid">
              {[
                ['Colors', tokenSummary.colorEntries.length],
                ['Typography', tokenSummary.typographyEntries.length],
                ['Spacing', tokenSummary.spacingEntries.length],
                ['Types', tokenSummary.typeEntries.length],
              ].map(([label, value]) => (
                <section key={String(label)} className={cn('agentic-panel-section-content rounded border py-[var(--agentic-control-padding-block)]', UI_THEME_TOKENS.panel.border)}>
                  <dt className={UI_THEME_TOKENS.text.tertiary}>{label}</dt>
                  <dd className={cn('m-0 mt-0.5 font-mono text-xs', UI_THEME_TOKENS.text.primary)}>{value}</dd>
                </section>
              ))}
            </dl>
          </CollapsibleSection>
        </section>

        <DesignAgentVideoPanel active={props.active} />
      </section>


    </section>
  )
}
