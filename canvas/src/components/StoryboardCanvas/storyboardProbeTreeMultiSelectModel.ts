import {
  PROBE_TREE_CARD_TYPES,
  normalizeProbeTreeSelectionOptions,
} from '@/features/agent-ready/probeTreeContract.mjs'
import { unwrapGraphCellValue } from '@/lib/graph/nodeProperties'
import type { JSONValue } from '@/lib/graph/types'

export type StoryboardProbeTreeMultiSelectModel = {
  options: Array<{ id: string; label: string }>
  allowOther: true
}

export function readStoryboardProbeTreeMultiSelectModel(
  properties: Record<string, JSONValue>,
): StoryboardProbeTreeMultiSelectModel | null {
  const variant = String(unwrapGraphCellValue(properties.probeTreeCardVariant) ?? '').trim()
  const selectionMode = String(unwrapGraphCellValue(properties.selectionMode) ?? '').trim()
  const { boundedMultiSelect } = PROBE_TREE_CARD_TYPES
  if (variant !== boundedMultiSelect.id || selectionMode !== boundedMultiSelect.selectionMode) return null
  if (unwrapGraphCellValue(properties.allowOther) !== true) return null
  const options = normalizeProbeTreeSelectionOptions(unwrapGraphCellValue(properties.selectionOptions))
  return options.length >= 2 ? { options, allowOther: true } : null
}
