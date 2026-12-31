import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  applyPanelBox,
  computeContentBoxFromPanelFrame16x9,
  computePanelFrameResizeFromDrag16x9,
  computePanelFrameSizeFromDensityWidth16x9,
  computePanelFrameSizeFromWidth16x9,
} from '@/lib/render/mediaPanelLayout'
import { computeMediaOverlaySizing } from '@/lib/render/mediaOverlaySizing'
import {
  coerceRichMediaPanelSizePx,
  computeRichMediaPanelAspectResizeSizePx,
  RICH_MEDIA_PANEL_FRAME_ASPECT,
  RICH_MEDIA_PANEL_PORTRAIT_FRAME_ASPECT,
} from '@/lib/render/richMediaSsot'

function readRichMediaPanelSourceBundle(): string {
  const root = resolve(process.cwd(), 'src', 'components')
  const files = [
    'RichMediaPanel.tsx',
    'RichMediaPanel.types.ts',
    'RichMediaPanelSurface.tsx',
    'RichMediaPanelShell.tsx',
    'RichMediaPanelContentSurface.tsx', 'richMediaPanelSurfaceVariant.ts',
    'RichMediaPanelTextSurface.tsx',
    'RichMediaPanelIframeSurface.tsx',
    'RichMediaPanelDirectMediaSurface.tsx',
    'RichMediaPanelResizeHandle.tsx',
    'RichMediaPanelOpenOverlay.tsx',
    'useRichMediaPanelMediaState.ts',
    'useRichMediaPanelSurfaceState.ts',
  ]
  return files.map(file => readFileSync(resolve(root, file), 'utf8')).join('\n')
}

export function testRichMediaPanelUsesSectionBodyResizeHandleSsot() {
  const p = resolve(process.cwd(), 'src', 'components', 'StoryboardWidget', 'WidgetEditorPanel.tsx')
  const text = readFileSync(p, 'utf8')
  if (/<article\s+data-kg-widget-body="1"/.test(text)) {
    throw new Error('expected Rich Media Panel widget body SSOT to forbid article render surfaces')
  }
  if (!/<section\s+data-kg-widget-body="1"/.test(text)) {
    throw new Error('expected Rich Media Panel widget body SSOT to use a semantic section render surface')
  }
  if (!text.includes('data-kg-rich-media-render-surface="1"')) {
    throw new Error('expected Rich Media Panel widget body to expose a dedicated render-surface marker')
  }
  if (!text.includes('<RichMediaPanelResizeHandle placement="panel" onPointerDown={handleRichMediaOuterResizePointerDown} />')) {
    throw new Error('expected Rich Media Panel widget body to render the shared bottom-right resize handle')
  }
}

export function testSharedRichMediaPanelUsesRootFrameAsResizeSurfaceSsot() {
  const surfaceStateText = readFileSync(resolve(process.cwd(), 'src', 'components', 'useRichMediaPanelSurfaceState.ts'), 'utf8')
  const shellText = readFileSync(resolve(process.cwd(), 'src', 'components', 'RichMediaPanelShell.tsx'), 'utf8')
  const resizeHandleText = readFileSync(resolve(process.cwd(), 'src', 'components', 'RichMediaPanelResizeHandle.tsx'), 'utf8')
  const typesText = readFileSync(resolve(process.cwd(), 'src', 'components', 'RichMediaPanel.types.ts'), 'utf8')
  if (!surfaceStateText.includes("'kg-mediaBody'")) {
    throw new Error('expected shared Rich Media Panel to keep a dedicated panel frame render surface')
  }
  if (!surfaceStateText.includes("'data-kg-rich-media-render-surface': '1'")) {
    throw new Error('expected shared Rich Media Panel frame to expose a dedicated semantic render-surface marker')
  }
  if (!surfaceStateText.includes("position: useSurfaceFrame || panelOwnsInlineSrcDocScroll ? 'relative' : (storyboardWidgetInteractionMode ? 'absolute' : 'relative')")) {
    throw new Error('expected shared Rich Media Panel root frame to establish the resize-anchor containing block')
  }
  if (!typesText.includes('resizeHandleVisible?: boolean')
    || !surfaceStateText.includes('const resizeHandleVisible = props.resizeHandleVisible === true || installResize')
    || !shellText.includes('<RichMediaPanelResizeHandle disabled={!model.installResize} placement="root" onPointerDown={model.onResizePointerDown} />')) {
    throw new Error('expected shared Rich Media Panel resize handle visibility to stay at the root frame owner independently of resize mutation availability')
  }
  if (!resizeHandleText.includes("event.currentTarget.closest('[data-kg-rich-media-panel=\"1\"]')")
    || !resizeHandleText.includes('target: dragTarget')) {
    throw new Error('expected shared Rich Media Panel resize drag to capture the stable semantic root across selection rerenders')
  }
  if (resizeHandleText.includes('pointerId: nextEvent.pointerId')) {
    throw new Error('expected shared Rich Media Panel resize drag to preserve the pointer-down id across mouse fallback events')
  }
  if (typesText.includes('showHeader?: boolean') || shellText.includes('data-kg-media-panel-header="1"')) {
    throw new Error('expected shared Rich Media Panel to remove the legacy headered variant while using the current Storyboard Widget chrome contract')
  }
  if (
    !typesText.includes("panelChrome?: 'none' | 'storyboardWidget'")
    || !shellText.includes("from '@/components/StoryboardWidget/StoryboardWidgetPanelChrome'")
    || !shellText.includes('data-kg-rich-media-storyboard-widget-body="1"')
  ) {
    throw new Error('expected shared Rich Media Panel to expose reusable Storyboard Widget chrome without resurrecting the legacy header contract')
  }
  if (!surfaceStateText.includes('getStoryboardWidgetPanelSurfaceChromeClassName({')
    || !surfaceStateText.includes('panelTextClass: mediaState.uiPanelTextFontClass')
    || !surfaceStateText.includes('selected: props.selected === true')) {
    throw new Error('expected shared Rich Media Panel root to reuse Storyboard Widget panel shell classes for optional chrome')
  }
  if (!shellText.includes('${WIDGET_CARD_CLASSES.body} relative overflow-hidden') || surfaceStateText.includes('chromeBodySurfaceStyle')) {
    throw new Error('expected shared Rich Media Panel chrome body to take its size and inset from the shared card')
  }
}

export function testRichMediaPanelStoryboardWidgetChromeMaintainsContentAspectAcrossZoom() {
  const aspect = 16 / 9
  const zoomSamples = [0.55, 1, 1.85]
  for (const zoomK of zoomSamples) {
    const sizing = computeMediaOverlaySizing({
      density: 'default',
      viewportW: 1280,
      viewportH: 720,
      zoomK,
      itemCount: 3,
      config: { widthRatio: 0.22, widthMinPx: 220, widthMaxPx: 360, quantizeStepPx: 1 },
    })
    const content = computeContentBoxFromPanelFrame16x9({
      panelW: sizing.panelW,
      panelH: sizing.panelH,
      metrics: sizing.metrics,
    })
    if (Math.abs(content.aspect - aspect) > 0.0001) {
      throw new Error(`expected rich media content aspect to stay 16:9 at zoom=${zoomK}, got ${content.aspect}`)
    }
    const reconstructed = computePanelFrameSizeFromWidth16x9({
      panelW: sizing.panelW,
      metrics: sizing.metrics,
    })
    if (Math.abs(reconstructed.panelH - sizing.panelH) > 0.0001) {
      throw new Error(`expected panel frame height to reconstruct from width and chrome metrics at zoom=${zoomK}, got ${reconstructed.panelH} vs ${sizing.panelH}`)
    }
  }

  const chromePanelEl = {
    style: {},
  } as unknown as HTMLElement
  applyPanelBox(chromePanelEl, { left: 0, top: 0, w: 226, h: 163, display: 'flex' })
  if (chromePanelEl.style.display !== 'flex') {
    throw new Error(`expected imperative overlay sizing to preserve Storyboard Widget rich-media flex frame, got display=${chromePanelEl.style.display}`)
  }

  const chromePath = resolve(process.cwd(), 'src', 'components', 'StoryboardWidget', 'StoryboardWidgetPanelChrome.tsx')
  const chromeText = readFileSync(chromePath, 'utf8')
  for (const snippet of ['<WidgetCardHeader', 'STORYBOARD_WIDGET_PANEL_TITLE_CLASS_NAME = WIDGET_CARD_CLASSES.title']) {
    if (!chromeText.includes(snippet)) throw new Error(`expected every Storyboard card header to be the shared card header: ${snippet}`)
  }
  const cardCss = readFileSync(resolve(process.cwd(), '../node_modules/agentic-design-system/site/widget-card.css'), 'utf8')
  if (!/\.agentic-widget-card-header \{[^}]*block-size: var\(--agentic-row-height\)/.test(cardCss)) {
    throw new Error('expected the card header to draw the height that the panel layout measures')
  }

  const flowCanvasOverlayPath = resolve(process.cwd(), 'src', 'components', 'FlowCanvas', 'FlowCanvasMediaOverlays.tsx')
  const flowCanvasOverlayText = readFileSync(flowCanvasOverlayPath, 'utf8')
  const mediaPanelLayoutPath = resolve(process.cwd(), 'src', 'lib', 'render', 'mediaPanelLayout.ts')
  const mediaPanelLayoutText = readFileSync(mediaPanelLayoutPath, 'utf8')
  for (const snippet of [
    'resolveCanvasAspectRatioResizeSize',
    'resolveCanvasAspectRatioSize',
    'strybldrStoryboardCardAspectMode',
  ]) {
    if (!flowCanvasOverlayText.includes(snippet)) {
      throw new Error(`expected Flow Canvas rich-media resize path to reuse shared Canvas Aspect helpers: ${snippet}`)
    }
  }
  for (const snippet of [
    'readRichMediaPanelFrameMetrics',
    '--agentic-row-height',
    '--kg-media-panel-padding',
    '--kg-media-panel-border-w',
  ]) {
    if (!mediaPanelLayoutText.includes(snippet)) {
      throw new Error(`expected shared media-panel layout owner to preserve chrome/content aspect using shared frame metrics: ${snippet}`)
    }
  }
}

export function testRichMediaPanelResizeDragMaintainsContentAspectFromSharedMath() {
  const metrics = { headerH: 28, padding: 8, borderW: 1 }
  const startFrame = { panelW: 360, panelH: 401 }
  const startContent = computeContentBoxFromPanelFrame16x9({
    panelW: startFrame.panelW,
    panelH: startFrame.panelH,
    metrics,
  })
  const resizedFromWidth = computePanelFrameResizeFromDrag16x9({
    startW: startFrame.panelW,
    startH: startFrame.panelH,
    dxClientPx: 96,
    dyClientPx: 12,
    scale: 1,
    metrics,
    minPanelW: 24,
    minPanelH: 24,
  })
  const resizedFromHeight = computePanelFrameResizeFromDrag16x9({
    startW: startFrame.panelW,
    startH: startFrame.panelH,
    dxClientPx: 4,
    dyClientPx: 96,
    scale: 1,
    metrics,
    minPanelW: 24,
    minPanelH: 24,
  })
  for (const frame of [resizedFromWidth, resizedFromHeight]) {
    const content = computeContentBoxFromPanelFrame16x9({
      panelW: frame.panelW,
      panelH: frame.panelH,
      metrics,
    })
    if (Math.abs(content.aspect - startContent.aspect) > 0.0001) {
      throw new Error(`expected shared rich-media resize math to preserve starting content aspect ${startContent.aspect}, got ${content.aspect}`)
    }
  }
  if (Math.abs(startContent.aspect - 16 / 9) < 0.05) {
    throw new Error('expected resize regression to exercise a non-16:9 starting aspect')
  }

  const widgetResize = computeRichMediaPanelAspectResizeSizePx({
    startWidth: 360,
    startHeight: 401,
    dx: 90,
    dy: 12,
    targetAspect: RICH_MEDIA_PANEL_FRAME_ASPECT,
  })
  const widgetAspect = widgetResize.width / Math.max(1, widgetResize.height)
  if (Math.abs(widgetAspect - RICH_MEDIA_PANEL_FRAME_ASPECT) > 0.005) {
    throw new Error(`expected Storyboard Widget resize math to normalize stale panel aspect to 16:9, got ${widgetAspect}`)
  }
  const staleWidePanel = coerceRichMediaPanelSizePx({
    width: 965,
    height: 188,
    viewportW: 1253,
    viewportH: 998,
    minWidthPx: 220,
    minHeightPx: 160,
    targetAspect: RICH_MEDIA_PANEL_FRAME_ASPECT,
  })
  const staleWidePanelAspect = staleWidePanel.width / Math.max(1, staleWidePanel.height)
  if (Math.abs(staleWidePanelAspect - RICH_MEDIA_PANEL_FRAME_ASPECT) > 0.005) {
    throw new Error(`expected Storyboard Widget load coercion to repair stale non-16:9 saved dimensions, got ${staleWidePanelAspect}`)
  }
  const portraitResize = computeRichMediaPanelAspectResizeSizePx({
    startWidth: 220,
    startHeight: 391,
    dx: 80,
    dy: 4,
    targetAspect: RICH_MEDIA_PANEL_PORTRAIT_FRAME_ASPECT,
  })
  const portraitAspect = portraitResize.width / Math.max(1, portraitResize.height)
  if (Math.abs(portraitAspect - RICH_MEDIA_PANEL_PORTRAIT_FRAME_ASPECT) > 0.005) {
    throw new Error(`expected Storyboard Widget resize math to preserve 9:16 toolbar-selected aspect, got ${portraitAspect}`)
  }

  const storyboardWidgetHookPath = resolve(process.cwd(), 'src', 'components', 'StoryboardWidget', 'useRichMediaWidgetPreview.ts')
  const storyboardWidgetHookText = readFileSync(storyboardWidgetHookPath, 'utf8')
  if (!storyboardWidgetHookText.includes('computeRichMediaPanelAspectResizeSizePx')) {
    throw new Error('expected Storyboard Widget Rich Media Panel resize to reuse shared aspect-preserving resize math')
  }
  for (const snippet of [
    'const richMediaPanelViewSizeRef = React.useRef(richMediaPanelBaseSize)',
    'resolveRichMediaAspectSelection',
    'resolveRichMediaAspectRatioValue',
    'const richMediaPanelTargetAspect = React.useMemo',
    'targetAspect: richMediaPanelTargetAspect',
    'richMediaPanelViewSizeRef.current = nextSize',
    'const latestSize = richMediaPanelViewSizeRef.current',
    'width: latestSize.width',
    'height: latestSize.height',
  ]) {
    if (!storyboardWidgetHookText.includes(snippet)) {
      throw new Error(`expected Storyboard Widget Rich Media Panel resize end to commit latest drag size without stale React state: ${snippet}`)
    }
  }
  if (storyboardWidgetHookText.includes('richMediaPanelResizeStartRef.current.width + args0.dx') || storyboardWidgetHookText.includes('richMediaPanelResizeStartRef.current.height + args0.dy')) {
    throw new Error('expected Storyboard Widget Rich Media Panel resize to avoid independent width/height delta resizing')
  }
  const storyboardWidgetViewPath = resolve(process.cwd(), 'src', 'components', 'StoryboardWidget', 'WidgetEditorView.tsx')
  const storyboardWidgetViewText = readFileSync(storyboardWidgetViewPath, 'utf8')
  if (storyboardWidgetViewText.includes('readRichMediaPanelFrameWidthPx') || storyboardWidgetViewText.includes('richMediaPanelFrameWidthPx')) {
    throw new Error('expected Storyboard Widget Rich Media Panel wrapper to avoid duplicate width ownership outside the panel frame')
  }
  const storyboardWidgetPanelPath = resolve(process.cwd(), 'src', 'components', 'StoryboardWidget', 'WidgetEditorPanel.tsx')
  const storyboardWidgetPanelText = readFileSync(storyboardWidgetPanelPath, 'utf8')
  for (const snippet of [
    'width: showRichMediaPanelBody ? `${richMediaPanelViewSize.width}px` : undefined',
    'height: minimized || constrainRichMedia ? undefined : (showRichMediaPanelBody ? `${richMediaPanelViewSize.height}px` : WIDGET_BASE_SIZE.height)',
    'opacity: showRichMediaPanelBody ? 1 : (Number.isFinite(uiPanelOpacity) ? uiPanelOpacity : 1)',
    "width: '100%'",
    '<section className={WIDGET_CARD_CLASSES.body}>',
    '<section className={WIDGET_CARD_CLASSES.slot} data-slot="media">',
    "pointerEvents: 'auto'",
    'srcDoc={richMediaPreview?.srcDoc}',
    'style={PANEL_FRAME_EMBEDDED_SURFACE_STYLE}',
  ]) {
    if (!storyboardWidgetPanelText.includes(snippet)) {
      throw new Error(`expected Storyboard Widget Rich Media Panel outer frame to own selected-aspect resize dimensions: ${snippet}`)
    }
  }
  if (storyboardWidgetPanelText.includes('richMediaPreviewPassThrough')) {
    throw new Error('expected Storyboard Widget Rich Media Panel media surface to remain selectable instead of passing pointer events through the body')
  }
  if (storyboardWidgetPanelText.includes("height: `${richMediaPanelViewSize.height}px`")) {
    throw new Error('expected Storyboard Widget Rich Media Panel body to avoid owning the fixed resize height')
  }
  const placementRuntimePath = resolve(process.cwd(), 'src', 'components', 'StoryboardWidget', 'useWidgetPlacementRuntime.ts')
  const placementProjectionPath = resolve(process.cwd(), 'src', 'components', 'StoryboardWidget', 'widgetPlacementRuntimeProjection.ts')
  const placementRuntimeText = [placementRuntimePath, placementProjectionPath]
    .map(path => readFileSync(path, 'utf8'))
    .join('\n')
  const richMediaPanelText = readRichMediaPanelSourceBundle()
  const mediaSurfaceSelectionPath = resolve(process.cwd(), 'src', 'lib', 'cards', 'mediaPreviewSurfaceSelection.ts')
  const mediaSurfaceSelectionText = readFileSync(mediaSurfaceSelectionPath, 'utf8')
  for (const snippet of [
    "position: useSurfaceFrame || panelOwnsInlineSrcDocScroll ? 'relative' : (storyboardWidgetInteractionMode ? 'absolute' : 'relative')",
    "'data-kg-rich-media-frame-mode': useSurfaceFrame ? 'surface' : undefined",
    'const directMediaPreviewSelectionProps = React.useMemo',
    'const directMediaPreviewCardProps = React.useMemo',
    'resolveMediaPreviewSurfaceSelectionProps({',
    'resolveMediaPreviewSurfaceCardProps({',
    'frameSelectionProps={model.directMediaPreviewSelectionProps}',
    '{...model.directMediaPreviewCardProps}',
    'pointerTarget.isSelectableSurface',
    'selectSelf(nativePointerEvent || null)',
    'data-kg-rich-media-video-srcdoc-fallback="1"',
    'className="group relative h-full w-full overflow-hidden"',
    'model.directVideoFallbackSrcDoc',
    'transparentBackground',
    "const directVideoControls = model.kind === 'video' && (props.videoControls !== false || model.contentInteractive)",
    "const directVideoPassivePlayback = model.kind === 'video' && !directVideoControls",
    'interactive={model.contentInteractive}',
    'videoControls={directVideoControls}',
    'videoMuted={directVideoPassivePlayback ? true : undefined}',
    'videoAutoPlay={directVideoPassivePlayback ? true : undefined}',
    'videoLoop={directVideoPassivePlayback ? true : undefined}',
    "pointerEvents: props.videoControls === true ? 'auto' : 'none'",
    'shouldUseDirectRichMediaPanelSrcDocSandbox(model.directVideoFallbackSrcDoc) ? resolveIframeSandbox(\'direct\') : undefined',
    'shouldUseDirectRichMediaPanelSrcDocSandbox(model.normalizedInlineSrcDoc) ? resolveIframeSandbox(\'direct\') : undefined',
  ]) {
    if (!richMediaPanelText.includes(snippet)) {
      throw new Error(`expected embedded Rich Media Panel surface to remain inside Storyboard Widget panel stacking: ${snippet}`)
    }
  }
  if (richMediaPanelText.includes('className="relative z-10 h-full w-full overflow-hidden"') || richMediaPanelText.includes("position: 'relative', zIndex: 1")) {
    throw new Error('expected embedded Rich Media Panel media preview to share normal form stacking instead of creating an elevated preview layer')
  }
  if (!mediaSurfaceSelectionText.includes("MEDIA_PREVIEW_SELECTABLE_SURFACE_ATTR = 'data-kg-rich-media-selectable-surface'")
    || !mediaSurfaceSelectionText.includes("MEDIA_PREVIEW_SELECTABLE_SURFACE_VALUE = '1'")
    || !mediaSurfaceSelectionText.includes('resolveMediaPreviewSurfaceSelectionProps')
    || !mediaSurfaceSelectionText.includes('resolveMediaPreviewSurfaceCardProps')
    || !mediaSurfaceSelectionText.includes('interactive: args.enabled ? false : args.interactive === true')
    || !mediaSurfaceSelectionText.includes('const claimSurfaceEvent = (event: MediaPreviewSurfaceSelectionEvent) => {')
    || !mediaSurfaceSelectionText.includes('const claimPointerSurfaceEvent = (event: MediaPreviewSurfaceSelectionEvent) => {')
    || !mediaSurfaceSelectionText.includes('if (claimPointerDown) claimSurfaceEvent(event)')
    || !mediaSurfaceSelectionText.includes("onPointerDownCapture: args.selectionPhase === 'click' ? undefined : claimPointerSurfaceEvent")
    || !mediaSurfaceSelectionText.includes("onMouseDownCapture: args.selectionPhase === 'click' ? undefined : claimPointerSurfaceEvent")
    || !mediaSurfaceSelectionText.includes('onClickCapture: claimSurfaceClick')
    || !mediaSurfaceSelectionText.includes('event.preventDefault()')
    || !mediaSurfaceSelectionText.includes('event.stopPropagation()')) {
    throw new Error('expected embedded Rich Media media preview selection event ownership to live in the shared media preview surface helper')
  }
  if (mediaSurfaceSelectionText.includes('data-kg-canvas-overlay-control="true"')) {
    throw new Error('expected embedded Rich Media Panel media preview selection to avoid canvas overlay-control elevation')
  }
  const zoomPanViewportPath = resolve(process.cwd(), 'src', 'features', 'panels', 'views', 'preview-panel', 'ui', 'ZoomPanViewport.tsx')
  const zoomPanViewportText = readFileSync(zoomPanViewportPath, 'utf8')
  for (const snippet of [
    'transparentBackground?: boolean',
    "transparentBackground ? 'bg-transparent' : UI_THEME_TOKENS.panel.bg",
    'frameSelectionProps?: MediaPreviewSurfaceSelectionProps',
    'const shouldStartPanDrag = React.useCallback',
    'const applyPanDragMove = React.useCallback',
    'const endPanDrag = React.useCallback',
    'onPointerDownCapture={(e) => {',
    "down.pointerType === 'mouse' && down.button === 2",
    'onPointerMoveCapture={(e) => {',
    'onPointerUpCapture={endPanDrag}',
    'onPointerCancelCapture={endPanDrag}',
    '{...frameSelectionProps}',
    "frameSelectionProps?.[MEDIA_PREVIEW_SELECTABLE_SURFACE_ATTR]",
    'data-kg-rich-media-selectable-surface={selectableSurfaceDataAttr}',
  ]) {
    if (!zoomPanViewportText.includes(snippet)) {
      throw new Error(`expected embedded Rich Media media surface to avoid panel-background gutters: ${snippet}`)
    }
  }
  if (richMediaPanelText.includes('data-kg-rich-media-zoom-pan-viewport="1"\n          {...directMediaPreviewSelectionProps}')) {
    throw new Error('expected expanded Rich Media selectable surface props on the inner media frame, not the outer body-sized viewport')
  }
  for (const snippet of [
    'readRichMediaOverlayFrameSize',
    'FLOW_RICH_MEDIA_PANEL_NODE_TYPE_ID',
    'resolveRichMediaAspectSelection',
    'resolveRichMediaAspectRatioValue',
    'coerceRichMediaPanelSizePx',
    "Number(props['visual:width'])",
    "Number(props['visual:height'])",
    'const richMediaFrameSize = readRichMediaOverlayFrameSize',
    'if (el.style.width !== nextFrameWidth) el.style.width = nextFrameWidth',
    'if (el.style.height !== nextFrameHeight) el.style.height = nextFrameHeight',
  ]) {
    if (!placementRuntimeText.includes(snippet)) {
      throw new Error(`expected Storyboard Widget placement runtime to align Rich Media wrapper geometry with the selected-aspect panel frame: ${snippet}`)
    }
  }
}

export function testMarkdownDesignRichMediaPanelsReuseSharedAspectFrameSizing() {
  const mediaPanelLayoutPath = resolve(process.cwd(), 'src', 'lib', 'render', 'mediaPanelLayout.ts')
  const mediaPanelLayoutText = readFileSync(mediaPanelLayoutPath, 'utf8')
  if (!mediaPanelLayoutText.includes('export function computePanelFrameSizeFromDensityWidth16x9')) {
    throw new Error('expected shared media-panel layout owner to expose density-aware 16:9 frame sizing')
  }

  const frame = computePanelFrameSizeFromDensityWidth16x9({ density: 'default', panelW: 520 })
  const content = computeContentBoxFromPanelFrame16x9({
    panelW: frame.panelW,
    panelH: frame.panelH,
    metrics: frame.metrics,
  })
  if (Math.abs(content.aspect - 16 / 9) > 0.0001) {
    throw new Error(`expected density-aware markdown rich-media frame sizing to preserve 16:9 content aspect, got ${content.aspect}`)
  }

  const markdownOverlayPath = resolve(process.cwd(), 'src', 'lib', 'markdown-edgeless', 'MarkdownDesignOverlay.impl.tsx')
  const markdownProjectionPath = resolve(process.cwd(), 'src', 'features', 'markdown-edgeless', 'markdownPanelProjection.ts')
  const markdownOverlayText = [markdownOverlayPath, markdownProjectionPath].map(file => readFileSync(file, 'utf8')).join('\n')
  for (const snippet of [
    'computePanelFrameSizeFromDensityWidth16x9',
    'resolveMarkdownPanelBlockAspectSize',
    'const size = resolveMarkdownPanelBlockAspectSize(block, args.density)',
    'block.x + size.w / 2',
    'block.y + size.h / 2',
  ]) {
    if (!markdownOverlayText.includes(snippet)) {
      throw new Error(`expected Markdown Design rich-media panels to reuse shared 16:9 aspect frame sizing: ${snippet}`)
    }
  }
}

export function testRichMediaPanelResizeWiredAcross2dRendererOwners() {
  const files = [
    {
      label: 'D3 Graph',
      path: resolve(process.cwd(), 'src', 'components', 'GraphCanvasRoot', 'components', 'RichMediaOverlayLayer2d.tsx'),
    },
    {
      label: 'Design',
      path: resolve(process.cwd(), 'src', 'components', 'DesignCanvas', 'MediaOverlay.tsx'),
    },
    {
      label: 'Design Markdown Overlay',
      path: resolve(process.cwd(), 'src', 'lib', 'markdown-edgeless', 'MarkdownDesignOverlay.impl.tsx'),
    },
    {
      label: 'Flow Canvas',
      path: resolve(process.cwd(), 'src', 'components', 'FlowCanvas', 'FlowCanvasMediaOverlays.tsx'),
    },
  ]
  for (const file of files) {
    const text = readFileSync(file.path, 'utf8')
    const sharedAspectSnippets = file.label === 'D3 Graph' || file.label === 'Flow Canvas'
      ? ['resolveCanvasAspectRatioResizeSize', 'strybldrStoryboardCardAspectMode']
      : ['computePanelFrameResizeFromDrag16x9', 'readRichMediaPanelFrameMetrics']
    for (const snippet of [
      ...sharedAspectSnippets,
      'resizable=',
      'onResizeStart=',
      'onResize=',
      'onResizeEnd=',
    ]) {
      if (!text.includes(snippet)) {
        throw new Error(`expected ${file.label} rich-media overlay to wire shared aspect-preserving resize behavior: ${snippet}`)
      }
    }
    const persistsGraphSize = text.includes("'visual:width'") && text.includes("'visual:height'")
    const persistsMarkdownSize = text.includes('patchMarkdownDesignLayoutRects')
    if (!persistsGraphSize && !persistsMarkdownSize) {
      throw new Error(`expected ${file.label} rich-media overlay to persist resized panel dimensions through its renderer owner`)
    }
  }
}

export function testSharedRichMediaPanelUsesNativeSkeletonLoadingSsot() {
  const componentText = [
    readFileSync(resolve(process.cwd(), 'src', 'components', 'RichMediaPanel.tsx'), 'utf8'),
    readFileSync(resolve(process.cwd(), 'src', 'components', 'RichMediaPanelContentSurface.tsx'), 'utf8'),
    readFileSync(resolve(process.cwd(), 'src', 'components', 'RichMediaPanelTextSurface.tsx'), 'utf8'),
    readFileSync(resolve(process.cwd(), 'src', 'components', 'richMediaPanelSurfaceVariant.ts'), 'utf8'),
    readFileSync(resolve(process.cwd(), 'src', 'components', 'useRichMediaPanelSurfaceState.ts'), 'utf8'),
  ].join('\n')
  if (!componentText.includes('CardMediaLoadingSkeleton')) {
    throw new Error('expected shared Rich Media Panel to reuse the shared CardMediaLoadingSkeleton owner')
  }
  if (componentText.includes('function RichMediaLoadingSkeleton(') || componentText.includes('kgRichMediaSkeletonShimmer')) {
    throw new Error('expected shared Rich Media Panel to avoid duplicate local loading skeleton implementations')
  }
  if (!componentText.includes('richMediaDataAttrs')) {
    throw new Error('expected shared Rich Media Panel to request rich-media data attributes from shared card surfaces')
  }
  if (!componentText.includes('<CardMediaLoadingSkeleton')) {
    throw new Error('expected shared Rich Media Panel loading branch to reuse the shared Card skeleton component')
  }
  if (!componentText.includes("transition: 'opacity 180ms ease-out'")) {
    throw new Error('expected shared Rich Media Panel surface to fade into revealed content after loading')
  }
  if (!componentText.includes('const shouldHideSurfaceUntilReady = mediaState.hideUntilReady && !mediaState.ready && !isEmptyPanel && !panelIsLoading')) {
    throw new Error('expected shared Rich Media Panel to keep loading skeletons visible even when media-ready gating is active')
  }
  const loadingBranchIndex = componentText.indexOf('if (model.panelIsLoading) {')
  const emptyBranchIndex = componentText.indexOf('if (model.isEmptyPanel) {')
  if (loadingBranchIndex < 0 || emptyBranchIndex < 0 || loadingBranchIndex > emptyBranchIndex) {
    throw new Error('expected shared Rich Media Panel to render loading skeleton before empty placeholder so progress remains visible')
  }
}

export function testSharedRichMediaPanelUsesNativeEmptyCardPlaceholderSsot() {
  const componentText = [
    readFileSync(resolve(process.cwd(), 'src', 'components', 'RichMediaPanelTextSurface.tsx'), 'utf8'),
    readFileSync(resolve(process.cwd(), 'src', 'components', 'useRichMediaPanelSurfaceState.ts'), 'utf8'),
  ].join('\n')
  if (!componentText.includes('CardMediaEmptyPlaceholder')) {
    throw new Error('expected shared Rich Media Panel to reuse the shared CardMediaEmptyPlaceholder owner')
  }
  if (componentText.includes('function RichMediaEmptyCardPlaceholder({')) {
    throw new Error('expected shared Rich Media Panel to avoid duplicate local empty-card placeholder implementations')
  }
  if (!componentText.includes('richMediaDataAttrs')) {
    throw new Error('expected shared Rich Media Panel to request rich-media data attributes from shared empty card surfaces')
  }
  if (!componentText.includes('const expectedEmptyPlaceholderVariant: CardMediaPlaceholderVariant =')) {
    throw new Error('expected shared Rich Media Panel to compute an expected target-mode variant for the empty card placeholder')
  }
  if (!componentText.includes('<CardMediaEmptyPlaceholder') || !componentText.includes('variant={model.expectedEmptyPlaceholderVariant}') || !componentText.includes('richMediaDataAttrs')) {
    throw new Error('expected shared Rich Media Panel no-content branch to reuse the shared mode-aware empty card placeholder')
  }
  if (!componentText.includes('const shouldHideSurfaceUntilReady = mediaState.hideUntilReady && !mediaState.ready && !isEmptyPanel && !panelIsLoading')) {
    throw new Error('expected shared Rich Media Panel to keep empty card placeholders visible even when media-ready gating is active')
  }
  if (componentText.includes('Connect media to render')) {
    throw new Error('expected shared Rich Media Panel to remove the legacy plain-text empty state')
  }
}

export function testStoryboardWidgetOverlayProxyTreatsRichMediaResizeHandleAsProtectedHandle() {
  const p = resolve(process.cwd(), 'src', 'lib', 'canvas', 'storyboard-widget-overlay-proxy.ts')
  const text = readFileSync(p, 'utf8')
  if (!text.includes('[data-kg-resize-handle]')) {
    throw new Error('expected Storyboard Widget overlay proxy drag-handle selector to include RichMediaPanel resize handles so window-capture proxy pan cannot steal resize drags')
  }
}
