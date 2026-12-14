import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import TabHeader from '@/features/panels/ui/TabHeader'
import { MAIN_PANEL_TABS } from '@/features/panels/mainPanelTabs'
import { MAIN_PANEL_TAB_TYPE_ICON_BY_KEY } from '@/features/panels/ui/mainPanelHelpIconLibrary'
import { ToolbarToolMenu } from '@/lib/toolbar/ToolbarToolMenu.impl'
import { useGraphStore } from '@/hooks/useGraphStore'
import { UI_LABELS } from '@/lib/config'
import { LS_KEYS } from '@/lib/config.ls.keys'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { mountReactRoot, unmountReactRoot, waitForNextTask } from '@/tests/lib/reactRootHarness'
import { PanelViewTab, PanelViewTabs } from '@/features/panels/ui/PanelViewTabs'
import { Activity, Columns2 } from 'lucide-react'

export async function testFloatingPanelDesignLayersViewRendersAsDiv() {
  const { restore, dom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const store = useGraphStore.getState()
  try {
    try {
      dom.window.localStorage.setItem(LS_KEYS.geospatialOverlayEnabled, '0')
      ;(globalThis as unknown as { localStorage?: Storage }).localStorage?.setItem(LS_KEYS.geospatialOverlayEnabled, '0')
    } catch {
      void 0
    }
    store.setWorkspaceViewMode('canvas')
    store.setCanvasRenderMode('2d')
    store.setCanvas2dRenderer('design')
    store.setFloatingPanelView('propsPanel')

    const container = dom.window.document.getElementById('root')
    if (!container) throw new Error('missing root container')

    const root = createRoot(container)
    await mountReactRoot(root,
      <ToolbarToolMenu
        pipelineStatus={null}
        exportStatus={null}
        toolMenuCardRef={{ current: null }}
        toolMenuCardStyle={{ top: 0, left: 0 }}
        onHeaderPointerDown={() => void 0}
        requestedFloatingPanelView="propsPanel"
        requestedFloatingPanelViewSeq={1}
        onClose={() => void 0}
      />,
    { tasks: 10 })

    const nav = dom.window.document.querySelector('nav[aria-label="Floating panel views"]')
    if (!nav) throw new Error('expected Floating panel views nav')

    const buttons = Array.from(nav.querySelectorAll('button')) as HTMLButtonElement[]
    const labels = buttons.map(b => String(b.getAttribute('aria-label') || ''))
    if (labels[0] !== 'Sequence Diagram' || buttons.length !== 28) {
      throw new Error(`expected all 28 canonical floating views, got ${JSON.stringify(labels)}`)
    }
    if (!labels.includes(UI_LABELS.geo)) {
      throw new Error(`expected floating panel views to include ${UI_LABELS.geo}, got ${JSON.stringify(labels)}`)
    }
    if (!labels.includes(UI_LABELS.gameMode)) {
      throw new Error(`expected floating panel views to include ${UI_LABELS.gameMode}, got ${JSON.stringify(labels)}`)
    }
    if (labels.some(label => label.toLowerCase() === 'discovery')) {
      throw new Error(`expected floating panel views to remove legacy Discovery tab after Props Panel Discovery Widget consolidation, got ${JSON.stringify(labels)}`)
    }
    if (labels.includes(UI_LABELS.layerMode)) {
      throw new Error(`expected floating panel views to exclude ${UI_LABELS.layerMode} after Workflow Manager consolidation`)
    }

    const readTabs = () => Array.from(container.querySelectorAll('nav[aria-label="Floating panel views"] button')) as HTMLButtonElement[]
    const assertTabs = (expectedLabels = labels) => {
      const tabs = readTabs()
      if (JSON.stringify(tabs.map(button => button.getAttribute('aria-label'))) !== JSON.stringify(expectedLabels)
        || tabs.some(button => button.disabled || button.getAttribute('aria-selected') == null)
        || tabs.filter(button => button.getAttribute('aria-selected') === 'true').length !== 1
        || !tabs.every(button => button.firstElementChild?.tagName.toLowerCase() === 'svg'
          && button.firstElementChild.getAttribute('aria-hidden') === 'true'
          && button.lastElementChild?.tagName.toLowerCase() === 'span'
          && button.lastElementChild.textContent === button.getAttribute('aria-label'))) {
        throw new Error(`expected one stable, selectable icon-and-label tab strip across sources and shell states; expected=${JSON.stringify(expectedLabels)} actual=${JSON.stringify(tabs.map(button => ({ label: button.getAttribute('aria-label'), selected: button.getAttribute('aria-selected'), disabled: button.disabled, icon: button.firstElementChild?.tagName.toLowerCase() ?? null, text: button.lastElementChild?.textContent ?? null })))}`)
      }
    }
    assertTabs()
    const buildAppTab = readTabs().find(button => button.getAttribute('aria-label') === 'Build app')
    if (!buildAppTab) throw new Error('expected Build app to remain a FloatingPanel view tab')
    await act(async () => {
      buildAppTab.click()
      await waitForNextTask()
    })
    if (useGraphStore.getState().floatingPanelView !== 'appBuilder'
      || readTabs().find(button => button.getAttribute('aria-label') === 'Build app')?.getAttribute('aria-selected') !== 'true') {
      throw new Error('expected selecting Build app to preserve appBuilder as the active FloatingPanel view')
    }
    await act(async () => {
      useGraphStore.getState().setFloatingPanelView('propsPanel')
      await waitForNextTask()
    })
    assertTabs()
    // Changing source/render capabilities must never choose another tab-strip variant.
    const previousGraph = useGraphStore.getState().graphData
    const previousRender = useGraphStore.getState().canvasRenderMode
    const previous3d = useGraphStore.getState().canvas3dMode
    for (const mode of ['d3', 'design', 'xr'] as const) {
      await act(async () => {
        useGraphStore.setState({ graphData: null, canvasRenderMode: mode === 'xr' ? '3d' : '2d', canvas2dRenderer: mode === 'xr' ? 'd3' : mode, canvas3dMode: mode === 'xr' ? 'xr' : previous3d })
        await waitForNextTask()
      })
      assertTabs()
    }
    await act(async () => {
      useGraphStore.setState({ graphData: previousGraph, canvasRenderMode: previousRender, canvas2dRenderer: 'design', canvas3dMode: previous3d })
      container.querySelector<HTMLButtonElement>('button[aria-label="Minimize panel"]')?.click()
      await waitForNextTask()
    })
    assertTabs()
    if (container.querySelector('.agentic-base-floating-panel')?.getAttribute('data-agentic-base-panel-minimized') !== 'true') {
      throw new Error('expected FloatingPanel minimize state to use the shared Design System contract')
    }
    const restoreButton = container.querySelector<HTMLButtonElement>('button[aria-label="Restore panel"]')
    if (!restoreButton) throw new Error('expected minimized shell restore control')
    await act(async () => {
      restoreButton.click()
      await waitForNextTask()
    })
    assertTabs()
    if (container.querySelector('.agentic-base-floating-panel')?.hasAttribute('data-agentic-base-panel-minimized')) {
      throw new Error('expected FloatingPanel restore to clear the shared minimized state')
    }
    await act(async () => {
      readTabs().find(button => button.getAttribute('aria-label') === 'Sequence Diagram')?.click()
      await waitForNextTask()
    })
    assertTabs()
    if (!container.querySelector('button[aria-label="Minimize panel"]') || readTabs()[0]?.getAttribute('aria-selected') !== 'true') throw new Error('expected selecting a different tab to restore the shared body')

    let designLayers: HTMLElement | null = null
    for (let i = 0; i < 30; i++) {
      await waitForNextTask()
      designLayers = dom.window.document.querySelector('[aria-label="Design Layers"]') as HTMLElement | null
      if (designLayers) break
    }

    if (designLayers) {
      throw new Error('expected Design Layers view to be removed from floating panel after Workflow Manager consolidation')
    }

    await unmountReactRoot(root, { tasks: 1 })
    const mainRoot = createRoot(container)
    let selected = 'help'
    const renderMainTabs = () => <TabHeader tabs={MAIN_PANEL_TABS} tabIconByKey={MAIN_PANEL_TAB_TYPE_ICON_BY_KEY} activeTab={selected} onTabChange={key => { selected = key; mainRoot.render(renderMainTabs()) }} tabIdBase="main-panel" />
    await mountReactRoot(mainRoot, renderMainTabs(), { tasks: 2 })
    const readMainTabs = () => Array.from(container.querySelectorAll('[role="tab"]')) as HTMLButtonElement[]
    const mainLabels = MAIN_PANEL_TABS.map(tab => tab.label)
    const assertMainTabs = () => {
      const tabs = readMainTabs()
      if (JSON.stringify(tabs.map(button => button.getAttribute('aria-label'))) !== JSON.stringify(mainLabels)
        || tabs.some(button => button.disabled || !button.querySelector('svg[aria-hidden="true"]') || button.className !== 'agentic-floating-panel-tab')
        || tabs.filter(button => button.getAttribute('aria-selected') === 'true').length !== 1
        || !tabs.every(button => button.getAttribute('role') === 'tab' && button.getAttribute('aria-label') && !button.hasAttribute('style'))) throw new Error('expected MainPanel to reuse named, selectable shared controls')
    }
    assertMainTabs()
    await act(async () => { readMainTabs()[0]?.click(); await waitForNextTask() })
    if (selected !== MAIN_PANEL_TABS[0].key) throw new Error('expected shared tab activation to commit MainPanel selection')
    assertMainTabs()
    await unmountReactRoot(mainRoot, { tasks: 1 })

    const bottomRoot = createRoot(container)
    function BottomTabsFixture() {
      const [active, setActive] = React.useState('flowchart')
      return (
        <PanelViewTabs activeKey={active} label="Bottom panel views">
          <PanelViewTab tabKey="activity" title="Activity" aria-pressed={active === 'activity'} onClick={() => setActive('activity')}><Activity /></PanelViewTab>
          <PanelViewTab tabKey="flowchart" title="Flowchart" aria-pressed={active === 'flowchart'} onClick={() => setActive('flowchart')}><Columns2 /></PanelViewTab>
        </PanelViewTabs>
      )
    }
    await mountReactRoot(bottomRoot, <BottomTabsFixture />, { tasks: 2 })
    const readBottomTabs = () => Array.from(container.querySelectorAll('nav[aria-label="Bottom panel views"] button')) as HTMLButtonElement[]
    const assertSelectedLabel = (label: string) => {
      const tabs = readBottomTabs()
      const selected = tabs.find(button => button.getAttribute('aria-selected') === 'true')
      if (tabs.length !== 2 || !selected || selected.getAttribute('aria-label') !== label
        || selected.lastElementChild?.textContent !== label || selected.firstElementChild?.tagName.toLowerCase() !== 'svg'
        || tabs.some(button => button.lastElementChild?.textContent !== button.getAttribute('aria-label'))) {
        throw new Error('expected BottomPanel tabs to share icon-before-label markup and selected state')
      }
    }
    assertSelectedLabel('Flowchart')
    await act(async () => { readBottomTabs()[0]?.click(); await waitForNextTask() })
    assertSelectedLabel('Activity')
    await unmountReactRoot(bottomRoot, { tasks: 1 })
  } finally {
    restore()
  }
}

export async function testFloatingPanelInteractionViewIsRemovedAfterSkillsCommandsCentralization() {
  const { restore, dom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const store = useGraphStore.getState()
  try {
    try {
      dom.window.localStorage.setItem(LS_KEYS.geospatialOverlayEnabled, '0')
      ;(globalThis as unknown as { localStorage?: Storage }).localStorage?.setItem(LS_KEYS.geospatialOverlayEnabled, '0')
    } catch {
      void 0
    }
    store.setWorkspaceViewMode('canvas')
    store.setCanvasRenderMode('2d')
    store.setCanvas2dRenderer('d3')
    store.setFloatingPanelView('skillsCommands')

    const container = dom.window.document.getElementById('root')
    if (!container) throw new Error('missing root container')

    const root = createRoot(container)
    await mountReactRoot(root,
      <ToolbarToolMenu
        pipelineStatus="ingest->parse->render"
        exportStatus={null}
        toolMenuCardRef={{ current: null }}
        toolMenuCardStyle={{ top: 0, left: 0 }}
        onHeaderPointerDown={() => void 0}
        requestedFloatingPanelView="skillsCommands"
        requestedFloatingPanelViewSeq={2}
        onClose={() => void 0}
      />,
    { tasks: 10 })

    const shellBodies = Array.from(
      dom.window.document.querySelectorAll(`[aria-label="${UI_LABELS.floatingPanel}"]`),
    ) as HTMLElement[]
    const shellBody = shellBodies.find((el): el is HTMLElement =>
      String(el.getAttribute('class') || '').includes('mt-1'),
    )
    if (!(shellBody instanceof dom.window.HTMLElement)) {
      throw new Error('expected floating panel shell body')
    }
    const nav = dom.window.document.querySelector('nav[aria-label="Floating panel views"]')
    const buttons = Array.from(nav?.querySelectorAll('button') || []) as HTMLButtonElement[]
    const labels = buttons.map(button => String(button.getAttribute('aria-label') || ''))
    if (labels.includes('Interaction') || dom.window.document.querySelector('[aria-label="Interaction panel"]')) {
      throw new Error(`expected stale Interaction floating section to be removed, got ${JSON.stringify(labels)}`)
    }
    if (!dom.window.document.querySelector('[data-kg-floating-panel-skills-commands-view="true"]')) {
      throw new Error('expected Skills & Commands to remain the centralized invocation surface')
    }

    await unmountReactRoot(root, { tasks: 1 })
  } finally {
    restore()
  }
}

export async function testFloatingPanelGeoViewRemainsClickableWhenDisabledByState() {
  const { restore, dom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const store = useGraphStore.getState()
  let root: ReturnType<typeof createRoot> | null = null
  try {
    try {
      dom.window.localStorage.setItem(LS_KEYS.geospatialOverlayEnabled, '0')
      ;(globalThis as unknown as { localStorage?: Storage }).localStorage?.setItem(LS_KEYS.geospatialOverlayEnabled, '0')
    } catch {
      void 0
    }
    store.setWorkspaceViewMode('canvas')
    store.setCanvasRenderMode('2d')
    store.setCanvas2dRenderer('design')

    const container = dom.window.document.getElementById('root')
    if (!container) throw new Error('missing root container')

    root = createRoot(container)
    await mountReactRoot(root,
      <ToolbarToolMenu
        pipelineStatus={null}
        exportStatus={null}
        toolMenuCardRef={{ current: null }}
        toolMenuCardStyle={{ top: 0, left: 0 }}
        onHeaderPointerDown={() => void 0}
        requestedFloatingPanelView="propsPanel"
        requestedFloatingPanelViewSeq={3}
        onClose={() => void 0}
      />,
    { tasks: 10 })

    const geoButton = Array.from(container.querySelectorAll('button')).find(button =>
      String((button as HTMLButtonElement).getAttribute('aria-label') || '') === UI_LABELS.geo,
    ) as HTMLButtonElement | undefined
    if (!geoButton) throw new Error(`expected ${UI_LABELS.geo} button to render`)
    if (geoButton.disabled) {
      throw new Error(`expected ${UI_LABELS.geo} button to stay clickable when geospatial mode is off`)
    }

    await act(async () => {
      geoButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      await waitForNextTask()
      await waitForNextTask()
    })

    const geoPanel = dom.window.document.querySelector('[aria-label="Geospatial panel"]')
    if (!(geoPanel instanceof dom.window.HTMLElement)) {
      throw new Error('expected clicking Geo to switch into the geospatial panel shell')
    }
    const text = container.textContent || ''
    const enabledValue = String(dom.window.localStorage.getItem(LS_KEYS.geospatialOverlayEnabled) || '').trim().toLowerCase()
    if (enabledValue !== 'true' && enabledValue !== '1') {
      throw new Error(`expected clicking Geo to enable geospatial mode through the shared bridge, got ${JSON.stringify(enabledValue)}`)
    }
    if (!(Array.from(geoPanel.querySelectorAll('button')) as HTMLButtonElement[]).some(button => !button.disabled)) {
      throw new Error(`expected Geo panel to remain actionable when disabled, got ${JSON.stringify(text)}`)
    }

  } finally {
    try { if (root) await unmountReactRoot(root, { tasks: 1 }) } finally { restore() }
  }
}
