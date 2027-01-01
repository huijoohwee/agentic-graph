import React from 'react'
import { SLIDE_STAGE } from 'grph-shared/presentation/slideSettings'
import { PRESENTATION_BASE_SLIDE_SIZE_PX } from '@/lib/print/printLayoutTokens'

/** One step of text on the exported stage, drawn on the larger page that the screen and the PDF use. */
const STAGE_SCALE = PRESENTATION_BASE_SLIDE_SIZE_PX.width / SLIDE_STAGE.width
const SCALE_STEPS = [STAGE_SCALE, 1.75, 1.5, 1.25, 1].filter(scale => scale <= STAGE_SCALE)
/** Measure where the parts stand. A scroll height would also count a step that is still flying in. */
const isTooFull = (slide: HTMLElement): boolean => [...slide.querySelectorAll<HTMLElement>('[data-slide-content]')].some(part =>
  [...part.querySelectorAll<HTMLElement>(':scope > *')].some(child => child.offsetTop - (child.offsetParent === part ? 0 : part.offsetTop) + child.offsetHeight > part.clientHeight + 1))

/** Draw a slide as large as the exported file does. A slide with more on it than fits is drawn smaller, so nothing is cut off. */
export function FittedSlide({ children }: { children: React.ReactNode }) {
  const slide = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const element = slide.current
    if (!element) return
    const fit = (): void => { for (const scale of SCALE_STEPS) { element.style.zoom = String(scale); if (!isTooFull(element)) return } }
    fit()
    // Charts, pictures and fonts arrive later and can make a slide fuller.
    const Observer = element.ownerDocument.defaultView?.ResizeObserver
    if (!Observer) return
    let width = -1, height = -1
    const observer = new Observer(() => {
      const parts = [...element.querySelectorAll<HTMLElement>('[data-slide-content] > *')], nextHeight = parts.reduce((sum, part) => sum + part.offsetHeight, 0), nextWidth = element.offsetWidth
      if (Math.abs(nextHeight - height) < 2 && nextWidth === width) return
      fit()
      height = parts.reduce((sum, part) => sum + part.offsetHeight, 0)
      width = element.offsetWidth
    })
    element.querySelectorAll('[data-slide-content] > *').forEach(part => observer.observe(part))
    return () => observer.disconnect()
  }, [children])
  return <div ref={slide} className="h-full w-full" data-slide-fit="1" style={{ zoom: STAGE_SCALE }}>{children}</div>
}
