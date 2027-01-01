import React from 'react'
import { FloatingPanelShell } from 'agentic-design-system/react/panels'
import { useShallow } from 'zustand/react/shallow'
import { setMediaCatalogMode } from '@/features/command-menu/mediaCatalogModeRuntime'
import { useOrchestratorPanelState } from '@/features/panels/hooks/useOrchestratorPanelState'
import { GRAPH_TRAVERSAL_FLOATING_PANEL_EVENT } from '@/features/panels/utils/useMainPanelRect'
import OrchestratorSettingsSection from '@/features/panels/views/OrchestratorSettingsSection'
import { ToolbarToolMenuRendererView } from '@/features/toolbar/ToolbarToolMenuRendererView'
import { useGraphStore } from '@/hooks/useGraphStore'
import type { FloatingPanelView } from '@/hooks/store/store-types/graph-state-chat-import'
import { getIconSizeClass } from '@/lib/ui'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import {
  UI_RESPONSIVE_FLOATING_PANEL_CONTENT_CLASSNAME,
} from '@/lib/ui/responsiveElementClasses'
import { SharedPanelTypographyContext } from '@/lib/ui/panelTypography'
import { usePinnedLs } from '@/lib/ui/panelPinned'
import { ExpandCollapseAllButton, PanelDisclosureGroup, PanelTabHeader, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import { cn } from '@/lib/utils'
import { resolveFloatingPanelZIndex } from '@/lib/ui/zIndex'
import { usePanelStack } from '@/lib/ui/usePanelStack'
import { LS_KEYS, UI_LABELS, UI_SELECTORS } from '@/lib/config'
import HeaderActions from '@/features/panels/ui/HeaderActions'
import { FloatingPanelViewTabs } from '@/features/toolbar/FloatingPanelViewTabs'
import { FloatingPropsPanel } from '@/features/toolbar/FloatingPropsPanel'
import { FloatingPanelSkillsCommandsView } from '@/features/toolbar/FloatingPanelSkillsCommandsView'; import { FloatingPanelPromptPresetsView } from '@/features/toolbar/FloatingPanelPromptPresetsView'
import { clearSkillsCommandsMcpTarget } from '@/features/agentic-os/skillsCommandsMcpTarget'
import { DesignFloatingPanelView } from '@/features/design/DesignFloatingPanelView'
import type { ToolbarToolMenuProps } from '@/features/toolbar/ToolbarToolMenuTypes'
import { setGeospatialModeEnabled as enableGeospatialMode } from '@/features/geospatial/gympgrphBridge'
import { onGeospatialModeChanged } from '@/features/geospatial/events'
import { readGeospatialOverlayEnabledPreference } from '@/lib/geospatial/geospatialModePreference'
import { openOrchestratorWorkflowWorkspaceFile } from '@/features/panels/utils/orchestratorWorkspaceFiles'
import { isWorkspaceEditorOverlayOpen } from '@/features/workspace-table/workspaceTableSsot'
import { WorkspaceDataViewFloatingPanelView } from '@/features/markdown-workspace/main/viewer/WorkspaceDataViewFloatingPanelView'
import { PanelFormDensityProvider } from '@/lib/ui/panelFormControls'
import { useWorkspaceDataViewFloatingDensity } from '@/features/markdown-workspace/main/viewer/workspaceDataViewFloatingStore'
import { GeoView } from '@/lib/toolbar/ToolbarToolMenuGeoView'
import { routeToolbarXrScenePanel } from '@/features/three/toolbarXrScenePanelRouting'
import {
  FloatingPanelHeaderStatus,
  useFloatingPanelDevStatusMetrics,
} from '@/lib/toolbar/ToolbarToolMenuStatus'
import { FloatingPanelXrSceneView } from '@/lib/toolbar/FloatingPanelXrSceneViews'

type RequestedFloatingPanelView = FloatingPanelView; type FloatingManagedHeaderActionsView = 'renderer'
type FloatingHeaderActions = {
  apply?: () => void
  reset?: () => void
  applyDisabled?: boolean
  resetDisabled?: boolean
}

const FloatingPanelChatLazy = React.lazy(() => import('@/features/chat/FloatingPanelChat'))
const AppBuilderFloatingPanelViewLazy = React.lazy(() => import('@/features/app-building/AppBuilderFloatingPanelView').then(mod => ({ default: mod.AppBuilderFloatingPanelView })))
const AgentMissionConsolePanelLazy = React.lazy(() => import('@/features/agent-ready/AgentMissionConsolePanel'))
const FloatingPanelBlockLibraryLazy = React.lazy(() => import('@/features/toolbar/FloatingPanelBlockLibraryView').then(mod => ({ default: mod.FloatingPanelBlockLibraryView })))
const StoryboardWidgetFloatingPanelViewLazy = React.lazy(() => import('@/features/storyboard-widget-manager/StoryboardWidgetFloatingPanelView').then(mod => ({ default: mod.StoryboardWidgetFloatingPanelView })))
const FlowchartFloatingPanelViewLazy = React.lazy(() => import('@/features/gitgraph/FlowchartFloatingPanelView').then(mod => ({ default: mod.FlowchartFloatingPanelView })))
const GitGraphFloatingPanelViewLazy = React.lazy(() => import('@/features/gitgraph/GitGraphFloatingPanelView').then(mod => ({ default: mod.GitGraphFloatingPanelView })))
const GanttFloatingPanelViewLazy = React.lazy(() => import('@/features/gitgraph/GanttFloatingPanelView').then(mod => ({ default: mod.GanttFloatingPanelView })))
const TimelineFloatingPanelViewLazy = React.lazy(() => import('@/features/gitgraph/TimelineFloatingPanelView').then(mod => ({ default: mod.TimelineFloatingPanelView })))
const SequenceInspectorLazy = React.lazy(() => import('@/features/sequence/SequenceInspector').then(mod => ({ default: mod.SequenceInspector })))
const ArchitectureFloatingPanelViewLazy = React.lazy(() => import('@/features/gitgraph/ArchitectureFloatingPanelView').then(mod => ({ default: mod.ArchitectureFloatingPanelView })))
const EventModelingFloatingPanelViewLazy = React.lazy(() => import('@/features/gitgraph/EventModelingFloatingPanelView').then(mod => ({ default: mod.EventModelingFloatingPanelView })))

const FloatingPreviewPanelLazy = React.lazy(() => import('@/features/panels/views/FloatingPreviewPanel'))


export function ToolbarToolMenu({
  pipelineStatus,
  exportStatus,
  toolMenuCardRef,
  toolMenuCardStyle,
  onHeaderPointerDown,
  requestedFloatingPanelView,
  requestedFloatingPanelViewSeq,
  onClose,
}: ToolbarToolMenuProps) {
  const traversalSections = usePanelDisclosureGroup()
  const { pinned: floatingPanelPinned, togglePinned: toggleFloatingPanelPinned } = usePinnedLs(LS_KEYS.floatingPanelPinned, true)
  const [floatingPanelMinimized, setFloatingPanelMinimized] = React.useState(false)
  const [appBuilderTabMounted, setAppBuilderTabMounted] = React.useState(false)
  const floatingPanelView = useGraphStore(s => (s.floatingPanelView || 'propsPanel') as FloatingPanelView)
  const setFloatingPanelView = useGraphStore(s => s.setFloatingPanelView)
  const panelFormDensity = useWorkspaceDataViewFloatingDensity()
  const [managedHeaderActions, setManagedHeaderActions] = React.useState<FloatingHeaderActions>({
    apply: undefined,
    reset: undefined,
    applyDisabled: true,
    resetDisabled: true,
  })
  const handledRequestedViewSeqRef = React.useRef<number | undefined>(undefined)
  const setFloatingPanelZIndex = useGraphStore(s => s.setFloatingPanelZIndex)

  const [geospatialModeEnabled, setGeospatialModeEnabledState] = React.useState<boolean>(() => readGeospatialOverlayEnabledPreference())
  const [isEnablingGeospatial, setIsEnablingGeospatial] = React.useState(false)
  const [geospatialEnableError, setGeospatialEnableError] = React.useState<string | null>(null)

  const {
    floatingPanelZIndex,
    uiIconScale,
    uiIconStrokeWidth,
    workspaceViewMode,
    workspaceCanvasPaneOpen,
    canvasRenderMode, canvas3dMode,
    canvas2dRenderer,
  } = useGraphStore(
    useShallow(state => ({
      floatingPanelZIndex: state.floatingPanelZIndex,
      uiIconScale: state.uiIconScale,
      uiIconStrokeWidth: state.uiIconStrokeWidth,
      workspaceViewMode: state.workspaceViewMode,
      workspaceCanvasPaneOpen: state.workspaceCanvasPaneOpen,
      canvasRenderMode: state.canvasRenderMode, canvas3dMode: state.canvas3dMode,
      canvas2dRenderer: state.canvas2dRenderer,
    })),
  )
  const workspaceEditorOverlayOpen = isWorkspaceEditorOverlayOpen({ workspaceViewMode, workspaceCanvasPaneOpen })

  const devStatusMetrics = useFloatingPanelDevStatusMetrics()

  const { sections: orchestratorSections } = useOrchestratorPanelState()
  const orchestratorSectionCollapsedById = orchestratorSections.byId
  const orchestratorSectionSetters = orchestratorSections.setters

  const orchestratorGraphRagCollapsed = orchestratorSectionCollapsedById.graphRag
  const orchestratorPresetsCollapsed = orchestratorSectionCollapsedById.presets
  const orchestratorEditorCollapsed = orchestratorSectionCollapsedById.editor
  const orchestratorContextCollapsed = orchestratorSectionCollapsedById.context
  const orchestratorWorkflowIndexingCollapsed = orchestratorSectionCollapsedById.workflowIndexing
  const orchestratorWorkflowTracingCollapsed = orchestratorSectionCollapsedById.workflowTracing

  const setOrchestratorGraphRagCollapsed = orchestratorSectionSetters.graphRag
  const setOrchestratorPresetsCollapsed = orchestratorSectionSetters.presets
  const setOrchestratorEditorCollapsed = orchestratorSectionSetters.editor
  const setOrchestratorContextCollapsed = orchestratorSectionSetters.context
  const setOrchestratorWorkflowIndexingCollapsed = orchestratorSectionSetters.workflowIndexing
  const setOrchestratorWorkflowTracingCollapsed = orchestratorSectionSetters.workflowTracing

  const ensureGeospatialEnabled = React.useCallback(async (): Promise<boolean> => {
    if (geospatialModeEnabled) {
      setGeospatialEnableError(null)
      return true
    }
    setIsEnablingGeospatial(true)
    setGeospatialEnableError(null)
    try {
      const nextEnabled = await enableGeospatialMode(true)
      setGeospatialModeEnabledState(nextEnabled)
      if (!nextEnabled) {
        setGeospatialEnableError('Geospatial Mode is still disabled. Check MainPanel Maps and try again.')
      }
      return nextEnabled
    } catch (err) {
      const message =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message || '').trim()
          : ''
      const fallback = message || 'Unknown error'
      setGeospatialEnableError(`Geospatial Mode failed to load: ${fallback}`)
      try {
        useGraphStore.getState().pushUiToast({
          id: 'floating-geo-enable-error',
          kind: 'error',
          message: `Geospatial Mode failed to load: ${fallback}`,
        })
      } catch {
        void 0
      }
      return false
    } finally {
      setIsEnablingGeospatial(false)
    }
  }, [geospatialModeEnabled])

  const handleSelectView = React.useCallback((view: RequestedFloatingPanelView, preserveMediaMode = false) => {
    if (floatingPanelView === 'skillsCommands' && view !== 'skillsCommands') clearSkillsCommandsMcpTarget()
    const xrRouted = routeToolbarXrScenePanel({ view, canvasRenderMode, canvas3dMode })
    if (view === 'media' && !preserveMediaMode && !xrRouted) setMediaCatalogMode('media')
    setFloatingPanelView(view)
    setFloatingPanelMinimized(false)
    if (view === 'geo') void ensureGeospatialEnabled()
  }, [canvas3dMode, canvasRenderMode, ensureGeospatialEnabled, floatingPanelView, setFloatingPanelView])
  const handleSelectPanelView = React.useCallback((view: RequestedFloatingPanelView, preserveMediaMode = false) => {
    if (view === 'appBuilder') {
      setAppBuilderTabMounted(true)
      setFloatingPanelView('appBuilder')
      setFloatingPanelMinimized(false)
      return
    }
    handleSelectView(view, preserveMediaMode)
  }, [handleSelectView, setFloatingPanelView])
  const handleClose = React.useCallback(() => {
    if (floatingPanelView === 'skillsCommands') clearSkillsCommandsMcpTarget()
    onClose()
  }, [floatingPanelView, onClose])

  const handleFloatingPanelPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      event.stopPropagation()
      const target = event.target
      if (!(target instanceof Element)) return
      if (
        target.closest(
          UI_SELECTORS.draggablePanelIgnorePointerDown,
        )
      ) {
        return
      }
      if (floatingPanelPinned) return
      try {
        event.preventDefault()
      } catch {
        void 0
      }
      onHeaderPointerDown(event)
    },
    [floatingPanelPinned, onHeaderPointerDown],
  )

  const handlePinToggle = toggleFloatingPanelPinned
  const registerManagedHeaderActions = React.useCallback((actions: FloatingHeaderActions) => {
    setManagedHeaderActions(actions)
  }, [])
  const panelStack = usePanelStack('floating', resolveFloatingPanelZIndex(floatingPanelZIndex, floatingPanelPinned, workspaceEditorOverlayOpen))

  const iconSizeClass = getIconSizeClass(uiIconScale)
  const designPanelsAvailable =
    !geospatialModeEnabled && workspaceViewMode === 'canvas' && canvasRenderMode === '2d' && canvas2dRenderer === 'design'
  const managedHeaderActionsView: FloatingManagedHeaderActionsView | null =
    floatingPanelView === 'renderer' ? floatingPanelView : null
  const floatingPanelBodyClassName = cn(
    UI_RESPONSIVE_FLOATING_PANEL_CONTENT_CLASSNAME,
    'flex-1 min-h-0 overflow-hidden',
    UI_THEME_TOKENS.text.primary,
  )

  React.useEffect(() => {
    return onGeospatialModeChanged(detail => {
      const enabled = typeof detail.enabled === 'boolean' ? detail.enabled : null
      if (enabled == null) return
      setGeospatialModeEnabledState(enabled)
      if (enabled) setGeospatialEnableError(null)
    })
  }, [])

  React.useEffect(() => {
    if (!floatingPanelPinned) return
    if (!Number.isFinite(floatingPanelZIndex)) return
    if (floatingPanelZIndex >= 1000) return
    setFloatingPanelZIndex(1000)
  }, [floatingPanelPinned, floatingPanelZIndex, setFloatingPanelZIndex])

  React.useEffect(() => {
    if (!requestedFloatingPanelView || !requestedFloatingPanelViewSeq || handledRequestedViewSeqRef.current === requestedFloatingPanelViewSeq) return
    handledRequestedViewSeqRef.current = requestedFloatingPanelViewSeq
    // A remounted panel must not replay a request superseded by a newer surface action.
    if (useGraphStore.getState().floatingPanelView !== requestedFloatingPanelView) return
    setFloatingPanelMinimized(false)
    handleSelectPanelView(requestedFloatingPanelView, true)
  }, [handleSelectPanelView, requestedFloatingPanelView, requestedFloatingPanelViewSeq])

  React.useEffect(() => {
    if (floatingPanelView === 'renderer') return
    setManagedHeaderActions({
      apply: undefined,
      reset: undefined,
      applyDisabled: true,
      resetDisabled: true,
    })
  }, [floatingPanelView])

  React.useEffect(() => {
    const handleOpenGraphTraversal = () => {
      setFloatingPanelMinimized(false)
      setFloatingPanelView('graphTraversal')
    }
    window.addEventListener(GRAPH_TRAVERSAL_FLOATING_PANEL_EVENT, handleOpenGraphTraversal)
    return () => {
      window.removeEventListener(GRAPH_TRAVERSAL_FLOATING_PANEL_EVENT, handleOpenGraphTraversal)
    }
  }, [setFloatingPanelView])


  return (
    <FloatingPanelShell
      ref={toolMenuCardRef}
      rootPlacement="viewport-overlay"
      rootStyle={{ zIndex: panelStack.zIndex }}
      panelLayer="floating"
      selectionTarget="graph-floating-panel"
      onPointerDownCapture={panelStack.onPointerDownCapture}
      onFocusCapture={panelStack.onFocusCapture}
      panelStyle={toolMenuCardStyle}
      minimized={floatingPanelMinimized}
      pinned={floatingPanelPinned}
      rowHeight={panelFormDensity.rowHeightPreset}
      fieldLine={panelFormDensity.fieldLineMode}
      onHeaderPointerDown={handleFloatingPanelPointerDown}
      header={<>
            <FloatingPanelViewTabs
              view={floatingPanelView}
              onSelect={handleSelectPanelView}
              minimized={floatingPanelMinimized}
            >
              <FloatingPanelHeaderStatus
                pipelineStatus={pipelineStatus}
                exportStatus={exportStatus}
                devStatusMetrics={devStatusMetrics}
              />
            </FloatingPanelViewTabs>
            <HeaderActions
              onPinToggle={handlePinToggle}
              pinned={floatingPanelPinned}
              onApply={managedHeaderActionsView ? managedHeaderActions.apply : undefined}
              onReset={managedHeaderActionsView ? managedHeaderActions.reset : undefined}
              applyDisabled={managedHeaderActionsView ? managedHeaderActions.applyDisabled : true}
              resetDisabled={managedHeaderActionsView ? managedHeaderActions.resetDisabled : true}
              onMinimize={floatingPanelMinimized ? undefined : () => setFloatingPanelMinimized(true)}
              onRestore={floatingPanelMinimized ? () => setFloatingPanelMinimized(false) : undefined}
              onClose={handleClose}
            />
      </>}
    >
          {!floatingPanelMinimized && <section className={floatingPanelBodyClassName} aria-label={UI_LABELS.floatingPanel}>
            <SharedPanelTypographyContext.Provider value>
            <PanelFormDensityProvider value={panelFormDensity}>
            {(appBuilderTabMounted || floatingPanelView === 'appBuilder') && (
              <div hidden={floatingPanelView !== 'appBuilder'}>
              <React.Suspense fallback={<p role="status">Opening app builder…</p>}>
                <AppBuilderFloatingPanelViewLazy />
              </React.Suspense>
              </div>
            )}
            {floatingPanelView !== 'appBuilder' && <>
            {floatingPanelView === 'propsPanel' && <FloatingPropsPanel />}
            {floatingPanelView === 'sequence' && <React.Suspense fallback={<p>Opening sequence…</p>}><SequenceInspectorLazy /></React.Suspense>}
            {floatingPanelView === 'skillsCommands' && <FloatingPanelSkillsCommandsView />}
            {floatingPanelView === 'blockLibrary' && <React.Suspense fallback={<p role="status">Loading Block library…</p>}><FloatingPanelBlockLibraryLazy /></React.Suspense>}
            {floatingPanelView === 'promptPresets' && <FloatingPanelPromptPresetsView />}
            {floatingPanelView === 'preview' && <React.Suspense fallback={null}><FloatingPreviewPanelLazy /></React.Suspense>}
            {floatingPanelView === 'view' && <WorkspaceDataViewFloatingPanelView />}
            <FloatingPanelXrSceneView view={floatingPanelView} />
            {floatingPanelView === 'design' && <DesignFloatingPanelView active={designPanelsAvailable} />}
            {floatingPanelView === 'chat' && (
              <React.Suspense fallback={null}>
                <section className="agentic-panel-tab-layout">
                  <PanelTabHeader title="Chat" />
                  <div className="agentic-panel-tab-body"><FloatingPanelChatLazy /></div>
                </section>
              </React.Suspense>
            )}
            {floatingPanelView === 'console' && (
              <React.Suspense fallback={<p role="status">Loading Console…</p>}>
                <AgentMissionConsolePanelLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'geo' && (
              <GeoView
                geospatialModeEnabled={geospatialModeEnabled}
                isEnablingGeospatial={isEnablingGeospatial}
                geospatialEnableError={geospatialEnableError}
                onEnableGeospatial={() => {
                  void ensureGeospatialEnabled()
                }}
              />
            )}
            {floatingPanelView === 'renderer' && <ToolbarToolMenuRendererView onRegisterActions={registerManagedHeaderActions} />}
            {floatingPanelView === 'storyboardWidget' && (
              <React.Suspense fallback={null}>
                <StoryboardWidgetFloatingPanelViewLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'flowchart' && (
              <React.Suspense fallback={null}>
                <FlowchartFloatingPanelViewLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'gitGraph' && (
              <React.Suspense fallback={null}>
                <GitGraphFloatingPanelViewLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'gantt' && (
              <React.Suspense fallback={null}>
                <GanttFloatingPanelViewLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'timeline' && (
              <React.Suspense fallback={null}>
                <TimelineFloatingPanelViewLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'architecture' && (
              <React.Suspense fallback={null}>
                <ArchitectureFloatingPanelViewLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'eventModeling' && (
              <React.Suspense fallback={null}>
                <EventModelingFloatingPanelViewLazy />
              </React.Suspense>
            )}
            {floatingPanelView === 'graphTraversal' && (
              <PanelDisclosureGroup group={traversalSections.group}><section className="agentic-panel-tab-layout" aria-label="Graph traversal">
                <PanelTabHeader title="Graph traversal" actions={traversalSections.hasSections ? <ExpandCollapseAllButton allCollapsed={traversalSections.allCollapsed} onCollapseAll={traversalSections.collapseAll} onExpandAll={traversalSections.expandAll} /> : undefined} />
                <nav className="agentic-panel-tab-toolbar" aria-label="Traversal tools">
                  <button
                    type="button"
                    className="agentic-toolbar-item"
                    onClick={() => openOrchestratorWorkflowWorkspaceFile()}
                  >
                    Open `orchestrator/graphrag-workflow.jsonld`
                  </button>
                  <span className="agentic-toolbar-status">Geospatial</span>
                </nav>
                <div className="agentic-panel-tab-body">
                  <OrchestratorSettingsSection
                    graphRagCollapsed={orchestratorGraphRagCollapsed}
                    presetsCollapsed={orchestratorPresetsCollapsed}
                    editorCollapsed={orchestratorEditorCollapsed}
                    contextCollapsed={orchestratorContextCollapsed}
                    setGraphRagCollapsed={setOrchestratorGraphRagCollapsed}
                    setPresetsCollapsed={setOrchestratorPresetsCollapsed}
                    setEditorCollapsed={setOrchestratorEditorCollapsed}
                    setContextCollapsed={setOrchestratorContextCollapsed}
                    indexingCollapsed={orchestratorWorkflowIndexingCollapsed}
                    setIndexingCollapsed={setOrchestratorWorkflowIndexingCollapsed}
                    tracingCollapsed={orchestratorWorkflowTracingCollapsed}
                    setTracingCollapsed={setOrchestratorWorkflowTracingCollapsed}
                  />
                </div>
              </section></PanelDisclosureGroup>
            )}
            </>}
            </PanelFormDensityProvider>
            </SharedPanelTypographyContext.Provider>
          </section>}
    </FloatingPanelShell>
  )
}
