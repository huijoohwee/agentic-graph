import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useRendererPanelState } from '@/features/panels/hooks/useRendererPanelState'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { initWindowHarness } from '@/tests/lib/windowHarness'
import { MemoryStorage } from '@/tests/lib/memoryStorage'
import { installDeterministicRaf, mountReactRoot, unmountReactRoot } from '@/tests/lib/reactRootHarness'

export async function testRendererBulkDisclosureIncludesLateSections() {
  const { restore: restoreWindow } = initWindowHarness({ storage: new MemoryStorage() })
  const { dom, restore: restoreDom } = initJsdomHarness()
  let root: ReturnType<typeof createRoot> | null = null
  let current: ReturnType<typeof useRendererPanelState> | undefined
  const state = () => {
    if (!current) throw new Error('renderer disclosure did not mount')
    return current
  }
  function Fixture({ conditional }: { conditional: boolean }) {
    current = useRendererPanelState({ source: 'floatingPanel', tuning: true, topology: true,
      radar: conditional, flowchart: conditional, design: conditional })
    return null
  }
  try {
    installDeterministicRaf(dom.window)
    const container = dom.window.document.createElement('section')
    dom.window.document.body.appendChild(container)
    root = createRoot(container as unknown as HTMLElement)
    await mountReactRoot(root, <Fixture conditional={false} />, { window: dom.window, frames: 2 })
    await act(async () => { state().setAll(true) })
    await act(async () => { root!.render(<Fixture conditional />) })
    for (const key of ['radar', 'flowchart', 'design'] as const) {
      if (!state().disclosure(key).collapsed) throw new Error(`${key} opened after bulk collapse`)
    }
    if (!state().allCollapsed) throw new Error('bulk action did not reflect late sections')
    await act(async () => { state().disclosure('radar').onToggle(false) })
    if (state().allCollapsed) throw new Error('individual expansion did not update the bulk action')
    await act(async () => { state().setAll(false) })
    for (const key of ['topology', 'radar', 'flowchart', 'design'] as const) {
      if (state().disclosure(key).collapsed) throw new Error(`${key} remained collapsed after expand all`)
    }
  } finally {
    if (root) await unmountReactRoot(root, { window: dom.window })
    restoreDom()
    restoreWindow()
  }
}
