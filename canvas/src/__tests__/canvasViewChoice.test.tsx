import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { XrPhysicsRunReadyDemoRuntime } from '@/features/canvas/XrPhysicsRunReadyDemoRuntime'
import { applyCanvasViewSelection } from '@/components/toolbar/canvasViewActions'
import { completeSourceFilesBootstrap } from '@/features/source-files/sourceFilesBootstrapReadiness'
import { resetSharedXrNativeControllerDemo } from '@/features/three/xrNativeControllerDemoRuntime'
import { applyInteractiveImportModes } from '@/features/workspace-fs/applyWorkspaceImportToCanvas'
import { XR_PHYSICS_DEMO_WORKSPACE_SEED_BASENAME } from '@/features/workspace-fs/workspaceRunReadyDemos'
import { resetGraphStoreForTests, useGraphStore } from '@/hooks/useGraphStore'
import { trackCanvasViewChoice } from '@/lib/canvas/canvasViewChoice'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { MemoryStorage } from '@/tests/lib/memoryStorage'
import { mountReactRoot, unmountReactRoot } from '@/tests/lib/reactRootHarness'
import { initWindowHarness } from '@/tests/lib/windowHarness'
import { buildParsedSourceFile } from '@/tests/lib/xrRunReadySourceTestHelpers'

const SPATIAL = '---\nkgCanvasSurfaceMode: "3d"\nkgCanvasRenderMode: "3d"\n---\n# Spatial document\n'
const readView = () => {
  const { canvasRenderMode, canvas3dMode, canvas2dRenderer } = useGraphStore.getState()
  return { canvasRenderMode, canvas3dMode, canvas2dRenderer }
}
const expectView = (expected: Partial<ReturnType<typeof readView>>, message: string) => {
  const view = readView()
  for (const [key, value] of Object.entries(expected)) {
    if (view[key as keyof typeof view] !== value) throw new Error(`${message}, got ${JSON.stringify(view)}`)
  }
}

/** Pick a view with the same action that the toolbar menu runs. */
function chooseFromMenu(id: 'renderer:d3' | 'control:minimap'): void {
  const state = useGraphStore.getState()
  applyCanvasViewSelection({
    ...state, id, ensureBaselineUnlocked: () => true, geospatialEnabled: false, onOpenGeospatialMode: () => undefined,
    timelineEnabled: false, setTimelineEnabled: () => undefined,
  } as unknown as Parameters<typeof applyCanvasViewSelection>[0])
}

export function testCanvasViewChoiceCountsViewsOnly() {
  resetGraphStoreForTests()
  const chosen = trackCanvasViewChoice()
  chooseFromMenu('control:minimap')
  if (chosen()) throw new Error('a display toggle must not count as a view choice')
  chooseFromMenu('renderer:d3')
  if (!chosen()) throw new Error('a renderer picked from the menu must count as a view choice')
  if (trackCanvasViewChoice()()) throw new Error('a later opening must start without a choice')
}

export async function testDocumentOpeningKeepsTheViewChosenMeanwhile() {
  useGraphStore.getState().resetAll()
  const open = (name: string) => useGraphStore.getState().setActiveMarkdownDocument({ name, text: SPATIAL,
    applyViewPreset: true, applyToGraph: true, forceApplyToGraph: true })
  // The first apply is synchronous. The graph apply then repeats the same view.
  const opening = open('docs/spatial.md')
  expectView({ canvasRenderMode: '3d' }, 'expected the opening to apply the document view at once')
  chooseFromMenu('renderer:d3')
  await opening
  expectView({ canvasRenderMode: '2d', canvas2dRenderer: 'd3' }, 'expected the chosen view to survive the rest of the opening')
  await open('docs/another-spatial.md')
  expectView({ canvasRenderMode: '3d' }, 'expected another document to apply its own view')
}

export function testInteractiveImportKeepsTheViewChosenMeanwhile() {
  resetGraphStoreForTests()
  const viewChosen = trackCanvasViewChoice()
  chooseFromMenu('renderer:d3')
  applyInteractiveImportModes({ frontmatterOnlyDoc: true, rawText: SPATIAL, viewChosen })
  expectView({ canvasRenderMode: '2d', canvas2dRenderer: 'd3' }, 'expected the import follow-up to keep the chosen view')
  applyInteractiveImportModes({ frontmatterOnlyDoc: true, rawText: SPATIAL, viewChosen: trackCanvasViewChoice() })
  expectView({ canvasRenderMode: '3d' }, 'expected an import without a later choice to apply the document view')
}

export async function testXrDemoKeepsTheChosenView() {
  const path = `/docs/workspace-seeds/${XR_PHYSICS_DEMO_WORKSPACE_SEED_BASENAME}`
  const text = '---\nrun_ready_demo:\n  id: xr-v2\n---\n# Canonical XR physics demo'
  const { restore: restoreWindow } = initWindowHarness({ storage: new MemoryStorage() })
  const { dom, restore: restoreDom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const container = dom.window.document.getElementById('root')!, harness = { window: dom.window as unknown as Window }
  let root = createRoot(container)
  completeSourceFilesBootstrap()
  resetGraphStoreForTests()
  const source = buildParsedSourceFile(path, text)
  const show = () => mountReactRoot(root, React.createElement(XrPhysicsRunReadyDemoRuntime), { ...harness, frames: 1 })
  const open = () => useGraphStore.getState().setActiveMarkdownDocument({ name: path, text, applyViewPreset: true, applyToGraph: false })
  const reparse = async (parsedGraphRevision: number) => {
    await act(async () => { useGraphStore.setState({ sourceFiles: [{ ...source, status: 'loading' }] }) })
    await act(async () => { useGraphStore.setState({ sourceFiles: [{ ...source, parsedGraphRevision }] }) })
  }
  try {
    useGraphStore.setState({ canvasRenderMode: '2d', canvas3dMode: '3d', sourceFiles: [source] })
    await open()
    await show()
    expectView({ canvasRenderMode: '3d', canvas3dMode: 'xr' }, 'expected the demo to open in XR')
    await reparse(2)
    expectView({ canvasRenderMode: '3d', canvas3dMode: 'xr' }, 'expected a parse to leave XR alone')
    await act(async () => { chooseFromMenu('renderer:d3') })
    await reparse(3)
    expectView({ canvasRenderMode: '2d', canvas2dRenderer: 'd3' }, 'expected a restart to keep the chosen view')
    await act(async () => { await open() })
    await reparse(4)
    expectView({ canvasRenderMode: '3d', canvas3dMode: 'xr' }, 'expected the demo to open in XR when the user opens it again')

    // On a slow device the user can choose a view before this runtime first mounts.
    await unmountReactRoot(root, harness)
    resetSharedXrNativeControllerDemo()
    await open()
    chooseFromMenu('renderer:d3')
    root = createRoot(container)
    await show()
    expectView({ canvasRenderMode: '2d', canvas2dRenderer: 'd3' }, 'expected a late start to keep the chosen view')
  } finally {
    await unmountReactRoot(root, harness)
    resetSharedXrNativeControllerDemo()
    resetGraphStoreForTests()
    restoreDom()
    restoreWindow()
  }
}
