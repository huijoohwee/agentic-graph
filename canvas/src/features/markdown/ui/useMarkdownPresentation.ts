import React from 'react'
import { isEditableTarget } from '@/lib/canvas/arrangeShortcuts'
import { isSlideHidden } from 'grph-shared/presentation/slideSettings'
import type { Slide } from '@/features/markdown/ui/markdownPreviewSlides'
import type { HighlightedLineRange } from './MarkdownRendererTypes'
import {
  type MarkdownFragmentConfig,
  DEFAULT_FRAGMENT_CONFIG,
  buildSlideFragmentConfig,
  normalizeSlideOrder,
} from './markdownPreviewFragments'

type MarkdownPresentationApiRef = React.MutableRefObject<{
  prev: () => void
  next: () => void
  enterFullscreen?: () => void
  setShowSlideThumbnails?: (show: boolean) => void
} | null>

/** The next place that is not hidden, or -1 at the end of the show. */
export const nextShownPosition = (slides: readonly Slide[], order: readonly number[], from: number, by: 1 | -1): number => {
  for (let at = Math.min(Math.max(0, from), order.length - 1) + by; at >= 0 && at < order.length; at += by) if (!isSlideHidden(slides[order[at]!]?.meta.hidden)) return at
  return -1
}

type MarkdownPresentationSlideState = {
  activeSlideIndex: number
  slideCount: number
  activeSlideLine: number
}

type UseMarkdownPresentationArgs = {
  slides: Slide[]
  headMeta: Record<string, unknown>
  markdownPresentationMode: boolean
  highlightedLineRange: HighlightedLineRange
  presentationApiRef?: MarkdownPresentationApiRef
  onPresentationSlideStateChange?: (state: MarkdownPresentationSlideState) => void
  setShowSlideThumbnails?: (show: boolean) => void
}

export const useMarkdownPresentation = (args: UseMarkdownPresentationArgs) => {
  const {
    slides,
    headMeta,
    markdownPresentationMode,
    highlightedLineRange,
    presentationApiRef,
    onPresentationSlideStateChange,
    setShowSlideThumbnails,
  } = args

  const [activeSlideIndex, setActiveSlideIndex] = React.useState(0)
  const [slideOrder, setSlideOrder] = React.useState<number[]>([])

  const orderedSlideIndices = React.useMemo(
    () => normalizeSlideOrder(slideOrder, slides.length),
    [slideOrder, slides.length],
  )

  const activeSlideId =
    orderedSlideIndices[
      Math.min(Math.max(0, activeSlideIndex), Math.max(0, orderedSlideIndices.length - 1))
    ] ?? 0
  const slideCount = slides.length
  const activeSlideLine = React.useMemo(
    () => slides[activeSlideId]?.startLine || 0,
    [activeSlideId, slides],
  )

  const slideFragmentConfigs = React.useMemo(() => {
    const headMetaRecord = headMeta as Record<string, unknown>
    if (!slides.length) return [] as MarkdownFragmentConfig[]
    return slides.map(slide =>
      buildSlideFragmentConfig(headMetaRecord, (slide.meta || {}) as Record<string, unknown>, slide.clickSteps),
    )
  }, [headMeta, slides])

  const activeFragmentConfig =
    slideFragmentConfigs[activeSlideId] || DEFAULT_FRAGMENT_CONFIG
  const [activeFragmentStep, setActiveFragmentStep] = React.useState(0)
  const fullscreenHandlerRef = React.useRef<(() => void) | null>(null)
  const pendingEnterFullscreenRef = React.useRef(false)
  /** Going back opens the previous slide with every step already shown. */
  const openOnLastStepRef = React.useRef(false)
  const slidesSignatureRef = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (!markdownPresentationMode) return
    setSlideOrder(prev => normalizeSlideOrder(prev, slides.length))
  }, [markdownPresentationMode, slides.length])

  React.useEffect(() => {
    const signature = slides.map(s => `${s.startLine}-${s.endLine}-${s.endLine - s.startLine}`).join('|')
    if (slidesSignatureRef.current == null) {
      slidesSignatureRef.current = signature
      return
    }
    if (slidesSignatureRef.current === signature) return
    slidesSignatureRef.current = signature
    if (!markdownPresentationMode) return
    setSlideOrder([])
  }, [markdownPresentationMode, slides])

  React.useEffect(() => {
    const maxIdx = Math.max(0, orderedSlideIndices.length - 1)
    setActiveSlideIndex(i => Math.min(Math.max(0, i), maxIdx))
  }, [orderedSlideIndices.length])

  React.useEffect(() => {
    setActiveFragmentStep(openOnLastStepRef.current && markdownPresentationMode ? activeFragmentConfig.steps : 0)
    openOnLastStepRef.current = false
  // The step resets on a slide change only, not when an edit changes the step count.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markdownPresentationMode, activeSlideId])

  const handleRegisterFullscreenHandler = React.useCallback((fn: (() => void) | null) => {
    fullscreenHandlerRef.current = fn ? () => fn() : null
    if (fullscreenHandlerRef.current && pendingEnterFullscreenRef.current) {
      pendingEnterFullscreenRef.current = false
      fullscreenHandlerRef.current()
    }
  }, [])

  const enterFullscreen = React.useCallback(() => {
    fullscreenHandlerRef.current?.()
  }, [])

  const goPrev = React.useCallback(() => {
    const cfg = activeFragmentConfig
    if (cfg.enabled && activeFragmentStep > 0) {
      setActiveFragmentStep(step => (step > 0 ? step - 1 : 0))
      return
    }
    const prevOrderedIndex = nextShownPosition(slides, orderedSlideIndices, activeSlideIndex, -1)
    if (prevOrderedIndex < 0) return
    openOnLastStepRef.current = true
    setActiveSlideIndex(prevOrderedIndex)
  }, [
    activeFragmentConfig,
    activeFragmentStep,
    activeSlideIndex,
    orderedSlideIndices,
    slides,
  ])

  const goNext = React.useCallback(() => {
    const cfg = activeFragmentConfig
    if (cfg.enabled && cfg.steps > 0 && activeFragmentStep < cfg.steps) {
      setActiveFragmentStep(step => {
        const next = step + 1
        return next > cfg.steps ? cfg.steps : next
      })
      return
    }
    const nextOrderedIndex = nextShownPosition(slides, orderedSlideIndices, activeSlideIndex, 1)
    if (nextOrderedIndex < 0) return
    setActiveSlideIndex(nextOrderedIndex)
    setActiveFragmentStep(0)
  }, [
    activeFragmentConfig,
    activeFragmentStep,
    activeSlideIndex,
    orderedSlideIndices,
    slides,
  ])

  React.useEffect(() => {
    if (!markdownPresentationMode) {
      if (presentationApiRef) presentationApiRef.current = null
      return
    }
    if (presentationApiRef) {
      presentationApiRef.current = {
        prev: goPrev,
        next: goNext,
        enterFullscreen: () => {
          const handler = fullscreenHandlerRef.current
          if (handler) handler()
          else pendingEnterFullscreenRef.current = true
        },
        setShowSlideThumbnails,
      }
    }
    onPresentationSlideStateChange?.({
      activeSlideIndex: Math.min(
        Math.max(0, activeSlideIndex),
        Math.max(0, orderedSlideIndices.length - 1),
      ),
      slideCount: Math.max(0, slideCount),
      activeSlideLine,
    })
  }, [
    activeSlideIndex,
    activeSlideId,
    activeSlideLine,
    goNext,
    goPrev,
    markdownPresentationMode,
    onPresentationSlideStateChange,
    presentationApiRef,
    orderedSlideIndices.length,
    slideCount,
    setShowSlideThumbnails,
  ])

  React.useEffect(() => {
    if (!markdownPresentationMode) return
    if (!highlightedLineRange) return
    const target = highlightedLineRange.start
    const idx = slides.findIndex(s => target >= s.startLine && target <= s.endLine)
    if (idx >= 0) {
      const next = orderedSlideIndices.indexOf(idx)
      const nextIdx = next >= 0 ? next : idx
      setActiveSlideIndex(prev => (prev === nextIdx ? prev : nextIdx))
    }
  }, [highlightedLineRange, markdownPresentationMode, orderedSlideIndices, slides])

  React.useEffect(() => {
    if (!markdownPresentationMode) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
        e.preventDefault()
        goNext()
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
        e.preventDefault()
        goPrev()
      } else if (e.key === 'Home') {
        e.preventDefault()
        setActiveSlideIndex(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        setActiveSlideIndex(Math.max(0, slides.length - 1))
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        enterFullscreen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goNext, goPrev, markdownPresentationMode, slides.length, enterFullscreen])

  return {
    activeSlideIndex,
    setActiveSlideIndex,
    slideOrder,
    setSlideOrder,
    orderedSlideIndices,
    activeSlideId,
    activeFragmentConfig,
    activeFragmentStep,
    goPrev,
    goNext,
    handleRegisterFullscreenHandler,
    enterFullscreen: () => {
      fullscreenHandlerRef.current?.()
    },
  }
}
