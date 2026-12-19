import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createPresetWorkspace } from './floatingPanelChatVideoPreset.test'
import { loadPromptPreset, loadPromptPresetCatalog } from '@/features/chat/promptPresetCatalog'
import { loadPromptPresetForCommand } from '@/features/chat/promptPresetSelectionRuntime'
import { PROCEDURAL_ASSET_PRESET_CHAT_ROUTE, PROCEDURAL_ASSET_PROMPT_TOKENS } from '@/features/image-to-glb/proceduralAssetPromptPreset'
import { resolveProceduralAssetRunInput } from '@/features/image-to-glb/proceduralAssetWorkflowContract'
import { FloatingPanelPromptPresetsView } from '@/features/toolbar/FloatingPanelPromptPresetsView'
import { setActiveCardInlineTextExternalCommandTarget } from '@/lib/cards/cardInlineTextExternalCommands'
import { applyCardInlineCommandReplacement } from '@/lib/cards/CardInlineTextCommandMenuUtils'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { mountReactRoot, unmountReactRoot } from '@/tests/lib/reactRootHarness'

function assert(value: unknown, message: string): asserts value { if (!value) throw Error(message) }

export async function testProceduralAssetPresetRequiresCardExecutionGate() {
  const fs = await createPresetWorkspace()
  const loaded = await loadPromptPreset('procedural-asset', fs)
  assert(loaded.ok, 'The Gateway procedural preset must load')
  assert(loaded.preset.executionSurface === 'card-run' && loaded.preset.chatRoute === PROCEDURAL_ASSET_PRESET_CHAT_ROUTE, 'Card Run must remain the execution gate')
  assert(loaded.preset.prompt.startsWith(PROCEDURAL_ASSET_PROMPT_TOKENS), 'The Gateway prompt must retain its native tokens')
  let chatLoads = 0
  const routed = await loadPromptPresetForCommand('/asset.create', {
    loadCatalog: () => loadPromptPresetCatalog(fs),
    loadPrompt: async () => { chatLoads += 1; return { ok: true, prompt: loaded.preset.prompt } },
  })
  assert(routed === null && chatLoads === 0, 'Card execution cannot be promoted into Chat selection')
}

export async function testProceduralAssetPresetInsertsIntoCardWithoutExecution() {
  const fs = await createPresetWorkspace()
  const loaded = await loadPromptPreset('procedural-asset', fs)
  assert(loaded.ok, 'Expected the procedural preset')
  const { dom, restore } = initJsdomHarness()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const original = 'A blue robot\n\n![Existing attachment](workspace:/reference.png)'
  let text = original, insertions = 0, chatCalls = 0, promptLoads = 0
  setActiveCardInlineTextExternalCommandTarget({
    id: 'procedural-preset-source-card',
    insertMedia: () => { throw Error('Preset insertion must preserve existing attachments') },
    insertText: replacement => {
      insertions += 1
      text = applyCardInlineCommandReplacement({ text, selection: { start: text.length, end: text.length }, sigil: '/', query: '', replacement }).text
      return true
    },
  })
  try {
    await mountReactRoot(root, React.createElement(FloatingPanelPromptPresetsView, { runtime: {
      loadCatalog: async () => ({ ok: true as const, presets: [loaded.preset], sourcePath: loaded.sourcePath }),
      loadPrompt: async () => { promptLoads += 1; return { ok: true as const, prompt: loaded.preset.prompt } },
      invokePrompt: () => { chatCalls += 1; return true },
    } }), { window: dom.window as unknown as Window, frames: 2 })
    const button = container.querySelector<HTMLButtonElement>('[data-kg-prompt-preset-row="procedural-asset"]')
    assert(button?.getAttribute('aria-label') === 'Use Create editable asset in Card', 'The affordance must name Card insertion')
    assert(button.dataset.kgPromptPresetDelivery === 'card-insert-no-run', 'Insertion must not claim execution')
    await act(async () => { button.click() })
    assert(insertions === 1 && text.startsWith(original) && text.includes(PROCEDURAL_ASSET_PROMPT_TOKENS), 'Insert canonical tokens without replacing authored intent or attachments')
    assert(!text.includes('Use a bounded native recipe'), 'Instructional preset prose must not become the asset description')
    const input = resolveProceduralAssetRunInput({ node: { properties: { prompt: text } } })
    assert(input?.intent.includes('A blue robot'), 'Inserted tokens must resolve through the existing Card Run contract')
    assert(chatCalls === 0 && promptLoads === 0, 'Card insertion cannot dispatch Chat, tools or delayed loading')
    setActiveCardInlineTextExternalCommandTarget(null)
    await act(async () => { button.click() })
    assert(container.querySelector('[role="alert"]')?.textContent?.includes('Select an editable Card'), 'No Card must produce an actionable error')
    assert(insertions === 1 && chatCalls === 0, 'Missing Card must not fall back to Chat or mutate another surface')
  } finally {
    setActiveCardInlineTextExternalCommandTarget(null)
    await unmountReactRoot(root, { window: dom.window as unknown as Window })
    restore()
  }
}
