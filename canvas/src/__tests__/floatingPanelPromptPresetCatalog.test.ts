import React, { act } from 'react'
import { LiveCanvasHeroPromptPresetPicker } from '@/features/agentic-os/LiveCanvasHeroPromptPresetPicker'
import { createRoot } from 'react-dom/client'

import { createPresetWorkspace } from '@/__tests__/floatingPanelChatVideoPreset.test'
import {
  isPromptPresetCatalogError,
  FLIGHT_SIM_PROMPT_PRESET_INVOCATION,
  FLIGHT_SIM_PROMPT_PRESET_MCP_TOOL,
  FLIGHT_SIM_PROMPT_PRESET_SOURCE_PATH,
  loadPromptPreset,
  loadPromptPresetCatalog,
  PROMPT_PRESET_CATALOG_WORKSPACE_PATH,
} from '@/features/chat/promptPresetCatalog'
import {
  buildPromptPresetChatInvocationCatalogEntries,
  resolveChatInvocationCatalogEntryInsertionText,
} from '@/features/chat/chatInvocationRegistry'
import { FloatingPanelPromptPresetsView } from '@/features/toolbar/FloatingPanelPromptPresetsView'
import { FloatingPanelSkillsCommandsView } from '@/features/toolbar/FloatingPanelSkillsCommandsView'
import { loadPromptPresetForCommand } from '@/features/chat/promptPresetSelectionRuntime'
import { registerPinnedAgenticOsDictionaryCatalogForTest } from '@/__tests__/helpers/pinnedAgenticOsDictionary'
import { resetAgenticOsRemoteGrammarCatalogForTests } from '@/features/agentic-os/agenticOsRemoteGrammarClient'
import { clearSkillsCommandsMcpTarget, readSkillsCommandsMcpTarget } from '@/features/agentic-os/skillsCommandsMcpTarget'
import { resetWorkspaceSeedProviderStorageCacheForTests } from '@/features/workspace-fs/workspaceSeedProviderStorageCache'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { mountReactRoot, unmountReactRoot, waitForFrames } from '@/tests/lib/reactRootHarness'

export async function testFloatingPanelChatPromptPresetCatalogLoadsChatAndMcpPresets() {
  const catalog = await loadPromptPresetCatalog()
  if ('error' in catalog) throw Error(catalog.error)
  const ids = catalog.presets.map(preset => preset.id)
  const aliases = catalog.presets.map(preset => preset.slashCommand)
  if (new Set(ids).size !== ids.length || new Set(aliases).size !== aliases.length) throw Error('Ambiguous Gateway catalog')
  for (const preset of catalog.presets) {
    if (preset.mcpToken !== preset.runtimeCommand || !preset.prompt) throw Error('Invalid Gateway route: ' + preset.id)
  }
}
export async function testHomePromptPresetCatalogUsesCanonicalPublishedStorage() {
  const selected = await loadPromptPreset('launch-copilot')
  if ('error' in selected || !selected.preset.prompt.startsWith('/launch-copilot outline reference')) throw Error('Invalid Gateway selection')
}
export async function testHomePromptPresetCatalogUsesCanonicalRepoLocalDocsSource() {
  const workspace = await createPresetWorkspace()
  const selected = await loadPromptPreset('video-agent', workspace)
  workspace.readFileText = async () => 'local override'
  const after = await loadPromptPreset('video-agent', workspace)
  if (JSON.stringify(selected) !== JSON.stringify(after)) throw Error('Workspace overrode Gateway catalog')
}
export async function testFloatingPanelChatPromptPresetCatalogRejectsInvocationRouteDrift() {
  const result = await loadPromptPreset('/missing-preset')
  if (!('error' in result)) throw Error('Unknown preset was admitted')
}

export async function testFloatingPanelPromptPresetsViewRendersAndInvokesAgentChoices() {
  const workspace = await createPresetWorkspace()
  const catalog = await loadPromptPresetCatalog(workspace)
  if (isPromptPresetCatalogError(catalog)) throw new Error(catalog.error)
  await verifySkillsCommandPresetRouting(catalog)
  await verifyCatalogRecovery(catalog)
  const { dom, restore } = initJsdomHarness()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  const invokedPrompts: string[] = []
  try {
    await mountReactRoot(root, React.createElement(FloatingPanelPromptPresetsView, { runtime: {
      loadCatalog: async () => catalog,
      loadPrompt: async id => {
        const result = await loadPromptPreset(id, workspace)
        return isPromptPresetCatalogError(result) ? { ok: false as const, error: result.error } : { ok: true as const, prompt: result.preset.prompt }
      },
      invokePrompt: prompt => { invokedPrompts.push(prompt); return true },
    } }), { window: dom.window as unknown as Window, frames: 4 })
    const rows = [...container.querySelectorAll<HTMLButtonElement>('button[data-kg-prompt-preset-row]')]
    if (rows.map(row => row.dataset.kgPromptPresetRow).join(',') !== catalog.presets.map(preset => preset.id).join(',')) throw new Error(`unexpected rendered preset rows ${rows.map(row => row.dataset.kgPromptPresetRow).join(',')}`)
    const tokens = [...container.querySelectorAll<HTMLElement>('[data-kg-prompt-preset-token-chip]')].map(token => token.textContent?.trim())
    if (tokens.join(',') !== catalog.presets.map(preset => preset.slashCommand).join(',')) throw new Error(`unexpected prompt preset invocation tokens ${tokens.join(',')}`)
    const chatPresets = catalog.presets.filter(preset => preset.executionSurface !== 'card-run')
    for (const row of rows.filter(row => chatPresets.some(preset => preset.id === row.dataset.kgPromptPresetRow))) { await act(async () => { row.click() }); await waitForFrames(dom.window as unknown as Window, 3) }
    if (invokedPrompts.length !== chatPresets.length) throw new Error(`expected each preset to invoke Chat, got ${invokedPrompts.length}`)
    for (const [index, preset] of chatPresets.entries()) if (!invokedPrompts[index]?.startsWith(preset.runtimeCommand)) throw new Error(`expected ${preset.id} to invoke its complete centralized prompt, got ${invokedPrompts[index]}`)
  } finally {
    await unmountReactRoot(root, { window: dom.window as unknown as Window })
    restore()
  }
}

async function verifySkillsCommandPresetRouting(catalog: Exclude<Awaited<ReturnType<typeof loadPromptPresetCatalog>>, { ok: false }>) {
  const preset = catalog.presets.find(entry => entry.id === 'launch-copilot')!
  const runtime = { loadCatalog: async () => catalog, loadPrompt: async () => ({ ok: true as const, prompt: preset.prompt }) }
  const resolved = await loadPromptPresetForCommand('/launch-copilot', runtime)
  if (!resolved || 'error' in resolved || !resolved.prompt.startsWith('/launch-copilot outline reference')) {
    throw new Error('Expected the authored reference-only outline for Launch Copilot')
  }
  if (await loadPromptPresetForCommand('/not-a-preset', runtime) !== null) throw new Error('Unrelated commands must retain their existing route')
  const ambiguous = await loadPromptPresetForCommand('/launch-copilot', {
    ...runtime, loadCatalog: async () => ({ ...catalog, presets: [...catalog.presets, { ...preset, id: 'another-choice' }] }),
  })
  if (!ambiguous || !('error' in ambiguous)) throw new Error('Ambiguous presets require an explicit choice')
  const missing = await loadPromptPresetForCommand('/launch-copilot', {
    ...runtime, loadCatalog: async () => ({ ok: false, error: 'Catalog unavailable' }),
  })
  if (!missing || !('error' in missing)) throw new Error('Missing source must fail closed')

  const { dom, restore } = initJsdomHarness()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const opened: string[] = [], pending: Array<() => void> = []
  let deferred = false, mounted = true, executionCalls = 0
  resetAgenticOsRemoteGrammarCatalogForTests()
  registerPinnedAgenticOsDictionaryCatalogForTest()
  clearSkillsCommandsMcpTarget()
  try {
    await mountReactRoot(root, React.createElement(FloatingPanelSkillsCommandsView, {
      promptRuntime: { ...runtime, loadPrompt: () => deferred
        ? new Promise<Awaited<ReturnType<typeof runtime.loadPrompt>>>(resolve => pending.push(() => resolve({ ok: true, prompt: preset.prompt })))
        : runtime.loadPrompt() },
      openPrompt: prompt => { opened.push(prompt); return true },
      executeTarget: async () => { executionCalls += 1; throw new Error('Selection cannot execute') },
    }), { window: dom.window as unknown as Window, frames: 3 })
    const row = container.querySelector<HTMLElement>('[data-kg-skill-command-token="/launch-copilot"]')
    if (!row) throw new Error('Launch Copilot must be discoverable in the pinned source catalog')
    await act(async () => { row.click() })
    if (opened.length !== 1 || opened[0] !== preset.prompt || readSkillsCommandsMcpTarget().status !== 'idle') {
      throw new Error('A native Chat command must seed the shared preset without entering MCP execution')
    }
    opened.length = 0
    deferred = true
    await act(async () => { row.click(); row.click() })
    if (pending.length !== 2) throw new Error('Expected two bounded selections')
    await act(async () => { pending[1]!(); pending[0]!() })
    if (Number(opened.length) !== 1) throw new Error('A stale selection must not overwrite the latest prompt')
    await act(async () => { row.click() })
    await unmountReactRoot(root, { window: dom.window as unknown as Window })
    mounted = false
    pending[2]!()
    await Promise.resolve()
    if (Number(opened.length) !== 1 || executionCalls !== 0) throw new Error('Closed panels must not open or execute delayed selections')
  } finally {
    if (mounted) await unmountReactRoot(root, { window: dom.window as unknown as Window })
    clearSkillsCommandsMcpTarget()
    resetAgenticOsRemoteGrammarCatalogForTests()
    restore()
  }
}

async function verifyCatalogRecovery(catalog: Exclude<Awaited<ReturnType<typeof loadPromptPresetCatalog>>, { ok: false }>) {
  const { dom, restore } = initJsdomHarness(), container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container), selected: unknown[] = []
  let available = false
  const runtime = { loadCatalog: async () => available ? catalog : { ok: false as const, error: 'Temporarily unavailable' },
    loadPrompt: async () => ({ ok: true as const, prompt: 'authored prompt' }) }
  try {
    await mountReactRoot(root, React.createElement(LiveCanvasHeroPromptPresetPicker,
      { activePresetId: catalog.presets[0]!.id, runtime, onSelect: value => selected.push(value) }),
      { window: dom.window as unknown as Window, frames: 3 })
    if (!container.querySelector('[role="alert"]') || container.querySelector('button[data-kg-select]')) throw Error('A missing catalog must remain unavailable')
    const retry = [...container.querySelectorAll('button')].find(button => button.textContent === 'Retry catalog')!
    available = true
    await act(async () => { retry.click(); await waitForFrames(dom.window as unknown as Window, 3) })
    const picker = container.querySelector<HTMLButtonElement>('button[aria-label="Prompt preset"]')
    const pickerError = container.querySelector('[data-kg-live-canvas-hero-prompt-presets] > [role="alert"]')
    if (!picker || picker.disabled || pickerError || retry.isConnected || selected.length)
      throw Error('Explicit retry must restore the preset picker without selecting or executing a preset')
  } finally { await unmountReactRoot(root, { window: dom.window as unknown as Window }); restore() }
}
