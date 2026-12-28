import { ExpandCollapseAllButton, PanelDisclosureGroup, PanelTabHeader, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import React from 'react'
import { FileCode, Film, Hand, Layers, ListTree, Maximize2, MonitorPlay, MousePointer, Palette, Redo, Ruler, Undo } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'

import { useGraphStore } from '@/hooks/useGraphStore'
import { dispatchRuntimeFitToViewSoon } from '@/lib/canvas/runtimeZoomDispatch'
import { readSnapGridConfigFromSchema } from '@/lib/canvas/gridSnap'
import { getIconSizeClass } from '@/lib/ui'
import {
  UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME,
} from '@/lib/ui/responsiveElementClasses'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { cn } from '@/lib/utils'
import { activateDesignEditorSurface } from '@/features/design/designEditorLaunchState'

import DesignDomInspectPanel from '@/features/design/DesignDomInspectPanel'
import DesignDomTreePanel from '@/features/design/DesignDomTreePanel'
import { DesignAgentVideoPanel } from '@/features/design/DesignAgentVideoPanel'
import { DesignEditorOverviewPanel } from '@/features/design/DesignEditorOverviewPanel'
import DesignInspectorPanel from '@/features/design/DesignInspectorPanel'
import DesignLayersPanel from '@/features/design/DesignLayersPanel'
import { DesignSketchTools } from '@/features/design/DesignSketchTools'
import DesignTokensPanel from '@/features/design/DesignTokensPanel'
import { useSketchTools } from '@/features/graph-editor/canvasSketchFigures'
import { GraphEditorInspectorTab } from '@/features/graph-editor/panels/GraphEditorInspectorTab'
import { GraphEditorOutlineTab } from '@/features/graph-editor/panels/GraphEditorOutlineTab'

type DesignFloatingPanelTab = 'overview' | 'layers' | 'inspector' | 'tokens' | 'domTree' | 'domInspect' | 'video'

export function DesignFloatingPanelView({ active }: { active: boolean }) {
  const sections = usePanelDisclosureGroup()
  const {
    uiIconScale,
    uiIconStrokeWidth,
    canvasPointerMode2d,
    setCanvasPointerMode2d,
    schema,
    canUndo,
    canRedo,
    undoDesignHistory,
    redoDesignHistory,
    lastLabel,
    sketching,
    undoHistory,
    redoHistory,
  } = useGraphStore(
    useShallow(s => ({
      uiIconScale: s.uiIconScale,
      uiIconStrokeWidth: s.uiIconStrokeWidth,
      canvasPointerMode2d: s.canvasPointerMode2d,
      setCanvasPointerMode2d: s.setCanvasPointerMode2d,
      schema: s.schema,
      // Outside the Design renderer the same controls edit the drawing on the 2D canvas.
      sketching: !active && s.canvasRenderMode === '2d' && s.canvas2dRenderer === 'd3',
      canUndo: active ? s.canUndoDesignHistory() : s.historyIndex > 0,
      canRedo: active ? s.canRedoDesignHistory() : s.historyIndex < s.history.length - 1,
      undoHistory: s.undoHistory,
      redoHistory: s.redoHistory,
      undoDesignHistory: s.undoDesignHistory,
      redoDesignHistory: s.redoDesignHistory,
      lastLabel: s.getDesignHistoryLastLabel(),
    })),
  )
  const iconSizeClass = getIconSizeClass(uiIconScale)
  const usable = active || sketching
  const setPointerMode = (mode: 'select' | 'pan') => {
    if (!usable) return activateDesignEditorSurface({ openFloatingPanel: true, pointerMode: mode })
    useSketchTools.getState().setTool(null)
    setCanvasPointerMode2d(mode)
  }

  const [tab, setTab] = React.useState<DesignFloatingPanelTab>('overview')
  const snapGrid = React.useMemo(() => readSnapGridConfigFromSchema(schema), [schema])

  const tabs = React.useMemo(
    () =>
      [
        { id: 'overview' as const, title: 'Overview', icon: MonitorPlay },
        { id: 'layers' as const, title: 'Layers', icon: Layers },
        { id: 'inspector' as const, title: 'Style', icon: Ruler },
        { id: 'tokens' as const, title: 'Tokens', icon: Palette },
        { id: 'domTree' as const, title: 'DOM Tree', icon: ListTree },
        { id: 'domInspect' as const, title: 'DOM Inspect', icon: FileCode },
        { id: 'video' as const, title: 'Video', icon: Film },
      ] satisfies Array<{ id: DesignFloatingPanelTab; title: string; icon: React.ComponentType<React.SVGProps<SVGSVGElement>> }>,
    [],
  )

  return (
    <PanelDisclosureGroup group={sections.group}><section className="agentic-panel-tab-layout" aria-label="Design panel">
      <PanelTabHeader title="2D Renderer: Design" actions={sections.hasSections ? <ExpandCollapseAllButton allCollapsed={sections.allCollapsed} onExpandAll={sections.expandAll} onCollapseAll={sections.collapseAll} /> : undefined} />
      <nav className="agentic-panel-tab-toolbar" aria-label="Design panel controls" hidden={sections.hasSections && sections.allCollapsed}>
        <button type="button" className="agentic-toolbar-item" onClick={() => activateDesignEditorSurface({ openFloatingPanel: true })} aria-label="Activate Design editor" title="Activate Design editor">
          <Palette className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden />
          <span className="hidden sm:inline">Design</span>
        </button>
          <button
            type="button"
            className={cn(
              'agentic-toolbar-item',
              UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME,
              'gap-1',
              canvasPointerMode2d === 'select' ? UI_THEME_TOKENS.text.primary : UI_THEME_TOKENS.text.secondary,
              UI_THEME_TOKENS.button.hoverBg,
            )}
            onClick={() => setPointerMode('select')}
            title="Select tool (V)"
            aria-label="Select tool"
          >
            <MousePointer className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
            <span className="hidden md:inline">Select</span>
          </button>
          <button
            type="button"
            className={cn(
              'agentic-toolbar-item',
              UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME,
              'gap-1',
              canvasPointerMode2d === 'pan' ? UI_THEME_TOKENS.text.primary : UI_THEME_TOKENS.text.secondary,
              UI_THEME_TOKENS.button.hoverBg,
            )}
            onClick={() => setPointerMode('pan')}
            title="Pan tool (H)"
            aria-label="Pan tool"
          >
            <Hand className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
            <span className="hidden md:inline">Pan</span>
          </button>
          <button
            type="button"
            className={cn('agentic-toolbar-item', UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME, 'gap-1', UI_THEME_TOKENS.button.text, UI_THEME_TOKENS.button.hoverBg)}
            onClick={() => {
              if (usable) dispatchRuntimeFitToViewSoon()
            }}
            title="Fit to view"
            aria-label="Fit to view"
            disabled={!usable}
          >
            <Maximize2 className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
            <span className="hidden md:inline">Fit</span>
          </button>
          <span className={cn('mx-1 h-4 w-px', UI_THEME_TOKENS.panel.border)} aria-hidden={true} />
          <button
            type="button"
            className={cn('agentic-toolbar-item', UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME, 'justify-center', UI_THEME_TOKENS.button.text, UI_THEME_TOKENS.button.hoverBg)}
            onClick={() => {
              if (active) undoDesignHistory()
              else if (sketching) undoHistory()
            }}
            title="Undo (Cmd/Ctrl+Z)"
            aria-label="Undo"
            disabled={!usable || !canUndo}
          >
            <Undo className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
          </button>
          <button
            type="button"
            className={cn('agentic-toolbar-item', UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME, 'justify-center', UI_THEME_TOKENS.button.text, UI_THEME_TOKENS.button.hoverBg)}
            onClick={() => {
              if (active) redoDesignHistory()
              else if (sketching) redoHistory()
            }}
            title="Redo (Shift+Cmd/Ctrl+Z)"
            aria-label="Redo"
            disabled={!usable || !canRedo}
          >
            <Redo className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
          </button>
          <span className={cn('agentic-toolbar-status', snapGrid.enabled ? UI_THEME_TOKENS.text.primary : UI_THEME_TOKENS.text.tertiary)}>
            Snap:{snapGrid.enabled ? 'On' : 'Off'}
          </span>
      </nav>
      <nav className="agentic-panel-tab-toolbar" aria-label="Design workspace sections" hidden={sections.hasSections && sections.allCollapsed}>
        {tabs.map(item => {
          const Icon = item.icon
          const activeTab = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              className={cn(
                'agentic-toolbar-item',
                UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME,
                'gap-1',
                activeTab ? UI_THEME_TOKENS.button.activeBg : UI_THEME_TOKENS.button.hoverBg,
                activeTab ? UI_THEME_TOKENS.button.activeText : UI_THEME_TOKENS.button.text,
                )}
              onClick={() => setTab(item.id)}
              aria-current={activeTab ? 'page' : undefined}
              aria-label={`Open ${item.title}`}
              title={item.title}
            >
              <Icon className={iconSizeClass} strokeWidth={uiIconStrokeWidth} aria-hidden={true} />
              <span className="hidden sm:inline">{item.title}</span>
            </button>
          )
        })}
      </nav>
      <section className="agentic-panel-tab-body">
        {lastLabel && <p className="agentic-panel-section-description">{lastLabel}</p>}
        {tab === 'overview' && (
          <DesignEditorOverviewPanel
            active={active}
            sketching={sketching}
            hideSummary={sections.hasSections && sections.allCollapsed}
            onOpenLayers={() => setTab('layers')}
            onOpenTokens={() => setTab('tokens')}
          />
        )}
        {tab === 'layers' && (sketching ? <GraphEditorOutlineTab /> : <DesignLayersPanel active={active} />)}
        {tab === 'inspector' && (sketching ? <><DesignSketchTools showTools={false} /><GraphEditorInspectorTab /></> : <DesignInspectorPanel active={active} />)}
        {tab === 'tokens' && <DesignTokensPanel active={active} />}
        {tab === 'domTree' && <DesignDomTreePanel active={active} />}
        {tab === 'domInspect' && <DesignDomInspectPanel active={active} />}
        {tab === 'video' && <DesignAgentVideoPanel active={active} />}
      </section>
    </section></PanelDisclosureGroup>
  )
}
