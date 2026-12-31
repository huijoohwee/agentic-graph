import { AGENTIC_OS_PROBE_TREE_TOOL_NAMES, PROBE_TREE_DEFAULTS } from '@/features/agent-ready/probeTreeContract.mjs'
import { AGENTIC_GRAPH_PROBE_TREE_DOC_INVOCATION } from './agenticOsDocInvocations'

export { AGENTIC_GRAPH_PROBE_TREE_DOC_INVOCATION } from './agenticOsDocInvocations'

export const AGENTIC_OS_PROBE_TREE_GENERATE_TOOL_NAME: 'agentic-graph.probe.generate' = AGENTIC_OS_PROBE_TREE_TOOL_NAMES.generate
export const AGENTIC_OS_PROBE_TREE_SELECT_TOOL_NAME: 'agentic-graph.probe.select' = AGENTIC_OS_PROBE_TREE_TOOL_NAMES.select
export const AGENTIC_OS_PROBE_TREE_MAX_DEPTH: number = PROBE_TREE_DEFAULTS.maxDepth

export const AGENTIC_OS_PROBE_TREE_INVOCATION_TOKENS = [
  AGENTIC_GRAPH_PROBE_TREE_DOC_INVOCATION.slashCommand,
  AGENTIC_GRAPH_PROBE_TREE_DOC_INVOCATION.atToken,
  AGENTIC_GRAPH_PROBE_TREE_DOC_INVOCATION.hashToken,
] as const

export function buildAgenticGraphProbeTreePromptPreset(request = ''): string {
  const authoredRequest = String(request || '').trim()
  return [
    AGENTIC_GRAPH_PROBE_TREE_DOC_INVOCATION.slashCommand,
    authoredRequest || 'Generate 2-4 bounded, editable next-question cards from this Widget Card. Keep the source card unchanged, connect each candidate branch, and publish the branch summary to a separate Rich Media Panel.',
  ].join('\n\n')
}
