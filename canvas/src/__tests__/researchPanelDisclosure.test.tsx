import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import MainPanel from '@/features/panels/MainPanel'
import { useGraphStore } from '@/hooks/useGraphStore'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { initWindowHarness } from '@/tests/lib/windowHarness'
import { MemoryStorage } from '@/tests/lib/memoryStorage'
import { installDeterministicRaf, mountReactRoot, unmountReactRoot, waitForTasks } from '@/tests/lib/reactRootHarness'

export async function testResearchPanelBulkDisclosure() {
  const { restore: restoreWindow } = initWindowHarness({ storage: new MemoryStorage() })
  const { dom, restore: restoreDom } = initJsdomHarness()
  const win = dom.window as unknown as Window & { requestAnimationFrame: (cb: (time: number) => void) => number }
  win.requestAnimationFrame = installDeterministicRaf(dom.window)
  useGraphStore.getState().resetAll()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  try {
    await mountReactRoot(root, React.createElement(MainPanel, { requestedTab: 'research' } as never), { window: win, frames: 6 })
    const panel = container.querySelector('#main-panel-research-panel')!
    for (let i = 0; i < 100 && !panel.querySelector('button.agentic-panel-section-toggle'); i++) {
      await act(async () => { await waitForTasks(1) })
    }
    const request = [...panel.querySelectorAll<HTMLButtonElement>('button.agentic-panel-section-toggle')].find(button => button.textContent?.trim() === 'Request')!
    assert.ok(request)
    const bulk = panel.querySelector<HTMLButtonElement>('.agentic-panel-expand-collapse-all')!
    assert.ok(bulk)
    await act(async () => bulk.click())
    assert.equal(request.getAttribute('aria-expanded'), 'false')
    assert.equal(bulk.getAttribute('data-collapsed'), 'true')
    await act(async () => bulk.click())
    assert.equal(request.getAttribute('aria-expanded'), 'true')
  } finally {
    await unmountReactRoot(root, { window: win })
    container.remove()
    restoreDom()
    restoreWindow()
  }
}

export async function testSettingsBulkDisclosureWithSearch() {
  const { restore: restoreWindow } = initWindowHarness({ storage: new MemoryStorage() })
  const { dom, restore: restoreDom } = initJsdomHarness()
  const win = dom.window as unknown as Window & { requestAnimationFrame: (cb: (time: number) => void) => number }
  win.requestAnimationFrame = installDeterministicRaf(dom.window)
  useGraphStore.getState().resetAll()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  try {
    await mountReactRoot(root, React.createElement(MainPanel, { requestedTab: 'settings', requestedSearchQuery: 'themeMode' } as never), { window: win, frames: 6 })
    const panel = container.querySelector('#main-panel-settings-panel')!
    for (let i = 0; i < 100 && !panel.querySelector('button.agentic-panel-section-toggle'); i++) {
      await act(async () => { await waitForTasks(1) })
    }
    const bulk = panel.querySelector<HTMLButtonElement>('.agentic-panel-expand-collapse-all')!
    const toggles = () => [...panel.querySelectorAll<HTMLButtonElement>('button.agentic-panel-section-toggle')]
    assert.ok(bulk)
    assert.ok(toggles().length > 0)
    const workspace = toggles().find(button => button.textContent?.trim() === 'Workspace editor')!
    const workspaceBody = panel.querySelector<HTMLElement>(`[id="${workspace.getAttribute('aria-controls')}"]`)!
    assert.ok(workspaceBody.textContent?.includes('Workspace editor view'))
    if (bulk.getAttribute('data-collapsed') === 'true') await act(async () => bulk.click())
    await act(async () => bulk.click())
    assert.ok(toggles().every(button => button.getAttribute('aria-expanded') === 'false'))
    assert.equal(workspaceBody.hidden, true)
    assert.equal(bulk.getAttribute('data-collapsed'), 'true')
    await act(async () => bulk.click())
    assert.ok(toggles().every(button => button.getAttribute('aria-expanded') === 'true'))
    assert.equal(workspaceBody.hidden, false)
  } finally {
    await unmountReactRoot(root, { window: win })
    container.remove()
    restoreDom()
    restoreWindow()
  }
}

export async function testDesignTokenPanelBulkDisclosure() {
  const { restore: restoreWindow } = initWindowHarness({ storage: new MemoryStorage() })
  const { dom, restore: restoreDom } = initJsdomHarness()
  const originalMutationObserver = globalThis.MutationObserver
  globalThis.MutationObserver = dom.window.MutationObserver as typeof MutationObserver
  const win = dom.window as unknown as Window & { requestAnimationFrame: (cb: (time: number) => void) => number }
  win.requestAnimationFrame = installDeterministicRaf(dom.window)
  useGraphStore.getState().resetAll()
  useGraphStore.setState({ canvasRenderMode: '2d', canvas2dRenderer: 'design' })
  const { default: DesignTokensPanel } = await import('@/features/design/DesignTokensPanel')
  const { ExpandCollapseAllButton, PanelDisclosureGroup, usePanelDisclosureGroup } = await import('agentic-design-system/react/panels')
  function Fixture() {
    const group = usePanelDisclosureGroup()
    return <PanelDisclosureGroup group={group.group}>
      <ExpandCollapseAllButton allCollapsed={group.allCollapsed} onCollapseAll={group.collapseAll} onExpandAll={group.expandAll} />
      <DesignTokensPanel active />
    </PanelDisclosureGroup>
  }
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  try {
    await mountReactRoot(root, <Fixture />, { window: win, frames: 4 })
    assert.ok(container.textContent?.includes('Design token review'))
    const bulk = container.querySelector<HTMLButtonElement>('.agentic-panel-expand-collapse-all')!
    const toggles = () => [...container.querySelectorAll<HTMLButtonElement>('button.agentic-panel-section-toggle')]
    assert.ok(toggles().length >= 5)
    await act(async () => bulk.click())
    assert.ok(toggles().every(button => button.getAttribute('aria-expanded') === 'false'))
    await act(async () => bulk.click())
    assert.ok(toggles().every(button => button.getAttribute('aria-expanded') === 'true'))
  } finally {
    await unmountReactRoot(root, { window: win })
    container.remove()
    useGraphStore.getState().resetAll()
    globalThis.MutationObserver = originalMutationObserver
    restoreDom()
    restoreWindow()
  }
}
