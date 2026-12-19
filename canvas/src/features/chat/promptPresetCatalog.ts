import type { WorkspaceFs } from '@/features/workspace-fs/types'
import { listGatewayPresets, selectGatewayPreset } from './gatewayPresetCatalog'

export const PROMPT_PRESET_CATALOG_WORKSPACE_PATH = 'agentic-gateway/catalog/PROMPT-PRESETS.md' as const
export type PromptPresetActivation = 'source-backed-canvas' | 'chat-agent' | 'card-inline'
export type PromptPresetResponseMode = 'llm-chat-response' | 'native-chat-response'
export type PromptPresetInvocationMode = PromptPresetResponseMode | 'mcp-invocation'
export const PROMPT_PRESET_ACTIVE_LLM_CHAT_ROUTE = 'active Chat provider, endpoint, and model' as const
export const PROMPT_PRESET_ACTIVE_NATIVE_CHAT_ROUTE = 'active native shared runtime' as const
export const FLIGHT_SIM_PROMPT_PRESET_ID = 'flight-sim' as const
export const FLIGHT_SIM_PROMPT_PRESET_SOURCE_PATH = '/docs/workspace-seeds/agentic-graph-game-flight-sim-demo.md' as const
export const FLIGHT_SIM_PROMPT_PRESET_INVOCATION = '/flight.sim @canvas #flight operation=open' as const
export const FLIGHT_SIM_PROMPT_PRESET_MCP_TOOL = 'agentic-graph.control_local_flight_sim' as const

export type PromptPresetSummary = {
  id: string
  label: string
  slashCommand: `/${string}`
  runtimeCommand: `/${string}`
  description: string
  activation: PromptPresetActivation
  invocationModes: readonly [PromptPresetResponseMode, 'mcp-invocation']
  chatRoute: string
  executionSurface?: 'card-run'
  mcpTool: string
  mcpToken: `/${string}`
}
export type PromptPreset = PromptPresetSummary & {
  prompt: string
  sourcePath?: typeof FLIGHT_SIM_PROMPT_PRESET_SOURCE_PATH
  pendingSurfaces?: readonly string[]
}
export type PromptPresetCatalogResult =
  | { ok: true; presets: PromptPreset[]; sourcePath: typeof PROMPT_PRESET_CATALOG_WORKSPACE_PATH }
  | { ok: false; error: string }
export type PromptPresetResult =
  | { ok: true; preset: PromptPreset; sourcePath: typeof PROMPT_PRESET_CATALOG_WORKSPACE_PATH }
  | { ok: false; error: string }
export const isPromptPresetCatalogError = (result: PromptPresetCatalogResult | PromptPresetResult): result is { ok: false; error: string } => !result.ok

// The workspace argument is retained for callers during migration. It never overrides the owner.
export async function loadPromptPresetSummaries(): Promise<
  | { ok: true; presets: PromptPresetSummary[]; sourcePath: typeof PROMPT_PRESET_CATALOG_WORKSPACE_PATH }
  | { ok: false; error: string }
> {
  const result = await listGatewayPresets()
  if ('error' in result) return { ok: false, error: result.error }
  const presets: PromptPresetSummary[] = []
  for (const item of result.presets) {
    const [response, transport] = item.invocationModes
    if (!item.slashCommand.startsWith('/') || !item.runtimeCommand.startsWith('/') || !item.mcpToken.startsWith('/')
      || !['source-backed-canvas', 'chat-agent', 'card-inline'].includes(item.activation)
      || (response !== 'llm-chat-response' && response !== 'native-chat-response') || transport !== 'mcp-invocation'
      || item.mcpToken !== item.runtimeCommand) return { ok: false, error: `Invalid Gateway preset: ${item.id}` }
    presets.push({ ...item, slashCommand: item.slashCommand as `/${string}`, runtimeCommand: item.runtimeCommand as `/${string}`,
      mcpToken: item.mcpToken as `/${string}`, activation: item.activation as PromptPresetActivation,
      invocationModes: [response, transport], executionSurface: item.executionSurface === 'card-run' ? 'card-run' : undefined })
  }
  return { ok: true, presets, sourcePath: PROMPT_PRESET_CATALOG_WORKSPACE_PATH }
}
export async function loadPromptPresetCatalog(_workspace?: WorkspaceFs): Promise<PromptPresetCatalogResult> {
  const catalog = await loadPromptPresetSummaries()
  if ('error' in catalog) return catalog
  const presets: PromptPreset[] = []
  for (const item of catalog.presets) {
    const selected = await selectGatewayPreset(item.id)
    if ('error' in selected) return { ok: false, error: selected.error }
    presets.push({ ...item, prompt: selected.prompt })
  }
  return { ok: true, presets, sourcePath: catalog.sourcePath }
}
export async function loadPromptPreset(id: string, _workspace?: WorkspaceFs): Promise<PromptPresetResult> {
  const catalog = await loadPromptPresetSummaries()
  if ('error' in catalog) return catalog
  const preset = catalog.presets.find(item => item.id === id || item.slashCommand === id)
  if (!preset) return { ok: false, error: `Unknown Gateway preset: ${id}` }
  const selected = await selectGatewayPreset(preset.id)
  if ('error' in selected) return { ok: false, error: selected.error }
  return { ok: true, preset: { ...preset, prompt: selected.prompt }, sourcePath: catalog.sourcePath }
}
