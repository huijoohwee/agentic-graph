import assert from 'node:assert/strict'
import { computeViewerScrollTopForElement, scrollViewerToElement } from '@/features/markdown-workspace/markdownScrollUtils'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

export const testMarkdownScrollUtilsRespectsScrollPaddingTop = () => {
  const top = computeViewerScrollTopForElement({
    viewerTopPx: 100,
    viewerScrollTopPx: 0,
    elementTopPx: 520,
    scrollPaddingTopPx: 146,
  })
  if (top !== 274) {
    throw new Error(`expected target top 274 but got ${top}`)
  }
}

export const testMarkdownScrollUtilsClampsTargetTopToZero = () => {
  const top = computeViewerScrollTopForElement({
    viewerTopPx: 100,
    viewerScrollTopPx: 0,
    elementTopPx: 120,
    scrollPaddingTopPx: 200,
  })
  if (top !== 0) {
    throw new Error(`expected target top 0 but got ${top}`)
  }
}

export const testMarkdownScrollUtilsMeasuresPinnedHeadingsWhereTheyBelong = () => {
  const { dom, restore } = initJsdomHarness('<main><section style="position: sticky; top: 0px"><h2>Earlier</h2></section></main>')
  try {
    const viewer = dom.window.document.querySelector('main')!
    const pinned = viewer.querySelector('section')!
    const heading = viewer.querySelector('h2')!
    viewer.scrollTop = 900
    // Pinned at the top while the page is 900px down; it belongs 200px from the start.
    heading.getBoundingClientRect = () => ({ top: pinned.style.position === 'sticky' ? 0 : -700 }) as DOMRect
    let target = -1
    viewer.scrollTo = ((options: ScrollToOptions) => { target = options.top ?? -1 }) as typeof viewer.scrollTo
    scrollViewerToElement(viewer, heading)
    assert.equal(target, 200)
    assert.equal(pinned.style.position, 'sticky', 'measuring leaves the heading pinned')
  } finally {
    restore()
  }
}
