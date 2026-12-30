import { CollapsibleSection, ExpandCollapseAllButton, PanelDisclosureGroup, PanelTabHeader, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import ErrorBoundary from '@/components/ErrorBoundary'
import { useActiveGraphRenderData } from '@/hooks/useActiveGraphData'
import { useGraphStore } from '@/hooks/useGraphStore'
import { getIconSizeClass } from '@/lib/ui'
import { usePanelTypography } from '@/lib/ui/panelTypography'
import { UI_RESPONSIVE_FLOATING_PANEL_SCROLL_CLASSNAME } from '@/lib/ui/responsiveElementClasses'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { cn } from '@/lib/utils'
import { resolveXrMotionReferenceStage } from '@/features/three/xrSceneLibrary'
import { readXrMotionReferenceRuntime, subscribeXrMotionReferenceRuntime } from '@/features/three/xrMotionReferenceRuntime'
import { EnhancedLayerCatalogPanel } from '@/features/geospatial/EnhancedLayerCatalogPanel'
import type { GraphData, GraphNode } from '@/lib/graph/types'
import {
  MainPanelTypeIcon,
  getMainPanelTypeIconMeta,
  resolveMainPanelKtvTypeIconKey,
} from '@/features/panels/ui/mainPanelHelpIconLibrary'

type GeospatialPanelHostProps = {
  Section: typeof CollapsibleSection
  active?: boolean
  enhancedLayerCatalog?: React.ReactNode
  panelTypography?: unknown
  renderTypeIcon?: (args: { typeLabel: string }) => React.ReactNode
  snapshot?: unknown
  handlers?: unknown
}

const MissingGeospatialPanelHost = React.memo(function MissingGeospatialPanelHost(_props: GeospatialPanelHostProps) {
  return (
    <p className="agentic-panel-section-description" role="status">Geospatial panel unavailable</p>
  )
})

const GeospatialPanelHostLazy = React.lazy(async (): Promise<{ default: React.ComponentType<GeospatialPanelHostProps> }> => {
  const module = (await import('gympgrph')) as unknown as Record<string, unknown>
  const panelHost = module.GeospatialPanelHost as unknown
  if (!panelHost) return { default: MissingGeospatialPanelHost }
  return { default: panelHost as React.ComponentType<GeospatialPanelHostProps> }
})

const NearbyPlacesPanelLazy = React.lazy(() => import('@/features/maps/NearbyPlacesPanel'))

const readMapFeatureId = (node: unknown): string | null => {
  if (!node || typeof node !== 'object') return null
  const properties = (node as { properties?: unknown }).properties
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return null
  const id = String((properties as Record<string, unknown>).kgSourceFeatureId ?? '').trim()
  return id || null
}

const findMapFeatureNode = (graphData: GraphData | null | undefined, featureId: string): GraphNode | null => {
  return graphData?.nodes.find(node => {
    const properties = node.properties
    return String(properties.kgSourceFeatureId ?? properties.id ?? properties.poi_id ?? properties.poiId ?? '').trim() === featureId
  }) ?? null
}

export const GeoView = React.memo(function GeoView(props: {
  geospatialModeEnabled: boolean
  isEnablingGeospatial: boolean
  geospatialEnableError: string | null
  onEnableGeospatial: () => void
}) {
  const {
    geospatialModeEnabled,
    isEnablingGeospatial,
    geospatialEnableError,
    onEnableGeospatial,
  } = props
  const activeGraphData = useActiveGraphRenderData()
  const xrRuntime = React.useSyncExternalStore(
    subscribeXrMotionReferenceRuntime,
    readXrMotionReferenceRuntime,
    readXrMotionReferenceRuntime,
  )
  const selectedEnvironment = resolveXrMotionReferenceStage(xrRuntime.plan.stageId)
  const panelTypography = usePanelTypography()
  const geoSections = usePanelDisclosureGroup()
  const uiIconScale = useGraphStore(state => state.uiIconScale)
  const uiIconStrokeWidth = useGraphStore(state => state.uiIconStrokeWidth)
  const iconSizeClass = getIconSizeClass(uiIconScale)
  const geospatialSelectionContext = useGraphStore(useShallow(state => ({
    markdownDocumentName: String(state.markdownDocumentName || ''),
    markdownDocumentText: String(state.markdownDocumentText || ''),
    sourceFiles: state.sourceFiles,
    graphDataRevision: state.graphDataRevision || 0,
  })))
  const [selectedMapFeatureId, setSelectedMapFeatureId] = React.useState<string | null>(null)
  const mapFeatureSelectionGenerationRef = React.useRef(0)
  React.useLayoutEffect(() => () => { mapFeatureSelectionGenerationRef.current += 1 },
    [geospatialSelectionContext.markdownDocumentName])
  const gympgrphBridge = useGraphStore(
    useShallow(state => ({
      zoomState: state.zoomState,
      canvasRenderMode: state.canvasRenderMode,
      selectedNodeId: state.selectedNodeId,
      selectedNodeIds: state.selectedNodeIds,
      selectionSource: state.selectionSource,
      selectedEdgeId: state.selectedEdgeId,
      selectNode: state.selectNode,
      selectEdge: state.selectEdge,
      setSelectionSource: state.setSelectionSource,
      requestZoom: state.requestZoom,
      requestThreeCamera: state.requestThreeCamera,
      pushUiToast: state.pushUiToast,
      upsertUiToast: state.upsertUiToast,
      dismissUiToast: state.dismissUiToast,
    })),
  )
  const selectActiveMapFeature = React.useCallback(async (featureId: string): Promise<boolean> => {
    const generation = ++mapFeatureSelectionGenerationRef.current
    let targetNode = findMapFeatureNode(activeGraphData, featureId)
    if (!targetNode) {
      const [overlayModule, localPoiRuntime] = await Promise.all([
        import('@/features/geospatial/geospatialOverlayGraphData'),
        import('@/features/geospatial/localPoiDirectoryRuntime'),
      ])
      if (generation !== mapFeatureSelectionGenerationRef.current) return false
      const mapGraphData = overlayModule.buildGeospatialOverlayGraphData({
        graphData: activeGraphData,
        graphRevision: geospatialSelectionContext.graphDataRevision,
        markdownText: geospatialSelectionContext.markdownDocumentText,
        sourceDocumentPath: geospatialSelectionContext.markdownDocumentName,
        sourceFiles: geospatialSelectionContext.sourceFiles,
      })
      const localPoiGraphData = localPoiRuntime.buildLocalPoiDirectoryGraphData(
        localPoiRuntime.getLocalPoiDirectoryDatasetSnapshot(),
      )
      targetNode = findMapFeatureNode(localPoiGraphData
        ? overlayModule.mergeGraphDataUnique(mapGraphData, localPoiGraphData)
        : mapGraphData, featureId)
    }
    if (generation !== mapFeatureSelectionGenerationRef.current || !targetNode?.id) return false
    const { buildGrabMapsPoiRichMediaPreviewPayload, publishGrabMapsPoiRichMediaPreview, readGraphNodePoiDetail } =
      await import('@/features/geospatial/grabMapsPoiRichMedia')
    if (generation !== mapFeatureSelectionGenerationRef.current) return false
    const selection = useGraphStore.getState()
    gympgrphBridge.setSelectionSource('toolbar')
    gympgrphBridge.selectNode(String(targetNode.id))
    const detail = readGraphNodePoiDetail(targetNode, featureId)
    if (detail) {
      const { prepareSgPlanningArea, withSgPlanningArea } = await import('@/features/geospatial/sgPlanningAreas')
      await prepareSgPlanningArea(detail)
      if (generation !== mapFeatureSelectionGenerationRef.current) return false
      publishGrabMapsPoiRichMediaPreview(buildGrabMapsPoiRichMediaPreviewPayload({
        detail: withSgPlanningArea(detail),
        graphData: activeGraphData,
        selectedNodeId: selection.selectedNodeId,
        selectedNodeIds: selection.selectedNodeIds,
        openWidgetNodeIds: selection.openWidgetNodeIds,
        storyboardWidgetOpenWidgetNodeIds: selection.openWidgetNodeIdsByRenderer?.storyboard,
      }))
    }
    return true
  }, [activeGraphData, geospatialSelectionContext, gympgrphBridge.selectNode, gympgrphBridge.setSelectionSource])

  React.useEffect(() => {
    let cancelled = false
    const selectedNodeId = String(gympgrphBridge.selectedNodeId || '').trim()
    if (!selectedNodeId) {
      setSelectedMapFeatureId(null)
      return () => { cancelled = true }
    }
    const activeNode = Array.isArray(activeGraphData?.nodes)
      ? activeGraphData.nodes.find(node => String(node?.id || '') === selectedNodeId)
      : null
    const directFeatureId = readMapFeatureId(activeNode)
    if (directFeatureId) {
      setSelectedMapFeatureId(directFeatureId)
      return () => { cancelled = true }
    }
    const resolveSelection = async () => {
      const [overlayModule, localPoiRuntime] = await Promise.all([
        import('@/features/geospatial/geospatialOverlayGraphData'),
        import('@/features/geospatial/localPoiDirectoryRuntime'),
      ])
      const mapGraphData = overlayModule.buildGeospatialOverlayGraphData({
        graphData: activeGraphData,
        graphRevision: geospatialSelectionContext.graphDataRevision,
        markdownText: geospatialSelectionContext.markdownDocumentText,
        sourceDocumentPath: geospatialSelectionContext.markdownDocumentName,
        sourceFiles: geospatialSelectionContext.sourceFiles,
      })
      const localPoiGraphData = localPoiRuntime.buildLocalPoiDirectoryGraphData(
        localPoiRuntime.getLocalPoiDirectoryDatasetSnapshot(),
      )
      const graphWithLocalPoi = localPoiGraphData
        ? overlayModule.mergeGraphDataUnique(mapGraphData, localPoiGraphData)
        : mapGraphData
      const selectedNode = Array.isArray(graphWithLocalPoi.nodes)
        ? graphWithLocalPoi.nodes.find(node => String(node?.id || '') === selectedNodeId)
        : null
      if (!cancelled) setSelectedMapFeatureId(readMapFeatureId(selectedNode))
    }
    void resolveSelection().catch(() => {
      if (!cancelled) setSelectedMapFeatureId(null)
    })
    return () => { cancelled = true }
  }, [activeGraphData, geospatialSelectionContext, gympgrphBridge.selectedNodeId])
  const renderGeospatialTypeIcon = React.useCallback(({ typeLabel }: { typeLabel: string }) => {
    const iconKey = resolveMainPanelKtvTypeIconKey(typeLabel)
    const meta = getMainPanelTypeIconMeta(iconKey)
    const label = String(typeLabel || meta.label).trim() || meta.label
    return (
      <span
        className="inline-flex min-h-5 min-w-5 items-center justify-center"
        title={`${label}: ${meta.label}`}
        role="img"
        aria-label={label}
      >
        <MainPanelTypeIcon
          iconKey={iconKey}
          className={`${iconSizeClass} ${UI_THEME_TOKENS.text.secondary}`}
          strokeWidth={uiIconStrokeWidth}
          ariaHidden
        />
      </span>
    )
  }, [iconSizeClass, uiIconStrokeWidth])

  return (
    <PanelDisclosureGroup group={geoSections.group}><section className="agentic-panel-tab-layout" aria-label="Geospatial panel">
      <PanelTabHeader title="Geospatial" actions={geoSections.hasSections ? <ExpandCollapseAllButton allCollapsed={geoSections.allCollapsed} onExpandAll={geoSections.expandAll} onCollapseAll={geoSections.collapseAll} /> : undefined} />
      <div className="agentic-panel-tab-body">
        <section
          aria-label="Selected XR environment"
          data-kg-geo-xr-environment={selectedEnvironment.id}
          data-kg-geo-xr-environment-source="xr-motion-reference-runtime"
        >
          <CollapsibleSection title="XR environment" headingAs="h3" defaultCollapsed={false} flushTop>
            <div className="agentic-panel-section-content grid">
              <strong>{selectedEnvironment.label}</strong>
              <span className={UI_THEME_TOKENS.text.secondary}>
                {selectedEnvironment.environmentKind} · {selectedEnvironment.sizeMeters.join(' × ')} m · local authored stage
              </span>
              {selectedEnvironment.geospatialContext?.purpose === 'regional-viewport-only' ? (
                <span className={UI_THEME_TOKENS.text.tertiary} data-kg-geo-xr-context="regional-viewport-only">
                  {selectedEnvironment.geospatialContext.label} · local blockout preview only · no shot or structure geotags
                </span>
              ) : null}
            </div>
          </CollapsibleSection>
        </section>
        {geospatialModeEnabled ? (
          <ErrorBoundary>
            <React.Suspense
              fallback={
                <p className="agentic-panel-section-description" role="status">
                  Loading geospatial panel...
                </p>
              }
            >
              <section className={cn('min-h-0 flex-1', UI_RESPONSIVE_FLOATING_PANEL_SCROLL_CLASSNAME)}>
                <NearbyPlacesPanelLazy
                  onSelectMapFeature={selectActiveMapFeature}
                  selectedMapFeatureId={selectedMapFeatureId}
                  selectionSource={gympgrphBridge.selectionSource}
                />
                <CollapsibleSection title="Map settings" headingAs="h3" defaultCollapsed={false}>
                <GeospatialPanelHostLazy
                  Section={CollapsibleSection}
                  active
                  enhancedLayerCatalog={<EnhancedLayerCatalogPanel />}
                  panelTypography={panelTypography}
                  renderTypeIcon={renderGeospatialTypeIcon}
                  snapshot={{
                    graphData: activeGraphData,
                    zoomState: gympgrphBridge.zoomState,
                    canvasRenderMode: gympgrphBridge.canvasRenderMode,
                    selectedNodeId: gympgrphBridge.selectedNodeId,
                    selectedNodeIds: gympgrphBridge.selectedNodeIds,
                    selectedEdgeId: gympgrphBridge.selectedEdgeId,
                  }}
                  handlers={{
                    selectNode: gympgrphBridge.selectNode,
                    selectEdge: gympgrphBridge.selectEdge,
                    setSelectionSource: gympgrphBridge.setSelectionSource,
                    requestZoom: gympgrphBridge.requestZoom,
                    requestThreeCamera: gympgrphBridge.requestThreeCamera,
                    pushUiToast: gympgrphBridge.pushUiToast,
                    upsertUiToast: gympgrphBridge.upsertUiToast,
                    dismissUiToast: gympgrphBridge.dismissUiToast,
                  }}
                />
                </CollapsibleSection>
              </section>
            </React.Suspense>
          </ErrorBoundary>
        ) : (
          <section className="grid min-h-0 gap-[var(--agentic-control-padding-inline)]">
            <p className="agentic-panel-section-description">
              {isEnablingGeospatial
                ? 'Enabling Geospatial Mode...'
                : 'Enable Geospatial Mode to view this panel.'}
            </p>
            <section className="agentic-panel-section-content"><button
              type="button"
              className={cn('App-toolbar__btn', UI_THEME_TOKENS.button.text, UI_THEME_TOKENS.button.hoverBg)}
              onClick={onEnableGeospatial}
              disabled={isEnablingGeospatial}
            >
              {isEnablingGeospatial ? 'Enabling Geo...' : 'Enable Geospatial Mode'}
            </button></section>
            {geospatialEnableError ? (
              <p className="agentic-panel-section-content" role="alert">{geospatialEnableError}</p>
            ) : null}
          </section>
        )}
      </div>
    </section></PanelDisclosureGroup>
  )
})
