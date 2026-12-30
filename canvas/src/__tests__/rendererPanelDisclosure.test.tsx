import React, { act } from 'react'
import { CollapsibleSection, PanelDisclosureGroup, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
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
  let current: ReturnType<typeof usePanelDisclosureGroup> | undefined
  const state = () => {
    if (!current) throw new Error('renderer disclosure did not mount')
    return current
  }
  function Fixture({ conditional }: { conditional: boolean }) {
    const disclosure = useRendererPanelState('floatingPanel')
    current = usePanelDisclosureGroup()
    const keys = conditional ? ['topology', 'links', 'radar', 'flowchart', 'design'] as const : ['topology'] as const
    return <PanelDisclosureGroup group={current.group}>
      {keys.map(key => <CollapsibleSection key={key} title={key} {...disclosure(key)}>{key}</CollapsibleSection>)}
    </PanelDisclosureGroup>
  }
  try {
    installDeterministicRaf(dom.window)
    const container = dom.window.document.createElement('section')
    dom.window.document.body.appendChild(container)
    root = createRoot(container as unknown as HTMLElement)
    await mountReactRoot(root, <Fixture conditional={false} />, { window: dom.window, frames: 2 })
    await act(async () => state().collapseAll())
    await act(async () => { root!.render(<Fixture conditional />) })
    const toggles = Array.from((container as HTMLElement).querySelectorAll<HTMLButtonElement>('button[aria-expanded]'))
    if (toggles.length !== 5 || toggles.some(button => button.getAttribute('aria-expanded') !== 'false') || !state().allCollapsed) {
      throw new Error('late renderer sections must honor collapse all')
    }
    // A 3D setting omitted by the former hand-maintained list still counts.
    await act(async () => toggles.find(button => button.textContent === 'links')!.click())
    if (state().allCollapsed) throw new Error('individual expansion did not update the bulk action')
    await act(async () => state().expandAll())
    if (toggles.some(button => button.getAttribute('aria-expanded') !== 'true')) throw new Error('expand all missed a section')
  } finally {
    if (root) await unmountReactRoot(root, { window: dom.window })
    restoreDom()
    restoreWindow()
  }
}
