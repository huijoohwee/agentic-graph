import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const normalizeSpace = (value: string): string => String(value || '').replace(/\s+/g, ' ').trim()

export function testAnimaticCanvasRetainsNativeRunnerAutoScrollSwitchContract() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  const cssText = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.css'), 'utf8')
  const orderedSnippets = [
    '<section className="player-config">',
    'type="button"',
    'role="switch"',
    'aria-checked={runtimeAutoScrollEnabled}',
    "className={runtimeAutoScrollEnabled ? 'ant-switch ant-switch-checked' : 'ant-switch'}",
    'ant-click-animating="true"',
    '<section className="ant-switch-handle"></section>',
    '<span className="ant-switch-inner">Enable Runtime Auto Scroll</span>',
    '<section className="ant-click-animating-node"></section>',
  ] as const
  for (const snippet of orderedSnippets) {
    if (!text.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas to retain runner switch contract snippet: ${snippet}`)
    }
  }
  let previousIndex = -1
  const normalizedText = normalizeSpace(text)
  for (const snippet of orderedSnippets.map(normalizeSpace)) {
    const nextIndex = normalizedText.indexOf(snippet, previousIndex + 1)
    if (nextIndex < 0) {
      throw new Error(`expected AnimaticCanvas ordered switch contract snippet to appear after the prior snippet: ${snippet}`)
    }
    previousIndex = nextIndex
  }
  if (!cssText.includes('margin-bottom: 20px;') || !cssText.includes('margin-bottom: 20px;') || text.includes('style={{ marginBottom: 20 }}')) {
    throw new Error('expected AnimaticCanvas runner switch spacing to live in AnimaticCanvas.css instead of inline component styles')
  }
}

export function testAnimaticCanvasRetainsReferencePlayerAndTimelineShellContract() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  const transportText = readFileSync(resolve(process.cwd(), 'src', 'components', 'timeline', 'TimelineTransportControls.tsx'), 'utf8')
  const transportUtilsText = readFileSync(resolve(process.cwd(), 'src', 'components', 'timeline', 'timelineTransport.ts'), 'utf8')
  const responsiveToolbarText = readFileSync(resolve(process.cwd(), 'src', 'styles', 'responsive-toolbar.css'), 'utf8')
  const sharedTransportText = [text, transportText, transportUtilsText].join('\n')
  for (const snippet of [
    'const SCALE_ROW_HEIGHT_PX = 32',
    'const LANE_ROW_HEIGHT_PX = 32',
    "useMediaQuery('(max-width: 768px), (pointer: coarse)')",
    'uiToolbarRowScrollClassName',
    'uiToolbarResponsiveRowScrollClassName',
    'uiToolbarTouchRowScrollClassName',
    'UI_RESPONSIVE_INLINE_ELEMENT_ROW_CLASSNAME',
    'type AnimaticTimelineScaleConfig',
    'TimelineTransportControls',
    'useTimelineTransportPlayback',
    'useTimelineDocumentTransportController',
    'useTimelineDocumentStoreBinding',
    'useTimelineTransportStoreBinding',
    'resolveTimelineTransportUnitsPerMs',
    'timelineTransportDocumentKey',
    'timelineTransportPosition',
    'timelineTransportPlaying',
    'timelineTransportPlaybackRate',
    'setTimelineTransportState',
    'setTransportPlaybackPosition',
    'setTransportPlaying',
    'setTransportPlaybackRate',
    'timelineModel.scaleConfig',
    'setTimingOverrides({})',
    'setDragState(null)',
    'setLaneItemDragPreviewOffsetPx(0)',
    'dragPointerClientXRef.current = null',
    'dragEdgeScrollDirectionRef.current = 0',
    '}, [markdownDocumentName, markdownText])',
    'markdownDocumentName: string',
    'markdownText: string',
    'dragState.markdownDocumentName !== markdownDocumentName || dragState.markdownText !== markdownText',
    'timingOverridesRef.current = {}',
    "backgroundPositionX: `0px, ${timelineModel.scaleConfig.startLeft}px`",
    "backgroundSize: `${timelineModel.scaleConfig.startLeft}px, ${timelineModel.scaleConfig.scaleWidth}px`",
    'paddingLeft: timelineModel.scaleConfig.startLeft',
    '<section className="timeline-player">',
    'className="play-control"',
    "aria-label={playing ? 'Pause playback' : 'Start playback'}",
    'currentLabel={currentTimeLabel}',
    'totalLabel={totalTimeLabel}',
    '<section className="time timeline-timecode" aria-live="polite">',
    'timeline-timecode-current',
    'timeline-timecode-divider',
    'timeline-timecode-total',
    '<section className="rate-control">',
    'className="timeline-rate-button"',
    '<section ref={scrollRef} className="timeline-editor min-w-0 flex-1 overflow-auto bg-[#0b1020]">',
    '<header className="timeline-editor-header sticky top-0 z-10 bg-[#0f1625]/95 backdrop-blur">',
    'className="timeline-editor-time-area relative border-b border-slate-800"',
    'className="timeline-editor-time-scale-list"',
    'timeline-editor-time-unit',
    'timeline-editor-time-unit-big',
    'timeline-editor-time-unit-scale',
    '<time className="timeline-editor-time-unit-scale"',
    'className="timeline-editor-time-mark absolute inset-y-0"',
    'className="timeline-editor-time-mark-layer"',
    'className="timeline-editor-edit-area flex border-b border-slate-800"',
    'className="timeline-editor-cursor pointer-events-none absolute z-20"',
    'className="timeline-editor-cursor-top"',
    'className="timeline-editor-cursor-area"',
    'className={`timeline-editor-edit-row relative flex border-b transition ${',
    'timeline-editor-action timeline-editor-action-movable timeline-editor-action-flexible',
    'resolveTimelineEditorActionEffectClassName',
    "laneId === 'audio' ? 'effect0' : 'effect1'",
    'timeline-editor-action-effect-${actionEffectClassName}',
    'timeline-editor-action-effect ${actionEffectClassName}',
    '${actionEffectClassName}-text',
    'const beatTrackOffsets = React.useMemo(() => {',
    'const laneActionWidths = React.useMemo(',
    'className="pointer-events-none flex shrink-0"',
    'className="pointer-events-none absolute inset-y-0 left-0 flex items-center px-2 text-[10px] text-slate-600"',
    'className="pointer-events-none absolute inset-y-0 left-0"',
    'pointer-events-auto absolute rounded-[4px] border px-0 py-0',
    'shouldIgnoreTimelineActionPointerMoveStart',
    'kind: \'item\'',
    'itemTitle: string',
    'sourceBeatRef: string',
    'type AnimationLaneItemMoveSource = {',
    'const laneTrackOverlayRefs = React.useRef<Partial<Record<AnimaticTimelineLaneId, HTMLElement | null>>>({})',
    'const resolveBeatAtLaneTrackClientX = React.useCallback(',
    'const resolveLaneItemMoveNodeId = React.useCallback(',
    'const overlay = laneTrackOverlayRefs.current[laneId]',
    'const relativeX = clamp(clientX - rect.left, 0, rect.width)',
    'const beatCenter = beatOffset + beatWidth / 2',
    'setLaneItemDragPreviewOffsetPx(deltaPx)',
    'if (dragState.kind === \'item\') {',
    'const nextBeat = resolveBeatAtLaneTrackClientX(dragState.laneId, pointerClientX ?? dragState.originClientX)',
    'if (!nextBeat || nextBeat.beatRef === dragState.sourceBeatRef) return',
    'await handleMoveItemToBeat(',
    'title: dragState.itemTitle',
    'const pointerClientX = dragPointerClientXRef.current ?? event.clientX',
    'laneTrackOverlayRefs.current[lane.id] = node',
    'handleLaneItemPointerStart(event, lane.id, beat, item.nodeId, item.title)',
    'left: beatTrackOffsets[beatIndex]',
    'top: 1',
    'width: laneActionWidths[beatIndex]',
    'transform: isDraggingLaneItem ? `translateX(${laneItemDragPreviewOffsetPx}px)` : undefined',
    '<section className={`timeline-editor-action-effect ${actionEffectClassName}`}',
    'aria-label={`${lane.label} action ${item.title}`}',
    'aria-label={`Move ${item.title} between beats`}',
    'type="button"',
    'className="timeline-editor-action-left-stretch"',
    'className="timeline-editor-action-right-stretch"',
    "handleBeatPointerStart(event, beat, index, 'resize-start')",
    "handleBeatPointerStart(event, beat, index, 'resize-end')",
    'getTimelineCompactStatusChipClassName',
    'getTimelineCompactIconButtonClassName(lanePresentations[0]?.id !== lane.id)',
    'getTimelineInlineMoveIconButtonClassName(!!previousBeat)',
    'getTimelineCompactIconButtonClassName(true, lane.muted ? \'amber\' : \'default\')',
    'getTimelineCompactIconButtonClassName(true, lane.solo ? \'cyan\' : \'default\')',
    'getTimelineCompactIconButtonClassName(canDeleteActiveBeat)',
    'group/item',
    'Grid {snapStepMs}ms',
    'compactToolbarIconClassName',
    'dragPointerClientXRef',
    'dragEdgeScrollDirectionRef',
    'window.requestAnimationFrame(tick)',
    'updateDragEdgeScrollDirection(pointerClientX)',
    'bg-cyan-500/6',
    'bg-cyan-500/4',
  ]) {
    if (!sharedTransportText.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas to retain reference player/timeline shell snippet: ${snippet}`)
    }
  }
  for (const forbiddenSnippet of ['const [playbackPosition', 'const [playing', 'const [playbackRate', 'setTimelineTransportState({ documentKey', 'transportDocumentKey === markdownDocumentName', 'resolveTimelineTransportPlaybackRate(', 'timeline-player-meta', 'timeline-player-chip', 'timeline-editor-config', 'timeline-editor-config-item', 'scaleConfigDraft', 'commitTimelineScaleConfig', 'Auto Scroll On', 'Auto Scroll Off', 'Selected Lane:', 'Selected Item:', 'Beat Strip:', 'Drag beat bars to move. Drag edges to resize. Snap follows the active grid step. Split uses the current playhead.', 'No note', 'No summary', 'No tags', 'Active Beat:', 'useGraphStore(s => s.timelineTransportDocumentKey', 'useGraphStore(s => s.timelineTransportPosition', 'useGraphStore(s => s.timelineTransportPlaying', 'useGraphStore(s => s.timelineTransportPlaybackRate', 'useGraphStore(s => s.setTimelineTransportState', 'useGraphStore(s => s.markdownDocumentName', 'useGraphStore(s => s.markdownDocumentText']) {
    if (text.includes(forbiddenSnippet)) {
      throw new Error(`expected AnimaticCanvas player shell to avoid local-only meta chrome snippet: ${forbiddenSnippet}`)
    }
  }
  if (text.includes("touchAction: 'pan-x") || !responsiveToolbarText.includes('touch-action: pan-x')) {
    throw new Error('expected Animatic timeline row scrolling touch behavior to stay in the shared toolbar row-scroll CSS owner')
  }
}

export function testAnimaticCanvasDoesNotImportVendorTimelineEditor() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  if (text.includes('react-timeline-editor')) {
    throw new Error('expected AnimaticCanvas to stay native and avoid vendor timeline editor imports')
  }
  if (text.includes('xzdarcy/react-timeline-editor')) {
    throw new Error('expected AnimaticCanvas to avoid copied upstream vendor references')
  }
  if (text.includes('https://zdarcy.com/guide/engine/101-intro.html')) {
    throw new Error('expected AnimaticCanvas to avoid copying vendor guide URLs into the native renderer source')
  }
}

export function testAnimaticCanvasRetainsSoftenedVisualTextureContract() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  const cssText = [
    readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.css'), 'utf8'),
    readFileSync(resolve(process.cwd(), 'src', 'components', 'timeline', 'TimelineTransportControls.css'), 'utf8'),
  ].join('\n')
  for (const snippet of ['border-cyan-400/30 bg-cyan-500/8', 'border-fuchsia-400/30 bg-fuchsia-500/8', 'border-amber-400/30 bg-amber-500/8', 'border-emerald-400/30 bg-emerald-500/8', 'border-slate-500/30 bg-slate-500/8']) {
    if (!text.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas to retain softened lane accent snippet: ${snippet}`)
    }
  }
  for (const snippet of ['rgb(147 51 234 / 0.18)', 'rgb(109 40 217 / 0.16)', 'rgb(217 119 6 / 0.18)', 'rgb(180 83 9 / 0.16)', 'box-sizing: border-box;', 'display: flex;', 'align-items: center;', 'height: 28px;', 'height: 100%;', 'min-height: 28px;', 'margin-left: 4px;', 'top: 0;', 'width: 10px;', 'z-index: 20;', 'padding: 0;', 'border: 0;', 'appearance: none;', 'cursor: ew-resize;', 'background: transparent;', 'border-radius: 4px;', 'opacity: 1;', 'pointer-events: none;', 'user-select: none;', 'overflow: hidden;', 'list-style: none;', 'inset: 0;', '0 0 10px rgb(34 211 238 / 0.22)']) {
    if (!cssText.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas CSS to retain softened visual texture snippet: ${snippet}`)
    }
  }
}

export function testAnimaticCanvasReusesSharedToolbarIconButtons() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  for (const snippet of ['import IconButton', 'getIconSizeClass', '<IconButton', 'toolbarIconClassName']) {
    if (!text.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas to reuse shared toolbar icon primitives: ${snippet}`)
    }
  }
  for (const legacySnippet of ['<span>Insert Before</span>', '<span>Insert After</span>', '<span>Split Beat</span>', '<span>Duplicate Beat</span>']) {
    if (text.includes(legacySnippet)) {
      throw new Error(`expected AnimaticCanvas action surface to avoid legacy visible text button snippet: ${legacySnippet}`)
    }
  }
}

export function testAnimaticCanvasSurfacesBeatSummaryAndTagsInTimelineCards() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  for (const snippet of ['BEAT_HEADER_HEIGHT_PX = 72', 'buildBeatLaneSummary', 'handleFocusLaneFromBeatCard', 'highlightedLaneShortcutId === lane.id', 'beatLaneSummary.length > 0 ? (', 'LANE_LABEL[laneId]', 'beat.summary || isActiveBeat ? (', 'beat.tags.length > 0 ? (', 'beat.tags.slice(0, 3)', '+{beat.tags.length - 3}', 'SELECTED_BEAT_HINTS', 'laneInlineScrollClassName', "title: 'Rename beat (L)'", "title: 'Duplicate beat (D)'"]) {
    if (!text.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas beat cards to surface metadata snippet: ${snippet}`)
    }
  }
}

export function testAnimaticCanvasExposesBeatCardQuickMetadataActions() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  for (const snippet of ['group/beat', 'getTimelineCompactIconButtonClassName', 'getTimelineBeatQuickIconButtonClassName', 'handleInsertBeatBeforeQuick', 'handleInsertBeatAfterQuick', 'handleDeleteBeatQuick', 'handleDuplicateBeatQuick', 'handleSplitBeatQuick', 'handleMergeBeatWithNextQuick', 'handleRemoveGapBeforeBeatQuick', 'handleStartBeatLabelQuickEdit', 'handleStartBeatNoteQuickEdit', 'handleStartBeatSummaryQuickEdit', 'handleStartBeatTagsQuickEdit', 'currentEditingBeatRef', 'beatEditSession', 'justify-end', 'w-2.5 cursor-ew-resize bg-cyan-300/0 hover:bg-cyan-300/12']) {
    if (!text.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas beat cards to expose quick metadata action snippet: ${snippet}`)
    }
  }
  for (const snippet of ['commitTimelineFrontmatterMeta', 'cloneAnimaticTimelineFrontmatterMeta', 'updateAnimaticTimelineLaneControlStateRecord', 'updateAnimaticTimelineLaneOrderRecord', 'insertAnimaticTimelineBeatRecord', 'deleteAnimaticTimelineBeatRecord', 'duplicateAnimaticTimelineBeatRecord', 'splitAnimaticTimelineBeatRecord', 'mergeAnimaticTimelineBeatWithNextRecord', 'removeAnimaticTimelineGapBeforeBeatRecord', 'updateAnimaticTimelineBeatTimingOverrideRecords', 'updateGraphMetadata({', "updateNode(resolvedNodeId, {", 'currentParams.beat_ref = targetBeatRef']) {
    if (!text.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas to route timeline mutations through graph-owned upstream owners: ${snippet}`)
    }
  }
  for (const forbiddenSnippet of ['updateAnimaticTimelineMarkdownItemBeatRef({', 'updateAnimaticTimelineMarkdownLaneOrder({', 'updateAnimaticTimelineMarkdownLaneControlState({', 'serializeAnimaticTimelineMarkdownWithItemBeatRef({', 'serializeAnimaticTimelineMarkdownWithLaneOrder({', 'serializeAnimaticTimelineMarkdownWithLaneControlState({', 'serializeAnimaticTimelineMarkdownWithInsertedBeat({', 'serializeAnimaticTimelineMarkdownWithDeletedBeat({', 'await commitMarkdownDocumentText(nextMarkdownText)', 'await commitMarkdownGraphDocumentText(updateResult.markdownText)']) {
    if (text.includes(forbiddenSnippet)) {
      throw new Error(`expected AnimaticCanvas runtime surface to avoid serializer or markdown-first helper snippet: ${forbiddenSnippet}`)
    }
  }
}

export function testAnimaticCanvasAvoidsFixtureOnlyTimelineRows() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  if (!text.includes('It does not ship fixture-only demo rows.')) {
    throw new Error('expected AnimaticCanvas empty state to state that the renderer avoids fixture-only demo rows')
  }
  for (const forbiddenSnippet of ['fake timeline row', 'hardcoded timeline row', 'demoRow', 'mockTimelineRow']) {
    if (text.includes(forbiddenSnippet)) {
      throw new Error(`expected AnimaticCanvas to avoid fixture-only timeline row markers: ${forbiddenSnippet}`)
    }
  }
}

export function testAnimaticCanvasRegistersNativeTimelineHotkeys() {
  const text = readFileSync(resolve(process.cwd(), 'src', 'components', 'AnimaticCanvas.tsx'), 'utf8')
  const transportText = readFileSync(resolve(process.cwd(), 'src', 'components', 'timeline', 'TimelineTransportControls.tsx'), 'utf8')
  const sharedTimelineText = [text, transportText].join('\n')
  for (const snippet of [
    "from '@/components/AnimaticCanvas/animaticKeyboard'",
    'resolveAnimaticTimelineHotkeyAction(event)',
    'shouldIgnoreAnimaticTimelineHotkeys({',
    'isAnimaticTimelineMutationHotkeyAction(action)',
    "window.addEventListener('keydown', onKeyDown)",
    "window.removeEventListener('keydown', onKeyDown)",
    "Play (Space)",
    'Prev Beat (Left Arrow)',
    'Next Beat (Right Arrow)',
    'Reset (R)',
    'Split active beat at playhead (S)',
    'Duplicate active beat after the current beat (D)',
    "action === 'edit-beat-label'",
    "action === 'edit-beat-note'",
    "action === 'edit-beat-summary'",
    "action === 'edit-beat-tags'",
    'Rename ${activeBeat.label} (L)',
    'Edit beat note (N)',
    'Add beat note (N)',
    'Edit beat summary (M)',
    'Add beat summary (M)',
    'Edit beat tags (T)',
    'Add beat tags (T)',
    'CardInlineTextEditor',
    'editRequestKey',
    'onEditingChange',
    'handleCommitBeatFieldEdit',
    "ariaLabel=\"Active beat note\"",
    "ariaLabel={`Beat summary for ${beat.beatRef}`}",
    'selectedLaneId',
    "action === 'toggle-lane-hidden'",
    "action === 'toggle-lane-muted'",
    "action === 'toggle-lane-solo'",
    "action === 'move-lane-up'",
    "action === 'move-lane-down'",
    'laneOptionRefs',
    'selectedOrFirstLaneId',
    'handleFocusLaneOption',
    'role="listbox"',
    'aria-label="Animation timeline lanes"',
    'tabIndex={selectedOrFirstLaneId === lane.id ? 0 : -1}',
    'role="option"',
    'aria-selected={selectedLaneId === lane.id}',
    'onFocus={() => setSelectedLaneId(lane.id)}',
    'SELECTED_LANE_HINTS',
    'TIMELINE_COMPACT_HINT_CHIP_CLASS_NAME',
    'SELECTED_LANE_HINTS.map(hint => (',
    'laneInlineScrollClassName',
    'title={hint.title}',
    "if (event.key === 'ArrowUp')",
    "if (event.key === 'ArrowDown')",
    "if (event.key === 'Home')",
    "if (event.key === 'End')",
    'Tab to focus ${lane.label}; use Arrow Up/Down, Home, End, [ / ], H, U, O',
    "label: '[ / ]'",
    "label: 'H'",
    "label: 'U'",
    "label: 'O'",
    'selectedItemNodeId',
    'selectedLaneVisibleItemContexts',
    'selectedItemContext',
    'selectedOrFirstLaneItemNodeId',
    'handleFocusLaneItemOption',
    "action === 'move-selected-item-prev-beat'",
    "action === 'move-selected-item-next-beat'",
    'laneItemOptionRefs.current[item.nodeId] = node',
    'tabIndex={selectedLaneId === lane.id && selectedOrFirstLaneItemNodeId === item.nodeId ? 0 : -1}',
    'role="option"',
    'aria-selected={selectedItemNodeId === item.nodeId}',
    'Focus ${item.title}; use Arrow Up/Down, Home, End, , and .',
    'timeline-editor-action timeline-editor-action-movable timeline-editor-action-flexible',
    'timeline-editor-action-left-stretch',
    'timeline-editor-action-right-stretch',
    'getTimelineInlineMoveIconButtonClassName(!!nextBeat)',
    'absolute inset-y-0 right-0 z-10 flex items-center gap-0.5 pr-0.5',
    'group-hover/item:pointer-events-auto',
    'group-focus-within/item:pointer-events-auto',
    'focus-visible:ring-cyan-300',
    'setSelectedItemNodeId(item.nodeId)',
    "const itemIndex = selectedLaneVisibleItemContexts.findIndex(entry => entry.nodeId === item.nodeId)",
    'SELECTED_ITEM_HINTS',
    'SELECTED_ITEM_HINTS.map(hint => (',
    'laneInlineScrollClassName',
    "label: ','",
    "label: '.'",
    'beatOptionRefs',
    'selectedOrActiveBeatRef',
    'handleFocusBeatOption',
    'aria-label="Animatic timeline beats"',
    'tabIndex={selectedOrActiveBeatRef === beat.beatRef ? 0 : -1}',
    'aria-selected={isActiveBeat}',
    'Tab to focus ${beat.label}; use Arrow Left/Right, Home, End',
    "if (event.key === 'ArrowLeft')",
    "if (event.key === 'ArrowRight')",
    "title: 'Rename beat (L)'",
    "title: 'Edit note (N)'",
    "title: 'Edit summary (M)'",
    "title: 'Edit tags (T)'",
    "title: 'Duplicate beat (D)'",
    "title: 'Split beat (S)'",
  ]) {
    if (!sharedTimelineText.includes(snippet)) {
      throw new Error(`expected AnimaticCanvas to retain native hotkey contract snippet: ${snippet}`)
    }
  }
}
