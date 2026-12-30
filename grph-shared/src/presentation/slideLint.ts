import type { SlideDeckSpec, SlideFinding, SlideFindingCode } from './slideDeck.js'
import { estimateTextHeight, tableRowHeights } from './slideText.js'

/** Estimate layout problems. Sizes come from average glyph widths, so a clean result is likely, not certain. */
export const lintSlideDeck = (deck: SlideDeckSpec): { ok: boolean; findings: SlideFinding[] } => {
  const findings: SlideFinding[] = [...(deck.sourceFindings ?? [])]
  if (deck.slides.length === 0) findings.push({ slideIndex: 0, slideId: 'deck-empty', code: 'empty_slide', message: 'Slide deck contains zero slides.' })
  for (const slide of deck.slides) {
    const report = (code: SlideFindingCode, message: string, elementId?: string): void => {
      findings.push({ slideIndex: slide.index, slideId: slide.id, ...(elementId ? { elementId } : {}), code, message })
    }
    const shown = slide.elements.some(element => element.kind !== 'note' && (element.text.trim() || element.image || element.video || element.chart))
    if (!slide.title.trim()) {
      if (shown) report('missing_title', `Slide "${slide.id}" has no title, which screen readers and the outline need.`)
      else report('empty_slide', `Slide "${slide.id}" has no title and no visible content elements.`)
    }
    slide.elements.forEach((element, index) => {
      const { id, x, y, width, height, fontSize } = element
      if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > deck.stageWidth || y + height > deck.stageHeight)
        report('off_stage', `Element "${id}" exceeds stage bounds [0, ${deck.stageWidth}]x[0, ${deck.stageHeight}].`, id)
      if (!element.chart && !element.image && !element.video) {
        const needed = element.table ? tableRowHeights(element.table, width, fontSize).reduce((sum, value) => sum + value, 0)
          : estimateTextHeight(element.text, width, fontSize, element.kind === 'heading')
        if (needed > height) report('text_overflow', `Element "${id}" estimated text height (${Math.round(needed)}px) exceeds height (${height}px).`, id)
      }
      if (element.image && !element.image.alt.trim()) report('missing_alt_text', `Picture "${element.image.src.slice(0, 80)}" has no alternative text.`, id)
      if (element.kind === 'body') {
        const bullets = element.text.split('\n').filter(line => /^\s*(?:•|[-+*]|\d+[.)])\s+\S/.test(line)).length
        if (bullets > 7) report('dense_bullets', `Element "${id}" contains ${bullets} bullet lines (limit 7).`, id)
      }
      for (const other of slide.elements.slice(index + 1)) {
        const overlapX = Math.min(x + width, other.x + other.width) - Math.max(x, other.x)
        const overlapY = Math.min(y + height, other.y + other.height) - Math.max(y, other.y)
        if (overlapX > 1 && overlapY > 1) report('element_overlap', `Elements "${id}" and "${other.id}" overlap by ${Math.round(overlapX)}x${Math.round(overlapY)}px.`, other.id)
      }
    })
  }
  return { ok: findings.length === 0, findings }
}
