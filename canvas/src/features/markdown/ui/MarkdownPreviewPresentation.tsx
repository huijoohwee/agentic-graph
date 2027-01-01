import React from 'react'
import { MarkdownPanelLayout } from '@/features/markdown/ui/MarkdownPanelLayout'
import { useGraphStore } from '@/hooks/useGraphStore'
import { LS_KEYS } from '@/lib/config'
import { PRESENTATION_BASE_SLIDE_SIZE_PX } from '@/lib/print/printLayoutTokens'
import PreviewOverlay from '@/features/panels/views/preview-panel/ui/PreviewOverlay'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { findSlideHeading } from 'grph-shared/presentation/slideSource'
import { lexMarkdownContent, type TokenWithLines } from './markdownPreviewLex'
import { getSlideTokens, type Slide } from './markdownPreviewSlides'
import type { HighlightedLineRange, MarkdownGeoDatasetIntegration } from './MarkdownRendererTypes'
import type { MarkdownFragmentConfig } from './markdownPreviewFragments'
import {
  buildBackgroundStyle,
  buildSlideBody,
  buildSlidePreview,
  buildTwoColumnTokens,
  getSlideVisualMeta,
} from './markdownPresentationSlides'
import { findLineRangeFromTarget } from '@/features/markdown/ui/markdownPreviewContextMenuUtils'
import { MarkdownPresentationViewport } from './MarkdownPresentationViewport'
import { SlidesSidebar } from './SlidesSidebar'
import type { MarkdownSourceFilesPanelIntegration } from './markdownSourceFilesPanelTypes'
import { MARKDOWN_SLIDES_SIDEBAR_CLASS_NAME } from './markdownPresentationResponsiveClasses'

import { PresentationSlideBar, useSlideEdits } from './PresentationSlideBar'
import { nextShownPosition } from './useMarkdownPresentation'
import { usePresentationEffects } from './usePresentationEffects'
import { resolvePresentationFrameModel } from './markdownPresentationFrame'
import type { ReplaceLineRange } from './replaceChangedLines'

export { SlidesSidebar }

const BASE_SLIDE_SIZE = { w: PRESENTATION_BASE_SLIDE_SIZE_PX.width, h: PRESENTATION_BASE_SLIDE_SIZE_PX.height }

type MarkdownPreviewPresentationProps = {
  rootRef: (el: HTMLElement | null) => void
  onClick?: (e: React.MouseEvent<HTMLElement>) => void
  onContextMenu?: (e: React.MouseEvent<HTMLElement>) => void
  onRegisterFullscreenHandler?: (fn: (() => void) | null) => void
  headMeta: Record<string, unknown>
  slides: Slide[]
  activeSlideId: number
  orderedSlideIndices: number[]
  setActiveSlideIndex: (index: number) => void
  slideOrder: number[]
  setSlideOrder: (order: number[]) => void
  activeFragmentConfig: MarkdownFragmentConfig
  activeFragmentStep: number
  markdownWordWrap: boolean
  markdownTextHighlight: boolean
  selectionKind: 'node' | 'edge' | null
  uiPanelTextFontClass: string
  uiPanelMonospaceTextClass: string
  previewOverlayScope: 'viewport' | 'container'
  previewOverlayPortalTarget: HTMLElement | null
  highlightedLineRange: HighlightedLineRange
  activeDocumentPath: string
  mermaidFrontmatterConfig: Record<string, unknown> | null
  rootThemeMode: 'light' | 'dark'
  effectiveHighlightBackgroundColor: string | null
  effectiveHighlightUnderlineColor: string | null
  onPreviewClick?: (line: number) => void
  onShowInEditor?: (line: number) => void
  onSlideContextMenu?: (slideIdx: number, e: React.MouseEvent) => void
  /** Shows the slide bar. Without `onReplaceLineRange` it only steps through the deck. */
  showSlideBar?: boolean
  markdownText: string
  onReplaceLineRange?: ReplaceLineRange
  onPrevious: () => void
  onNext: () => void
  showSidebar: boolean
  showSlidesSidebar: boolean
  setShowSlidesSidebar: (show: boolean) => void
  sidebarPosition?: 'left' | 'right'
  onTocSelect?: (id: string) => void
  onTocDoubleClick?: (id: string) => void
  onTocReorder?: (parentId: string | null, fromIndex: number, toIndex: number) => void
  collapsedIds?: Set<string>
  onToggleCollapse?: (id: string) => void
  onExpandAll?: () => void
  onCollapseAll?: () => void
  allCollapsed?: boolean
  sourceFiles?: Array<{ id: string; name: string; text?: string | null; active?: boolean }>
  onSourceFileSelect?: (id: string) => void
  sourceFilesPanelIntegration?: MarkdownSourceFilesPanelIntegration
  geoDatasetIntegration?: MarkdownGeoDatasetIntegration
}

export function MarkdownPreviewPresentation(props: MarkdownPreviewPresentationProps) {
  const uiPanelMicroLabelTextSizeClass = useGraphStore(s => s.uiPanelMicroLabelTextSizeClass || 'text-xs')
  const {
    rootRef,
    onClick,
    onContextMenu,
    onRegisterFullscreenHandler,
    headMeta,
    slides,
    activeSlideId,
    orderedSlideIndices,
    setActiveSlideIndex,
    slideOrder,
    setSlideOrder,
    activeFragmentConfig,
    activeFragmentStep,
    markdownWordWrap,
    markdownTextHighlight,
    selectionKind,
    uiPanelTextFontClass,
    uiPanelMonospaceTextClass,
    previewOverlayScope,
    previewOverlayPortalTarget,
    highlightedLineRange,
    activeDocumentPath,
    mermaidFrontmatterConfig,
    rootThemeMode,
    effectiveHighlightBackgroundColor,
    effectiveHighlightUnderlineColor,
    onPreviewClick,
    onShowInEditor,
    onSlideContextMenu,
    showSlideBar = false,
    markdownText,
    onReplaceLineRange,
    onPrevious,
    onNext,
    showSidebar,
    showSlidesSidebar,
    setShowSlidesSidebar,
    sidebarPosition,
    onTocSelect,
    onTocDoubleClick,
    onTocReorder,
    collapsedIds,
    onToggleCollapse,
    onExpandAll,
    onCollapseAll,
    allCollapsed,
    sourceFiles,
    onSourceFileSelect,
    sourceFilesPanelIntegration,
    geoDatasetIntegration,
  } = props

  const {
    isSlidesFullscreenOpen,
    setIsSlidesFullscreenOpen,
    showSpeakerNotes,
    isSidebarHovered,
    handleSidebarMouseEnter,
    handleSidebarMouseLeave,
    activeTransitionKey,
    previewOverlayContainerRef,
  } = usePresentationEffects({
    slides,
    activeSlideId,
    headMeta,
    onRegisterFullscreenHandler,
    setShowSlidesSidebar,
    showSlidesSidebar,
    onAdvance: () => { const next = nextShownPosition(slides, orderedSlideIndices, orderedSlideIndices.indexOf(activeSlideId), 1); if (next >= 0) setActiveSlideIndex(next) },
  })

  const editSlide = useSlideEdits(markdownText, onReplaceLineRange)
  /** A new order is saved in the source. Without a source to write to it lasts until the deck changes. */
  const changeSlideOrder = React.useCallback((order: number[]) => {
    if (!editSlide) setSlideOrder(order)
    else if (order.some((slide, at) => slide !== at)) editSlide({ type: 'order', order })
  }, [editSlide, setSlideOrder])

  const hasSlides = React.useMemo(
    () => slides.length > 0,
    [slides.length],
  )

  const safeActiveSlideId = React.useMemo(() => {
    if (!hasSlides) return 0
    if (activeSlideId >= 0 && activeSlideId < slides.length) return activeSlideId
    return 0
  }, [activeSlideId, hasSlides, slides.length])

  const currentSlide = hasSlides ? slides[safeActiveSlideId] : undefined
  const slideTokens = React.useMemo(
    () => (currentSlide?.text.trim() ? getSlideTokens(currentSlide) : null),
    [currentSlide],
  )
  /** The outline lists slide headings, so it must not read settings blocks as headings. */
  const outlineTokens = React.useMemo(() => slides.flatMap(getSlideTokens), [slides])
  const twoColumnTokens = React.useMemo(
    () => (currentSlide ? buildTwoColumnTokens({ slide: currentSlide, headMeta }) : null),
    [currentSlide, headMeta],
  )

  const slideBody = React.useMemo(
    () =>
      buildSlideBody({
        hasSlides,
        slides,
        safeActiveSlideId,
        twoColumnTokens,
        slideTokens,
        headMeta,
        activeDocumentPath,
        highlightedLineRange,
        markdownWordWrap,
        markdownTextHighlight,
        selectionKind,
        uiPanelTextFontClass,
        uiPanelMonospaceTextClass,
        uiPanelMicroLabelTextSizeClass,
        previewOverlayScope,
        previewOverlayPortalTarget,
        activeFragmentConfig,
        activeFragmentStep,
        mermaidFrontmatterConfig,
        rootThemeMode,
        effectiveHighlightBackgroundColor,
        effectiveHighlightUnderlineColor,
        geoDatasetIntegration,
      }),
    [
      hasSlides,
      slides,
      safeActiveSlideId,
      twoColumnTokens,
      slideTokens,
      headMeta,
      activeDocumentPath,
      uiPanelMicroLabelTextSizeClass,
      highlightedLineRange,
      markdownWordWrap,
      markdownTextHighlight,
      selectionKind,
      uiPanelTextFontClass,
      uiPanelMonospaceTextClass,
      previewOverlayScope,
      previewOverlayPortalTarget,
      activeFragmentConfig,
      activeFragmentStep,
      mermaidFrontmatterConfig,
      rootThemeMode,
      effectiveHighlightBackgroundColor,
      effectiveHighlightUnderlineColor,
      geoDatasetIntegration,
    ],
  )

  const slideMeta = (slides[safeActiveSlideId]?.meta || {}) as Record<string, unknown>
  const headMetaRecord = headMeta as Record<string, unknown>
  const {
    slideClass,
    backgroundRaw,
    backgroundSize,
    backgroundPosition,
    themeStyle,
  } = getSlideVisualMeta(slideMeta, headMetaRecord, uiPanelTextFontClass)
  const slideStyle = buildBackgroundStyle(activeDocumentPath, backgroundRaw, backgroundSize, backgroundPosition)

  const isAcademicTheme = themeStyle === 'academic'
  const slideContent = slideBody

  const frameModel = React.useMemo(
    () =>
      resolvePresentationFrameModel({
        slideMeta,
        headMeta: headMetaRecord,
        isAcademicTheme,
      }),
    [headMetaRecord, isAcademicTheme, slideMeta],
  )
  const slideFramePaddingPx = frameModel.slideFramePaddingPx
  const baseFrameClass = frameModel.baseFrameClass

  const [sidebarFocusSlideId, setSidebarFocusSlideId] = React.useState<number | null>(null)

  React.useEffect(() => {
    if (!isSlidesFullscreenOpen) {
      setSidebarFocusSlideId(null)
    }
  }, [isSlidesFullscreenOpen])

  const slideCount = orderedSlideIndices.length

  const focusSlideId = sidebarFocusSlideId ?? activeSlideId

  const notesTokens = React.useMemo(() => {
    const notes = showSpeakerNotes ? slides[safeActiveSlideId]?.notes : null
    return notes ? lexMarkdownContent(notes, 0).tokens : null
  }, [safeActiveSlideId, showSpeakerNotes, slides])

  const activeSlideHeading = React.useMemo(() => {
    const heading = findSlideHeading(slides[focusSlideId]?.text || '')
    return heading.length <= 60 ? heading : `${heading.slice(0, 57)}...`
  }, [focusSlideId, slides])

  const renderSlidePreview = React.useCallback(
    (slideIdx: number) =>
      buildSlidePreview({
        slideIdx,
        slides,
        headMeta,
        activeDocumentPath,
        uiPanelTextFontClass,
        uiPanelMonospaceTextClass,
        uiPanelMicroLabelTextSizeClass,
        mermaidFrontmatterConfig,
        rootThemeMode,
        previewOverlayScope,
        previewOverlayPortalTarget,
      }),
    [
      slides,
      headMeta,
      activeDocumentPath,
      uiPanelTextFontClass,
      uiPanelMonospaceTextClass,
      uiPanelMicroLabelTextSizeClass,
      mermaidFrontmatterConfig,
      rootThemeMode,
      previewOverlayScope,
      previewOverlayPortalTarget,
    ],
  )

  const handleDoubleClick = React.useCallback(
    (e: React.MouseEvent) => {
      if (onShowInEditor) {
        const range = findLineRangeFromTarget(e.currentTarget as unknown as HTMLElement, e.target)
        if (range) {
          onShowInEditor(range.startLine)
          return
        }
        const currentSlide = slides[safeActiveSlideId]
        if (currentSlide) {
          onShowInEditor(currentSlide.startLine)
          return
        }
      }
      if (onPreviewClick) {
        const range = findLineRangeFromTarget(e.currentTarget as unknown as HTMLElement, e.target)
        if (range) {
          onPreviewClick(range.startLine)
          return
        }
        // Fallback to active slide start if clicking on slide background
        const currentSlide = slides[safeActiveSlideId]
        if (currentSlide) {
          onPreviewClick(currentSlide.startLine)
          return
        }
      }
      setIsSlidesFullscreenOpen(true)
    },
    [onShowInEditor, onPreviewClick, setIsSlidesFullscreenOpen, slides, safeActiveSlideId],
  )

  return (
    <>
      <MarkdownPanelLayout
        showSidebar={showSidebar}
        uiPanelTextFontClass={uiPanelTextFontClass}
        uiPanelMicroLabelTextSizeClass={uiPanelMicroLabelTextSizeClass}
        tokens={outlineTokens}
        sidebarPosition={sidebarPosition}
        onTocSelect={onTocSelect}
        onTocDoubleClick={onTocDoubleClick}
        onTocReorder={onTocReorder}
        collapsedIds={collapsedIds}
        onToggleCollapse={onToggleCollapse}
        onExpandAll={onExpandAll}
        onCollapseAll={onCollapseAll}
        allCollapsed={allCollapsed}
        sourceFiles={sourceFiles}
        onSourceFileSelect={onSourceFileSelect}
        sourceFilesPanelIntegration={sourceFilesPanelIntegration}
      >
        <section
          ref={rootRef}
          tabIndex={0}
          onClick={onClick}
          onContextMenu={onContextMenu}
          className={[
            `relative flex-1 min-h-0 w-full overflow-hidden outline-none flex flex-col ${UI_THEME_TOKENS.panel.bg}`,
            uiPanelTextFontClass,
          ].join(' ')}
          data-testid="markdown-presentation-root"
          data-agentic-heading-scale="presentation"
        >
          {showSlideBar ? (
            <PresentationSlideBar slides={slides} headMeta={headMeta} activeSlideId={activeSlideId} order={orderedSlideIndices} step={activeFragmentStep}
              steps={activeFragmentConfig.enabled ? activeFragmentConfig.steps : 0} onPrevious={onPrevious} onNext={onNext} onSelect={setActiveSlideIndex} edit={editSlide} />
          ) : null}
          <main className="flex-1 min-h-0 flex flex-col items-center justify-center p-4">
            <MarkdownPresentationViewport
              isOpen={true}
              storageKey={LS_KEYS.previewZoomPanSlides}
              baseSlideSize={BASE_SLIDE_SIZE}
              slideFramePaddingPx={slideFramePaddingPx}
              baseFrameClass={baseFrameClass}
              slideClass={slideClass}
              slideStyle={slideStyle}
              onDoubleClick={handleDoubleClick}
              disablePan={true}
              showControls={false}
              lockViewportAtFitScale={true}
            >
              {slideContent}
            </MarkdownPresentationViewport>
          </main>
        </section>
      </MarkdownPanelLayout>
      <PreviewOverlay
        open={isSlidesFullscreenOpen}
        onClose={() => setIsSlidesFullscreenOpen(false)}
        scope={previewOverlayScope}
        portalTarget={previewOverlayPortalTarget}
      >
        <section ref={previewOverlayContainerRef} className="w-full h-full bg-[color:var(--kg-panel-bg)] relative overflow-hidden">
          {/* Sidebar Trigger Area */}
          <section
            className={`absolute left-0 top-0 bottom-0 w-2 z-[60] bg-transparent ${UI_THEME_TOKENS.button.hoverBg} transition-colors duration-200`}
            title="Show Slides Sidebar"
            onMouseEnter={handleSidebarMouseEnter}
            onMouseLeave={handleSidebarMouseLeave}
          />
          <section className="w-full h-full flex" onContextMenu={onContextMenu}>
            <aside
              className={`absolute left-0 top-0 h-full z-[50] transition-transform duration-300 ease-in-out ${UI_THEME_TOKENS.panel.bg} border-r ${UI_THEME_TOKENS.panel.divider} shadow-[var(--kg-shadow-overlay)] ${
                showSlidesSidebar || isSidebarHovered ? 'translate-x-0' : '-translate-x-full'
              }`}
              onMouseEnter={handleSidebarMouseEnter}
              onMouseLeave={handleSidebarMouseLeave}
            >
              <section className={`${MARKDOWN_SLIDES_SIDEBAR_CLASS_NAME} h-full flex flex-col overflow-hidden`}>
                <SlidesSidebar
                  embedded={true}
                  orderedSlideIndices={orderedSlideIndices}
                  activeSlideId={activeSlideId}
                  slideOrder={slideOrder}
                  slideCount={slideCount}
                  activeSlideHeading={activeSlideHeading}
                  showSlideThumbnails={true}
                  onToggleShowSlideThumbnails={() => setShowSlidesSidebar(!showSlidesSidebar)}
                  onSidebarFocusSlideIdChange={setSidebarFocusSlideId}
                  onActiveSlideIndexChange={setActiveSlideIndex}
                  onSlideOrderChange={changeSlideOrder}
                  renderSlidePreview={renderSlidePreview}
                  onSlideContextMenu={onSlideContextMenu}
                  width="w-full"
                />
              </section>
            </aside>
            <main className="flex-1 min-w-0 flex flex-col">
            <MarkdownPresentationViewport
              isOpen={isSlidesFullscreenOpen}
              storageKey={LS_KEYS.previewZoomPanSlides}
              baseSlideSize={BASE_SLIDE_SIZE}
              slideFramePaddingPx={slideFramePaddingPx}
              baseFrameClass={baseFrameClass}
              slideClass={slideClass}
              slideStyle={slideStyle}
              slideTransition={{ key: activeSlideId, name: activeTransitionKey }}
              onDoubleClick={handleDoubleClick}
              disablePan={true}
              showControls={false}
              showSpeakerNotes={showSpeakerNotes}
              notesTokens={notesTokens}
              activeDocumentPath={activeDocumentPath}
              uiPanelTextFontClass={uiPanelTextFontClass}
              uiPanelMonospaceTextClass={uiPanelMonospaceTextClass}
              mermaidFrontmatterConfig={mermaidFrontmatterConfig}
              rootThemeMode={rootThemeMode}
              previewOverlayScope={previewOverlayScope}
              previewOverlayPortalTarget={previewOverlayPortalTarget}
              lockViewportAtFitScale={true}
            >
              {slideContent}
            </MarkdownPresentationViewport>
          </main>
          </section>
        </section>
      </PreviewOverlay>
    </>
  )
}
