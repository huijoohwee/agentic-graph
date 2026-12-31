import type { StoryboardCardModel } from '@/components/StoryboardCanvas/storyboardModel'
import { useGraphStore } from '@/hooks/useGraphStore'
import type { UiToastInput } from '@/hooks/store/store-types/core'
import { disableAutoZoomModesForUserGesture } from '@/lib/canvas/auto-zoom-modes'
import type { GraphData } from '@/lib/graph/types'
import { unwrapGraphCellValue } from '@/lib/graph/nodeProperties'
import { seedMissingFlowWidgetPinnedByIds } from '@/lib/storyboardWidget/flowWidgetPinnedState'
import { PROBE_TREE_CARD_LABEL } from '@/features/agent-ready/probeTreeContract.mjs'
import { readGraphNodeProperties } from '@/lib/cards/graphNodeCardFields'
import {
  AGENTIC_OS_PROBE_TREE_GENERATE_TOOL_NAME,
  AGENTIC_OS_PROBE_TREE_INVOCATION_TOKENS,
} from '@/features/agentic-os/probeTreePromptPreset'

type ProbeTreeResultKind = 'success' | 'neutral' | 'warning'

export type ProbeTreeBranchCardMaterializationResult = {
  graphData: GraphData | null
  changed: boolean
  kind: ProbeTreeResultKind
  message: string
  materializedNodeIds: string[]
  invocationText: string
}

type ProbeTreeRevealResult = ProbeTreeBranchCardMaterializationResult & { changed: false }

const cleanPromptValue = (value: unknown, maxLength = 180): string => (
  String(unwrapGraphCellValue(value) ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength)
)

const readGraphIdentity = (value: unknown): string => cleanPromptValue(value, 240)

const buildSelectedCardPromptContext = (card?: StoryboardCardModel | null): string => {
  if (!card) return 'Generate selectable Probe-Tree next-step cards for the active canvas context.'
  const lines = [
    `Selected card id: ${cleanPromptValue(card.id, 80)}`,
    `Selected card title: ${cleanPromptValue(card.title || card.id)}`,
    card.lane ? `Selected card lane: ${cleanPromptValue(card.lane, 80)}` : '',
    card.typeLabel ? `Selected card type: ${cleanPromptValue(card.typeLabel, 80)}` : '',
    card.summary ? `Selected card summary: ${cleanPromptValue(card.summary)}` : '',
    card.action ? `Selected card action: ${cleanPromptValue(card.action)}` : '',
    card.prompt ? `Selected card prompt: ${cleanPromptValue(card.prompt)}` : '',
  ].filter(Boolean)
  return [
    'Generate selectable Probe-Tree next-step cards from this selected card.',
    ...lines,
  ].join(' ')
}

export function resolveProbeTreeCardMaterializationRequestText(card?: StoryboardCardModel | null): string {
  return [
    AGENTIC_OS_PROBE_TREE_GENERATE_TOOL_NAME,
    buildSelectedCardPromptContext(card),
    'Return the AI/LLM response as `response.structuredContent.cards` so the canvas response projector can materialize editable branch cards for the user to select next steps.',
  ].join(' ')
}

export function revealProbeTreeBranchCardsOnCanvas(nodeIds: readonly string[]): void {
  const ids = Array.from(new Set(nodeIds.map(id => String(id || '').trim()).filter(Boolean)))
  if (ids.length === 0) return
  const store = useGraphStore.getState()
  disableAutoZoomModesForUserGesture(store)
  const nextPinnedById = seedMissingFlowWidgetPinnedByIds({
    pinnedById: store.flowWidgetPinnedByNodeId,
    nodeIds: ids,
    pinned: true,
  })
  if (nextPinnedById) store.setFlowWidgetPinnedByNodeId(nextPinnedById)
  store.selectNodesExpanded({ nodeIds: ids, activeNodeId: ids[0] })
}

export function materializeProbeTreeBranchCards(args: {
  graphData: GraphData | null | undefined
  card?: StoryboardCardModel | null
}): ProbeTreeRevealResult {
  const invocationText = resolveProbeTreeCardMaterializationRequestText(args.card)
  if (!args.graphData || !args.card || !invocationText) {
    return {
      graphData: args.graphData || null,
      changed: false,
      kind: 'warning',
      message: 'Probe-Tree needs an active graph card.',
      materializedNodeIds: [],
      invocationText,
    }
  }

  const graphData = args.graphData
  const card = args.card
  const parent = (graphData.nodes || []).find(node => readGraphIdentity(node.id) === card.id) || null
  if (!parent) {
    return {
      graphData,
      changed: false,
      kind: 'warning',
      message: 'Probe-Tree could not resolve the selected card in the active graph.',
      materializedNodeIds: [],
      invocationText,
    }
  }

  const parentNodeId = readGraphIdentity(parent.id) || card.id
  const materializedNodeIds = (graphData.nodes || []).filter(node => {
    const properties = readGraphNodeProperties(node)
    return readGraphIdentity(properties.parentNodeId || properties.parentGraphNodeId) === parentNodeId
      && readGraphIdentity(properties.cardTypeLabel) === PROBE_TREE_CARD_LABEL
      && readGraphIdentity(properties.probeTreeResponseMode) === 'llm-contract'
  }).map(node => readGraphIdentity(node.id)).filter(Boolean)
  const hasAcceptedCards = materializedNodeIds.length > 0

  return {
    graphData,
    changed: false,
    kind: hasAcceptedCards ? 'neutral' : 'warning',
    message: hasAcceptedCards
      ? 'Probe-Tree revealed the accepted model-backed branches for this card.'
      : 'Probe-Tree does not create hardcoded preview branches. Run the selected Widget Card to generate 2-4 context-specific branches.',
    materializedNodeIds,
    invocationText,
  }
}

export function invokeProbeTreeFromStoryboardToolbar(args: {
  card?: StoryboardCardModel | null
  graphData: GraphData | null | undefined
  upsertUiToast: (toast: UiToastInput) => void
}): ProbeTreeRevealResult {
  disableAutoZoomModesForUserGesture(useGraphStore.getState())
  const result = materializeProbeTreeBranchCards({ graphData: args.graphData, card: args.card })
  if (result.materializedNodeIds.length > 0) {
    revealProbeTreeBranchCardsOnCanvas(result.materializedNodeIds)
  }
  args.upsertUiToast({
    id: 'probe-tree:toolbar-materialize',
    kind: result.kind,
    message: result.message,
    dismissible: result.kind !== 'success',
    ttlMs: result.kind === 'success' ? 2600 : 4000,
  })
  return result
}
