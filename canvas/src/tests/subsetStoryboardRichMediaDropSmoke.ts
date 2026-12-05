import './lib/registerCssLoader'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function verifyStoryboardRichMediaDropWorldAnchorContract() {
  const dropBridge = readFileSync(resolve(process.cwd(), 'src/components/StoryboardWidgetCanvas/runtime/useStoryboardWidgetDropBridge.ts'), 'utf8')
  const graphActions = readFileSync(resolve(process.cwd(), 'src/components/StoryboardWidgetCanvas/runtime/useStoryboardWidgetGraphActions.ts'), 'utf8')
  const runtime = readFileSync(resolve(process.cwd(), 'src/components/StoryboardWidgetCanvas.runtime.tsx'), 'utf8')
  const pendingOverlayGraph = readFileSync(resolve(process.cwd(), 'src/components/StoryboardWidgetCanvas/runtime/storyboardWidgetPendingOverlayGraph.ts'), 'utf8')
  const runtimeScene = [
    'src/components/StoryboardWidgetCanvas/runtime/useStoryboardWidgetRuntimeScene.ts',
    'src/components/StoryboardWidgetCanvas/runtime/useStoryboardWidgetCollectiveSeed.ts',
    'src/components/StoryboardWidgetCanvas/runtime/storyboardWidgetCollectiveSeedPlacement.ts',
  ].map(relPath => readFileSync(resolve(process.cwd(), relPath), 'utf8')).join('\n')
  if (!dropBridge.includes("from '@/lib/render/richMediaPanelDefaults'")) {
    throw new Error('expected Rich Media media-drop bridge to reuse shared panel size defaults')
  }
  if (!dropBridge.includes('RICH_MEDIA_PANEL_DEFAULT_VIEW_SIZE.width / 2') || !dropBridge.includes('RICH_MEDIA_PANEL_DEFAULT_VIEW_SIZE.height / 2')) {
    throw new Error('expected dropped Rich Media Panels to center on the pointer instead of landing offset')
  }
  for (const snippet of [
    'const hasAuthoritativeGraphWorldAnchor = (rawId: string): boolean => {',
    'const hasXY = Number.isFinite(node.x) && Number.isFinite(node.y)',
    'const hasFixedXY = Number.isFinite(node.fx) && Number.isFinite(node.fy)',
    'if (forceSceneEmptyReseed) return !hasAuthoritativeGraphWorldAnchor(id)',
    'const unanchoredPinnedOpenIds = pinnedOpenIds.filter(id => !hasAuthoritativeGraphWorldAnchor(id))',
  ]) {
    if (!runtimeScene.includes(snippet)) {
      throw new Error(`expected dropped Rich Media Panels with authored graph coordinates to stay out of collective reseed authority: ${snippet}`)
    }
  }
  for (const [label, text] of [
    ['drop bridge', dropBridge],
    ['draft node actions', graphActions],
    ['runtime pending overlay merge', pendingOverlayGraph],
  ] as const) {
    if (!text.includes('addStoryboardWidgetNodeIdVariants') && !text.includes('addStoryboardWidgetUsedNodeIdVariants')) {
      throw new Error(`expected ${label} to reserve workspace-qualified ids and canonical suffixes`)
    }
  }
  if (!runtime.includes('resolvePendingOverlayGraphDataBase({')) {
    throw new Error('expected Storyboard pending Rich Media overlays to merge into the parsed Storyboard source graph')
  }
}

async function main() {
  const [
    { testStoryboardRichMediaDropBrowserSmokeContract },
    { testMediaPointerReleaseUsesActualCursorPoint, testStoryboardPortHandleActivationForbidsTimingBasedDuplicateEdges },
    { testStoryboardOverlayEdgesRetainNewerStableRevision },
  ] = await Promise.all([
    import('@/__tests__/storyboardRichMediaDropBrowserSmokeContract.test'),
    import('@/__tests__/storyboardPortEdgeIntegration.test'),
    import('@/__tests__/storyboardOverlayEdgeStaleGraphRetention.test'),
  ])
  verifyStoryboardRichMediaDropWorldAnchorContract()
  testMediaPointerReleaseUsesActualCursorPoint()
  testStoryboardPortHandleActivationForbidsTimingBasedDuplicateEdges()
  testStoryboardOverlayEdgesRetainNewerStableRevision()
  testStoryboardRichMediaDropBrowserSmokeContract()
  console.log('OK subsetStoryboardRichMediaDropSmoke')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
