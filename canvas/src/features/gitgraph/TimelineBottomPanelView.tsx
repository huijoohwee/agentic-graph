import React from 'react'
import { useSourceGeospatialContext } from '@/features/evidence-analysis/geospatialSource'

const SourceGeospatialTimelinePanel = React.lazy(() => import('@/features/evidence-analysis/SourceGeospatialTimelinePanel').then(module => ({ default: module.SourceGeospatialTimelinePanel })))
import { GanttTimelineTransportPanel } from './GanttTimelineTransportPanel'
import type { VideoSequenceTimelineInsertedLane } from '@/components/timeline/VideoSequenceTimelineLanes'
import { useMermaidGanttDocument } from './useMermaidGanttDocument'
import { useStoryboardWidgetDiagramSelectionBridge } from './useStoryboardWidgetDiagramSelectionBridge'
import { useGraphStore } from '@/hooks/useGraphStore'
import { useMarkdownExplorerStore } from '@/features/markdown-explorer/store'
import { SUPPLY_CHAIN_OVERVIEW_WORKSPACE_PATH } from '@/features/supply-chain/supplyChainOverviewSource'
import { XrCameraMotionSection } from '@/features/three/XrCameraMotionSection'
import { readXrMotionReferenceRuntime, subscribeXrMotionReferenceRuntime } from '@/features/three/xrMotionReferenceRuntime'
import { resolveXrStageObjects } from '@/features/three/xrSceneLibrary'
import { XrSubjectTransformEditor } from '@/features/three/XrSubjectTransformEditor'
import { resolveXrDocumentStageAuthority } from '@/features/three/xrSceneDocumentReadiness'
import { useWarehouseInspectionMode } from '@/features/python-learning/useWarehouseInspectionMode'
import { activateXrSceneSurface } from '@/features/three/xrSceneSurfaceRuntime'
import {
  readCitySimSnapshot,
  startCitySim,
  stopCitySim,
  subscribeCitySimSnapshot,
} from '@/features/game-city-sim/citySimRuntime'
import {
  readGameModeSnapshot,
  startGameMode,
  stopGameMode,
  subscribeGameModeSnapshot,
} from '@/features/game-fps/gameModeRuntime'
import { readGameFpsSnapshot, subscribeGameFpsSnapshot } from '@/features/game-fps/gameFpsRuntime'
import { extractYamlFrontmatterHeaderBlock } from '@/lib/markdown/frontmatter'

const SemanticObjectInspector = React.lazy(() => import('@/features/xr-v2/SemanticSpacePanel').then(module => ({ default: module.SemanticSpacePanel })))
const SequenceTimeline = React.lazy(() => import('@/features/sequence/SequenceTimeline').then(module => ({ default: module.SequenceTimeline })))
const CinemaShotTimeline = React.lazy(() => import('@/features/cinema/CinemaShotTimeline').then(module => ({ default: module.CinemaShotTimeline })))
const WarehouseTimelinePanel = React.lazy(() => import('@/features/python-learning/WarehouseTimelinePanel').then(module => ({ default: module.WarehouseTimelinePanel })))
const SupplyChainTimelinePanel = React.lazy(() => import('@/features/supply-chain/SupplyChainTimelinePanel').then(module => ({ default: module.SupplyChainTimelinePanel })))

function hasCinemaTimelineSource(sourceText: string): boolean {
  const yamlText = extractYamlFrontmatterHeaderBlock(sourceText)?.yamlText || ''
  return /^planned_cinema_demo:\s*$/m.test(yamlText)
}

function MediaTimelineBottomPanelView({ compact, runtimeDurationSeconds, runtimeFrameRate, timelineInsertedLanes = [] }: {
  compact: boolean
  runtimeDurationSeconds?: number
  runtimeFrameRate?: number
  timelineInsertedLanes?: readonly VideoSequenceTimelineInsertedLane[]
}) {
  const { code: mediaGanttCode, ganttModel, graphData } = useMermaidGanttDocument({ purpose: 'media' })
  const { handleDiagramSelectedRowKeyChange } = useStoryboardWidgetDiagramSelectionBridge({ graphData, diagramModel: ganttModel, kind: 'gantt' })
  return <GanttTimelineTransportPanel code={mediaGanttCode} compact={compact} mode="media"
    runtimeDurationSeconds={runtimeDurationSeconds} runtimeFrameRate={runtimeFrameRate}
    timelineInsertedLanes={timelineInsertedLanes} onSelectedRowKeyChange={handleDiagramSelectedRowKeyChange} />
}

function LiveGeoXrSimulationTimeline() {
  const city = React.useSyncExternalStore(subscribeCitySimSnapshot, readCitySimSnapshot, readCitySimSnapshot)
  const gameMode = React.useSyncExternalStore(subscribeGameModeSnapshot, readGameModeSnapshot, readGameModeSnapshot)
  const game = React.useSyncExternalStore(subscribeGameFpsSnapshot, readGameFpsSnapshot, readGameFpsSnapshot)
  const [pending, setPending] = React.useState<'city' | 'game' | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const cityVisible = city.active || city.phase === 'running'
  const gameVisible = cityVisible || gameMode.active || gameMode.simulationStatus === 'running' || game.phase === 'playing'
  const live = cityVisible || gameVisible

  const run = React.useCallback(async (track: 'city' | 'game', action: () => unknown | Promise<unknown>) => {
    setPending(track)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setPending(null)
    }
  }, [])

  const openMedia = () => activateXrSceneSurface({ panelView: 'media', openPanel: true, timeline: true })
  if (!live) {
    return (
      <section className="grid gap-[var(--agentic-control-padding-inline)]" data-kg-xr-timeline-empty-state="1">
        <p className="agentic-panel-section-description" role="status">No authored XR scene is active. Use the shared Media library to stage an environment or add a subject, then edit it here.</p>
        <div className="agentic-panel-section-content">
          <button
            type="button"
            className="App-toolbar__btn"
            onClick={openMedia}
            data-kg-xr-timeline-open-media="1"
          >Open Media · 3D for XR</button>
        </div>
      </section>
    )
  }

  const gameRunning = gameMode.simulationStatus === 'running' || game.phase === 'playing'
  const cityTreasury = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' })
    .format(city.city.treasuryCents / 100)

  return (
    <section className="agentic-panel-section-content grid gap-[var(--agentic-control-padding-inline)]" aria-label="Live Geo+XR simulation timeline" data-kg-xr-live-timeline="1">
      <header className="grid gap-1">
        <b>Live simulation timeline</b>
        <p className="opacity-70">Current City and Game Mode ticks on the shared Geo+XR map. Controls operate the existing simulations.</p>
      </header>
      {cityVisible ? (
        <article className="grid gap-1 rounded border p-2" data-kg-xr-timeline-track="city">
          <header className="flex items-center justify-between gap-2">
            <b>City Simulation</b>
            <span>Tick {city.city.tick} · {city.phase}</span>
          </header>
          <div className="flex flex-wrap gap-x-3 gap-y-1 opacity-80">
            <span>Population {city.city.population.toLocaleString()}</span>
            <span>Treasury {cityTreasury}</span>
            <span>{city.city.parcels.filter(parcel => parcel.zone !== 'unzoned').length}/{city.city.parcels.length} POIs zoned</span>
          </div>
          <div>
            <button
              type="button"
              className="App-toolbar__btn"
              disabled={pending !== null}
              onClick={() => void run('city', city.phase === 'running' ? stopCitySim : () => startCitySim({ openPanel: false }))}
              data-kg-xr-timeline-city-action={city.phase === 'running' ? 'stop' : 'start'}
            >{city.phase === 'running' ? 'Stop City ticks' : 'Start City ticks'}</button>
          </div>
        </article>
      ) : null}
      {gameVisible ? (
        <article className="grid gap-1 rounded border p-2" data-kg-xr-timeline-track="game-mode">
          <header className="flex items-center justify-between gap-2">
            <b>Game Mode</b>
            <span>Tick {game.tick} · {gameMode.active ? gameMode.simulationStatus : 'inactive'}</span>
          </header>
          <div className="flex flex-wrap gap-x-3 gap-y-1 opacity-80">
            <span>Player {game.player.health} HP</span>
            <span>{game.npcs.length} actors</span>
            <span>{game.enemiesAlive} active</span>
          </div>
          <div>
            <button
              type="button"
              className="App-toolbar__btn"
              disabled={pending !== null}
              onClick={() => void run('game', gameRunning ? stopGameMode : () => startGameMode({ openPanel: false }))}
              data-kg-xr-timeline-game-action={gameRunning ? 'stop' : 'start'}
            >{gameRunning ? 'Stop Game Mode' : 'Start Game Mode'}</button>
          </div>
        </article>
      ) : null}
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <div>
        <button
          type="button"
          className="App-toolbar__btn"
          onClick={openMedia}
          data-kg-xr-timeline-open-media="1"
        >Open Media · 3D for XR</button>
      </div>
    </section>
  )
}

/** One object inspector shared by Media and Timeline, including the same stale-draft fences. */
export function XrObjectInspector({ emptyMessage = '' }: { emptyMessage?: string }) {
  const semanticSelection = useGraphStore(state => state.canvasRenderMode === '3d' ? state.graphData?.nodes.find(node => node.id === state.selectedNodeId && node.type === 'semantic-space-entity') : null)
  const runtime = React.useSyncExternalStore(subscribeXrMotionReferenceRuntime, readXrMotionReferenceRuntime, readXrMotionReferenceRuntime)
  const hasTarget = runtime.plan.subjects.some(subject => subject.id === runtime.selectedShotTargetId)
    || resolveXrStageObjects(runtime.plan.stageId).some(object => object.id === runtime.selectedShotTargetId)
  if (semanticSelection) return <React.Suspense fallback={<p className="agentic-panel-section-description" role="status">Opening object inspector…</p>}><SemanticObjectInspector key={semanticSelection.id} inspectorOnly entityId={String(semanticSelection.properties?.entityId || '')} spaceId={String(semanticSelection.properties?.spaceId || '')} /></React.Suspense>
  return hasTarget ? <XrSubjectTransformEditor /> : emptyMessage ? <p role="status" className="agentic-panel-section-description">{emptyMessage}</p> : null
}

export function TimelineBottomPanelView({ compact = false }: { compact?: boolean }) {
  const sourceText = useGraphStore(state => state.markdownDocumentText || '')
  const supplyChainOverviewActive = useMarkdownExplorerStore(state => state.activePath === SUPPLY_CHAIN_OVERVIEW_WORKSPACE_PATH)
  const sourceContext = useSourceGeospatialContext()
  const cinemaSource = React.useMemo(() => hasCinemaTimelineSource(sourceText), [sourceText])
  const sequenceContext = useGraphStore(state => state.canvasRenderMode === '2d' && ['sequence', 'sequenceMermaid'].includes(state.canvas2dRenderer))
  const { available: warehouseTimelineAvailable } = useWarehouseInspectionMode()
  const xrTimelineContext = useGraphStore(state => state.canvasRenderMode === '3d' && state.canvas3dMode === 'xr')
  const stageAuthority = useGraphStore(state => resolveXrDocumentStageAuthority(state))
  if (supplyChainOverviewActive) return <React.Suspense fallback={<p className="agentic-panel-section-description" role="status">Opening supply-chain Timeline…</p>}><SupplyChainTimelinePanel compact={compact} /></React.Suspense>
  if (sourceContext) return <React.Suspense fallback={<p className="agentic-panel-section-description" role="status">Opening source Timeline…</p>}><SourceGeospatialTimelinePanel compact={compact} /></React.Suspense>
  if (warehouseTimelineAvailable) return <React.Suspense fallback={<p className="agentic-panel-section-description" role="status">Opening warehouse timeline…</p>}><WarehouseTimelinePanel compact={compact} /></React.Suspense>
  if (cinemaSource) return <React.Suspense fallback={<p className="agentic-panel-section-description" role="status">Opening cinema shot Timeline…</p>}>
    <CinemaShotTimeline sourceText={sourceText} compact={compact} xrTimeline={Boolean(xrTimelineContext && stageAuthority)}>
      {timelineInsertedLanes => xrTimelineContext && stageAuthority
        ? <><XrCameraMotionSection supplementalTimelineLanes={timelineInsertedLanes} /><XrSubjectTransformEditor /></>
        : <MediaTimelineBottomPanelView compact={compact} timelineInsertedLanes={timelineInsertedLanes} />}
    </CinemaShotTimeline>
  </React.Suspense>
  if (xrTimelineContext && !stageAuthority) return <LiveGeoXrSimulationTimeline />
  if (xrTimelineContext) return (
    <section className="min-w-0">
      <XrSubjectTransformEditor />
      <XrCameraMotionSection />
    </section>
  )
  if (sequenceContext) return <React.Suspense fallback={<p className="agentic-panel-section-description" role="status">Opening sequence timeline…</p>}><SequenceTimeline /></React.Suspense>
  return <MediaTimelineBottomPanelView compact={compact} />
}
