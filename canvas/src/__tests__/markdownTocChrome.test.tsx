import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { MarkdownTocDropMarkers, MarkdownTocReorderHandle } from '@/features/markdown/ui/MarkdownTocChrome'
import { TreeChevron as DisclosureChevron } from 'agentic-design-system/react/tree'
import { UI_RESPONSIVE_COMPACT_GLYPH_CLASSNAME } from '@/lib/ui/responsiveElementClasses'

export async function testMarkdownTocChromeCentralizesSharedTocRowUi() {
  const { dom, restore } = initJsdomHarness()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let dragStarts = 0

  try {
    await act(async () => {
      root.render(
        React.createElement(
          'section',
          { className: 'group relative' },
          React.createElement(MarkdownTocDropMarkers, { dragState: 'top', showArrow: true }),
          React.createElement(DisclosureChevron, { expanded: false }),
          React.createElement(DisclosureChevron, { expanded: true }),
          React.createElement(MarkdownTocReorderHandle, {
            ariaLabel: 'Reorder item',
            title: 'Reorder item',
            className: 'handle',
            iconClassName: UI_RESPONSIVE_COMPACT_GLYPH_CLASSNAME,
            onDragStart: () => {
              dragStarts += 1
            },
            onDragEnd: () => void 0,
          }),
        ),
      )
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    const topMarker = container.querySelector('.-top-1')
    if (!(topMarker instanceof dom.window.HTMLElement)) throw new Error('expected shared TOC chrome to render top drop marker')

    const chevrons = container.querySelectorAll('.agentic-tree-chevron')
    if (chevrons.length !== 2 || chevrons[0].getAttribute('data-expanded') !== 'false' ||
      chevrons[1].getAttribute('data-expanded') !== 'true' ||
      chevrons[0].querySelector('svg')?.innerHTML !== chevrons[1].querySelector('svg')?.innerHTML) {
      throw new Error('expected one design system chevron for both disclosure states')
    }

    const handle = container.querySelector('button[aria-label="Reorder item"]')
    if (!(handle instanceof dom.window.HTMLButtonElement)) throw new Error('expected shared TOC chrome to render reorder handle')
    handle.dispatchEvent(new dom.window.Event('dragstart', { bubbles: true }))
    if (dragStarts !== 1) throw new Error(`expected TOC chrome drag handle to fire once, got ${String(dragStarts)}`)
  } finally {
    await act(async () => {
      root.unmount()
    })
    restore()
  }
}
