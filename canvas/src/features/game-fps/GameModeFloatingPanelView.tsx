import { ActionButton, ExpandCollapseAllButton, PanelDisclosureGroup, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import React from 'react'
import {
      MonitorSmartphone,
  ShieldAlert,
    Target,
} from 'lucide-react'
import { useGraphStore } from '@/hooks/useGraphStore'
import { useSourceFilesBootstrapReady } from '@/features/source-files/sourceFilesBootstrapReadiness'
import { openXrMediaLibrary } from '@/features/xr-v2/openXrMediaLibrary'
import { isGameModeDocumentReady } from './gameModeDocumentCapability'
import {
  renderAgenticOsInvocationKeywordChip,
} from '@/features/agentic-os/agenticOsInvocationChips'
import { useAgenticOsRemoteGrammarCatalog } from '@/features/agentic-os/agenticOsRemoteGrammarClient'
import { openMotionControlSurface } from '@/features/three/motionControlSurfaceRuntime'
import {
  controlXrSharedAssetControls,
  inspectXrSharedAssetControls,
  readXrSharedAssetControlRevision,
  subscribeXrSharedAssetControlRuntime,
} from '@/features/three/xrSharedAssetControlRuntime'
import { FlightSimTrainingSurfaceProjection } from '@/features/game-flight-sim/FlightSimTrainingSurfaceProjection'
import {
  FloatingPanelCatalogHeader,
  floatingPanelCatalogBodyClassName,
  floatingPanelCatalogSurfaceClassName,
} from '@/lib/ui/floatingPanelCatalogLayout'
import { renderMarkdownSigilInlineText } from '@/lib/ui/MarkdownSigilText'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { UI_INLINE_CHIP_GROUP_CLASSNAME } from '@/lib/ui/textLayout'
import { cn } from '@/lib/utils'
import {
  GAME_MODE_INVOCATION_BINDINGS,
  GAME_MODE_INVOCATION_COMMANDS,
  GAME_MODE_INVOCATION_SEMANTICS,
} from './gameModeMcpContract.mjs'
import {
  buildGameModeInvocation,
  controlLocalGameMode,
  type GameModeOperation,
} from './gameModeMcpRuntime'
import {
  readGameModeSnapshot,
  restartGameMode,
  subscribeGameModeSnapshot,
} from './gameModeRuntime'
import {
  readGameFpsSpatialProfile,
  readGameFpsSnapshot,
  subscribeGameFpsSnapshot,
} from './gameFpsRuntime'
import {
  GAME_FPS_SAVE_PATH,
  readGameFpsDecisionStore,
  resetGameFpsLocalSave,
  subscribeGameFpsDecisionStore,
} from './gameFpsDecisionStore'
import { gameFpsHorizontalDistance, hasGameFpsLineOfSight } from './gameFpsGeometry'
import { scoreGameFpsNpcActions } from './gameFpsNpcPolicy'

const GAME_MODE_GRAMMAR_SIGILS = ['/', '@', '#'] as const
const GAME_MODE_REQUIRED_TOKENS = Object.freeze([
  { token: GAME_MODE_INVOCATION_COMMANDS.control, kind: 'command' },
  { token: GAME_MODE_INVOCATION_BINDINGS.canvas, kind: 'binding' },
  { token: GAME_MODE_INVOCATION_SEMANTICS.gameplay, kind: 'semantic' },
])

function Invocation({ operation }: { operation: GameModeOperation }) {
  return (
    <code className={cn(UI_INLINE_CHIP_GROUP_CLASSNAME, 'min-w-0 overflow-hidden font-mono text-xs', UI_THEME_TOKENS.text.secondary)}>
      {renderMarkdownSigilInlineText(buildGameModeInvocation(operation), {
        renderKeywordChip: ({ value, className }) => renderAgenticOsInvocationKeywordChip({ value, className, sourceLink: false }),
      })}
    </code>
  )
}

export function GameModeFloatingPanelView({ children }: React.PropsWithChildren = {}) {
  const sections = usePanelDisclosureGroup()
  const graphData = useGraphStore(state => state.graphData)
  const markdownDocumentName = useGraphStore(state => state.markdownDocumentName)
  const markdownDocumentText = useGraphStore(state => state.markdownDocumentText)
  const sourceFilesBootstrapReady = useSourceFilesBootstrapReady()
  const gameModeDocumentReady = React.useMemo(
    () => isGameModeDocumentReady(),
    // These subscribed values invalidate readiness read from the imperative document owner.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graphData, markdownDocumentName, markdownDocumentText, sourceFilesBootstrapReady],
  )
  const gameMode = React.useSyncExternalStore(
    subscribeGameModeSnapshot,
    readGameModeSnapshot,
    readGameModeSnapshot,
  )
  const mission = React.useSyncExternalStore(
    subscribeGameFpsSnapshot,
    readGameFpsSnapshot,
    readGameFpsSnapshot,
  )
  const decisions = React.useSyncExternalStore(
    subscribeGameFpsDecisionStore,
    readGameFpsDecisionStore,
    readGameFpsDecisionStore,
  )
  const sharedAssetControlRevision = React.useSyncExternalStore(
    subscribeXrSharedAssetControlRuntime,
    readXrSharedAssetControlRevision,
    readXrSharedAssetControlRevision,
  )
  const grammarCatalog = useAgenticOsRemoteGrammarCatalog({ sigils: GAME_MODE_GRAMMAR_SIGILS })
  const pushUiToast = useGraphStore(state => state.pushUiToast)
  const [pendingOperation, setPendingOperation] = React.useState<GameModeOperation | 'reset-save' | null>(null)
  const sourceMetadataReady = grammarCatalog.hydration.status === 'fresh'
    && GAME_MODE_REQUIRED_TOKENS.every(required => grammarCatalog.entries.some(entry => entry.token === required.token && entry.kind === required.kind))

  const runControl = React.useCallback(async (operation: GameModeOperation) => {
    if (!gameModeDocumentReady && operation !== 'stop' && operation !== 'exit') {
      pushUiToast({
        id: `game-mode:${operation}:setup-required`,
        kind: 'warning',
        message: 'Open a workspace document before using Game Mode.',
      })
      return
    }
    setPendingOperation(operation)
    try {
      const result = await controlLocalGameMode({ operation })
      pushUiToast({
        id: `game-mode:${operation}:${result.ok ? 'ok' : 'error'}`,
        kind: result.ok ? 'success' : 'error',
        message: result.message,
      })
    } finally {
      setPendingOperation(null)
    }
  }, [gameModeDocumentReady, pushUiToast])

  const resetSave = React.useCallback(async () => {
    setPendingOperation('reset-save')
    try {
      const result = await resetGameFpsLocalSave()
      if (result.status === 'saved') {
        await restartGameMode()
        pushUiToast({ id: 'game-mode:reset-save:ok', kind: 'success', message: 'Local Game Mode Decisions reset explicitly.' })
      } else {
        pushUiToast({ id: 'game-mode:reset-save:error', kind: 'error', message: result.error || 'Local Decision reset failed.' })
      }
    } finally {
      setPendingOperation(null)
    }
  }, [pushUiToast])

  const switchCompanion = React.useCallback((target: 'motion-control' | 'xr-3d') => {
    const opened = openMotionControlSurface(target)
    pushUiToast({
      id: `game-mode:companion:${target}:${opened ? 'ok' : 'error'}`,
      kind: opened ? 'success' : 'error',
      message: opened
        ? `${target === 'motion-control' ? 'Motion Control' : 'XR Mode'} resumed through the shared XR surface owner.`
        : 'XR Mode is unavailable for this document.',
    })
  }, [pushUiToast])

  const sharedAssetControls = React.useMemo(
    () => inspectXrSharedAssetControls(),
    // External-store revisions intentionally invalidate this imperative snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mission.revision, sharedAssetControlRevision],
  )

  const selectActorTarget = React.useCallback((targetId: string) => {
    const result = controlXrSharedAssetControls({ operation: 'select-target', targetId })
    pushUiToast({
      id: `game-mode:actor-target:${targetId}:${result.ok ? 'ok' : 'error'}`,
      kind: result.ok ? 'success' : 'error',
      message: result.message,
    })
  }, [pushUiToast])

  const spatialProfile = readGameFpsSpatialProfile()
  const npcRows = mission.npcs.map(npc => {
    const playerDistance = gameFpsHorizontalDistance(mission.player, npc)
    const lineOfSight = hasGameFpsLineOfSight(mission.player, npc, spatialProfile.map)
    return {
      ...npc,
      playerDistance,
      lineOfSight,
      scores: scoreGameFpsNpcActions({ health: npc.health, playerDistance, lineOfSight }),
    }
  })
  const canUseWeapon = mission.phase === 'playing' && !mission.runtimeError
  const canSave = mission.phase === 'won' || mission.phase === 'lost'

  return (
    <PanelDisclosureGroup group={sections.group}><section
      className={floatingPanelCatalogSurfaceClassName()}
      aria-label="Game Mode"
      data-kg-game-mode-floating-panel="1"
      data-kg-game-mode-active={gameMode.active ? '1' : '0'}
      data-kg-game-mode-phase={mission.phase}
      data-kg-game-mode-simulation={gameMode.simulationStatus}
      data-kg-game-mode-mcp="agentic-graph.control_local_game_mode"
      data-kg-game-mode-capability={gameModeDocumentReady ? 'ready' : 'setup'}
    >
      <FloatingPanelCatalogHeader
        title="Game Mode"
        subtitle="Deterministic ECS gameplay"
        actionsLabel="Game Mode actions"
        trailingActions={sections.hasSections ? <ExpandCollapseAllButton allCollapsed={sections.allCollapsed} onExpandAll={sections.expandAll} onCollapseAll={sections.collapseAll} /> : undefined}
        actions={<>
          <ActionButton disabled={!gameModeDocumentReady || pendingOperation !== null || mission.phase !== 'stopped' || decisions.hydrationBlocked} onClick={() => void runControl('start')} data-kg-game-mode-start="1">
            Start
          </ActionButton>
          <ActionButton icon="Square" disabled={pendingOperation !== null || !gameMode.active} onClick={() => void runControl('stop')} data-kg-game-mode-stop="1">
            Stop
          </ActionButton>
        </>}
      />
      <section className={floatingPanelCatalogBodyClassName()}>
        {children}
        {!gameModeDocumentReady ? (
          <section className="agentic-collection-item" data-layout="card" role="status" data-kg-game-mode-setup="1">
            <b>Open a workspace document to start Game Mode.</b>
            <p className={UI_THEME_TOKENS.text.secondary}>Game Mode follows the active document and uses its authored XR scene when available. Other documents use the shared neutral scene.</p>
          </section>
        ) : null}
        {gameModeDocumentReady ? <>
        <section className="agentic-collection-item agentic-panel-metric-grid" data-layout="card" aria-label="Game Mode telemetry">
          <span><b>Status</b><br />{gameMode.launchStatus} · {gameMode.simulationStatus}</span>
          <span><b>Mission</b><br />{mission.phase}</span>
          <span><b>Surface</b><br />{gameMode.surfaceMode}</span>
          <span><b>Health</b><br />{mission.player.health}</span>
          <span><b>Ammo</b><br />{mission.ammo}/{mission.reserve}</span>
          <span><b>NPC alive</b><br />{mission.enemiesAlive}</span>
          <span><b>Tick</b><br />{mission.tick}</span>
          <span><b>Fire</b><br />{mission.fireResult}</span>
          <span><b>Decisions</b><br />{decisions.savedCount} saved</span>
        </section>

        <section className="agentic-collection-item" data-layout="card" aria-label="Game Mode runtime status">
          <p className="flex items-center gap-1 text-xs font-semibold"><MonitorSmartphone className="h-3.5 w-3.5" aria-hidden="true" /> Desktop, pointer, touch, Motion Control</p>
          <p className={cn('text-xs', UI_THEME_TOKENS.text.secondary)}>{gameMode.message}</p>
          {mission.phase === 'lost' || mission.phase === 'won' ? (
            <p className={cn('text-xs', UI_THEME_TOKENS.status.warning)} role="status" data-kg-game-mode-terminal-input="1">
              Mission ended. WASD pans the map; Restart to move the player again.
            </p>
          ) : null}
          {mission.phase === 'stopped' ? (
            <p className={cn('text-xs', UI_THEME_TOKENS.text.tertiary)} role="status" data-kg-game-mode-paused-input="1">
              Mission stopped. Select Start to resume WASD movement.
            </p>
          ) : null}
          <p className={cn('text-xs', UI_THEME_TOKENS.text.tertiary)}>One existing R3F Canvas · synchronous WebGL guard · fixed native Agentic ECS ticks · normalized slab AABB hitscan.</p>
          {mission.runtimeError ? <p className={cn('text-xs', UI_THEME_TOKENS.status.error)} role="alert" data-kg-game-mode-runtime-error="1"><ShieldAlert className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{mission.runtimeError}</p> : null}
          {decisions.error ? <p className={cn('break-words text-xs', UI_THEME_TOKENS.status.error)} role="alert" data-kg-game-mode-save-error="1">{decisions.error}</p> : null}
          <p className={cn('break-all text-xs', UI_THEME_TOKENS.text.tertiary)}>Decision owner · {GAME_FPS_SAVE_PATH}</p>
        </section>

        <section className={cn('grid grid-cols-3 gap-1 rounded border p-2', UI_THEME_TOKENS.panel.border, UI_THEME_TOKENS.panel.bg)} aria-label="Game Mode controls">
          <ActionButton disabled={!canUseWeapon} onClick={() => void runControl('fire')} data-kg-game-mode-action="fire">Fire</ActionButton>
          <ActionButton disabled={!canUseWeapon} onClick={() => void runControl('reload')} data-kg-game-mode-action="reload">Reload</ActionButton>
          <ActionButton icon="RotateCcw" disabled={pendingOperation !== null || decisions.hydrationBlocked} onClick={() => void runControl('restart')} data-kg-game-mode-action="restart">Restart</ActionButton>
          <ActionButton icon="Save" disabled={!canSave || pendingOperation !== null || decisions.hydrationBlocked} onClick={() => void runControl('save')} data-kg-game-mode-action="save">Save</ActionButton>
          {decisions.status === 'error' && !decisions.hydrationBlocked && decisions.retainedCount > 0 ? <ActionButton onClick={() => void runControl('save')} data-kg-game-mode-action="retry-save">Retry save</ActionButton> : null}
          {decisions.hydrationBlocked ? <ActionButton onClick={() => void resetSave()} data-kg-game-mode-action="reset-save">Reset local save</ActionButton> : null}
          <ActionButton disabled={!gameMode.active} onClick={() => void runControl('exit')} data-kg-game-mode-action="exit">Exit</ActionButton>
        </section>

        <section className="grid gap-1" aria-label="Game Mode mission NPCs" data-kg-game-mode-npc-scores="1">
          <header className="grid gap-0.5 px-1">
            <h3 className="agentic-panel-title">Mission NPCs</h3>
            <p className={cn('text-xs', UI_THEME_TOKENS.text.tertiary)}>Mission NPCs share the Geo+XR map. Scene subjects and props are managed in the existing Media panel.</p>
          </header>
          {npcRows.map(npc => (
            <article
              key={npc.id}
              className={cn(
                'agentic-collection-item',
                sharedAssetControls.selectedKind === 'npc' && sharedAssetControls.selectedTargetId === npc.id ? UI_THEME_TOKENS.button.activeBg : '',
              )}
              data-kg-game-mode-npc-row={npc.id}
              data-kg-xr-shared-asset-target={npc.id}
              data-kg-xr-shared-gameplay-npc-selected={sharedAssetControls.selectedKind === 'npc' && sharedAssetControls.selectedTargetId === npc.id ? '1' : undefined}
            >
              <header className="flex items-center justify-between gap-2 text-xs">
                <b>{npc.id}</b>
                <span>{npc.action} · {npc.health} HP</span>
                <button
                  type="button"
                  className="App-toolbar__btn size-6 justify-center p-0"
                  aria-label={`Select ${npc.id} for shared 3D for XR controls`}
                  aria-pressed={sharedAssetControls.selectedKind === 'npc' && sharedAssetControls.selectedTargetId === npc.id}
                  title={`Select ${npc.id}`}
                  onClick={() => selectActorTarget(npc.id)}
                  data-kg-game-mode-npc-shared-target={npc.id}
                >
                  <Target className="size-3.5" aria-hidden />
                </button>
              </header>
              <p className={UI_THEME_TOKENS.text.tertiary}>{npc.playerDistance.toFixed(1)} m · {npc.lineOfSight ? 'line of sight' : 'occluded'}</p>
              <p className={UI_THEME_TOKENS.text.secondary}>hold {npc.scores.hold} · alert {npc.scores.alert} · engage {npc.scores.engage} · flee {npc.scores.flee}</p>
            </article>
          ))}
        </section>

        <section className="agentic-collection-item" data-layout="card" aria-label="Game Mode companions">
          <h3 className="agentic-panel-title">Motion Control · XR Mode</h3>
          <div className="flex flex-wrap gap-1">
            <ActionButton onClick={() => switchCompanion('motion-control')} data-kg-game-mode-open-companion="motion-control">Motion Control</ActionButton>
            <ActionButton onClick={() => switchCompanion('xr-3d')} data-kg-game-mode-open-companion="xr">XR Mode</ActionButton>
            <ActionButton onClick={openXrMediaLibrary} title="Open Media → 3D for XR → Subjects & Props to add or remove scene assets" aria-label="Manage subjects and props in the shared Media library" data-kg-game-mode-manage-shared-subjects-props="1">Manage subjects &amp; props</ActionButton>
          </div>
          <p className={cn('text-xs', UI_THEME_TOKENS.text.tertiary)}>Select assets on the Geo+XR map. Add and remove them in the shared Media → 3D for XR → Subjects &amp; Props library.</p>
          <p className={cn('text-xs', UI_THEME_TOKENS.text.tertiary)}>On XR, Game Mode retains the paused authored scene while its first-person overlay owns camera and gameplay; exit resumes the shared controller owner.</p>
        </section>
        </> : null}

        <FlightSimTrainingSurfaceProjection surface="game-mode" />

        <section className="agentic-collection-item" data-layout="card" data-kg-game-mode-invocations="shared-catalog">
          <h3 className="agentic-panel-title">MCP · / · @ · #</h3>
          {!sourceMetadataReady ? <p className={cn('text-xs', UI_THEME_TOKENS.text.tertiary)}>Agentic OS Game Mode metadata is {grammarCatalog.hydration.status}; native invocation remains ready.</p> : null}
          <Invocation operation="open" />
          <Invocation operation="start" />
          <Invocation operation="fire" />
          <Invocation operation="save" />
          <p className={cn('text-xs', UI_THEME_TOKENS.text.tertiary)}>WebMCP · agentic-graph.control_local_game_mode</p>
        </section>
      </section>
    </section></PanelDisclosureGroup>
  )
}

export default GameModeFloatingPanelView
