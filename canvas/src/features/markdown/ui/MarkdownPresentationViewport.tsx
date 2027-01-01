import React from 'react'
import ZoomPanViewport from '@/features/panels/views/preview-panel/ui/ZoomPanViewport'
import { SlideFrame } from './SlideFrame'
import { PresentationNotes } from './PresentationNotes'
import type { TokenWithLines } from './markdownPreviewLex'
import { LS_KEYS, type LsStorageKey } from '@/lib/config'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'

type MarkdownPresentationViewportProps = {
  isOpen: boolean
  storageKey?: LsStorageKey
  baseSlideSize: { w: number; h: number }
  slideFramePaddingPx?: number
  baseFrameClass: string
  slideClass: string
  slideStyle: React.CSSProperties
  /** How the slide with this key enters. */
  slideTransition?: { key: number; name: string }
  onDoubleClick: (e: React.MouseEvent) => void
  children: React.ReactNode
  showSpeakerNotes?: boolean
  notesTokens?: TokenWithLines[] | null
  activeDocumentPath?: string
  uiPanelTextFontClass?: string
  uiPanelMonospaceTextClass?: string
  mermaidFrontmatterConfig?: Record<string, unknown> | null
  rootThemeMode?: 'light' | 'dark'
  previewOverlayScope?: 'viewport' | 'container'
  previewOverlayPortalTarget?: HTMLElement | null
  disablePan?: boolean
  showControls?: boolean
  lockViewportAtFitScale?: boolean
}

export function MarkdownPresentationViewport(props: MarkdownPresentationViewportProps) {
  const {
    isOpen,
    storageKey = LS_KEYS.previewZoomPanSlides,
    baseSlideSize,
    slideFramePaddingPx,
    baseFrameClass,
    slideClass,
    slideStyle,
    slideTransition,
    onDoubleClick,
    children,
    showSpeakerNotes,
    notesTokens,
    activeDocumentPath,
    uiPanelTextFontClass,
    uiPanelMonospaceTextClass,
    mermaidFrontmatterConfig,
    rootThemeMode,
    previewOverlayScope,
    previewOverlayPortalTarget,
    disablePan = false,
    showControls = false,
    lockViewportAtFitScale,
  } = props

  return (
    <>
      <ZoomPanViewport
        open={isOpen}
        storageKey={storageKey}
        getContentSize={() => ({ w: baseSlideSize.w, h: baseSlideSize.h })}
        fitOnOpen
        frameAspectRatio={baseSlideSize.w / baseSlideSize.h}
        showControls={showControls}
        showZoomIndicator={true}
        framePaddingPx={slideFramePaddingPx}
        disablePan={disablePan}
        frameClassName={[baseFrameClass, slideClass].filter(Boolean).join(' ')}
        lockViewportAtFitScale={lockViewportAtFitScale}
      >
        <section
          style={{ width: `${baseSlideSize.w}px`, height: `${baseSlideSize.h}px` }}
          aria-label="Slide Canvas"
        >
          <SlideFrame
            key={slideTransition?.key}
            frameClassName="w-full h-full"
            slideStyle={slideStyle}
            transition={slideTransition?.name}
            onDoubleClick={onDoubleClick}
          >
            {children}
          </SlideFrame>
        </section>
      </ZoomPanViewport>
      {showSpeakerNotes && notesTokens && notesTokens.length > 0 ? (
        <PresentationNotes
          notesTokens={notesTokens}
          activeDocumentPath={activeDocumentPath || ''}
          uiPanelTextFontClass={uiPanelTextFontClass || ''}
          uiPanelMonospaceTextClass={uiPanelMonospaceTextClass || ''}
          mermaidFrontmatterConfig={mermaidFrontmatterConfig || null}
          rootThemeMode={rootThemeMode || 'light'}
          previewOverlayScope={previewOverlayScope || 'viewport'}
          previewOverlayPortalTarget={previewOverlayPortalTarget || null}
          className={`w-full max-h-56 overflow-auto border-t ${UI_THEME_TOKENS.panel.divider} ${UI_THEME_TOKENS.panel.bg}`}
        />
      ) : null}
    </>
  )
}
