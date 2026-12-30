import { looksLikeYaml } from 'grph-shared/markdown/markdownLines'
import { findColumnBreak, splitSlideSource } from 'grph-shared/presentation/slideSource'
import { parseMarkdownFrontmatter, splitMarkdownLines, type MarkdownFrontmatter } from '@/lib/markdown'
import { lexMarkdownContent } from './markdownPreviewLex'
import type { TokenWithLines } from './markdownPreviewLex'

export type Slide = {
  index: number
  startLine: number
  endLine: number
  meta: MarkdownFrontmatter
  /** Visible Markdown. Settings and notes are blank lines here, so line N is source line startLine + N. */
  text: string
  notes: string | null
  /** Highest click step on the slide. */
  clickSteps: number
  /** Link and footnote definitions this slide refers to, wherever the document keeps them. */
  definitions: string
}

/** Split a document with the grammar that PDF, PowerPoint and Google export also use. */
export const splitSlides = (
  markdownText: string,
  opts?: { headMeta?: MarkdownFrontmatter; headStartIndex?: number; headingSlides?: boolean },
): { headMeta: MarkdownFrontmatter; slides: Slide[] } => {
  const lines = splitMarkdownLines(markdownText || '')
  const head = opts?.headMeta != null && typeof opts.headStartIndex === 'number'
    ? { meta: opts.headMeta, startIndex: opts.headStartIndex }
    : parseMarkdownFrontmatter(lines)
  // A leading `---` above a heading or prose is a slide break; the general reader would swallow that slide.
  const hasHead = head.startIndex > 0 && looksLikeYaml(lines.slice(1, head.startIndex - 1))
  const deck = splitSlideSource(markdownText || '', {
    bodyStart: hasHead ? head.startIndex : 0,
    ...(opts?.headingSlides === undefined ? {} : { headingSlides: opts.headingSlides }),
  })
  const references = Object.entries(deck.definitions)
  const deckLayout = String((hasHead ? head.meta : {} as MarkdownFrontmatter).layout || '').trim().toLowerCase()
  /** A column break implies two columns, and a deck-level cover styles the first slide only, as in the exported file. */
  const resolveLayout = (meta: MarkdownFrontmatter, text: string, index: number): MarkdownFrontmatter => {
    if (meta.layout) return meta
    if (findColumnBreak(splitMarkdownLines(text)) >= 0) return { ...meta, layout: 'two-cols' }
    return index > 0 && (deckLayout === 'cover' || deckLayout === 'intro') ? { ...meta, layout: 'default' } : meta
  }
  const slides = deck.slides.map((slide): Slide => ({
    index: slide.index,
    startLine: slide.startLine,
    endLine: slide.endLine,
    meta: resolveLayout(slide.settings ? parseMarkdownFrontmatter(['---', ...slide.settings.split('\n'), '---']).meta : {}, slide.text, slide.index),
    text: slide.text,
    notes: slide.notes || null,
    clickSteps: slide.clickSteps,
    definitions: references.filter(([id]) => slide.text.includes(`[${id}]`)).map(([id, value]) => `[${id}]: ${value}`).join('\n'),
  }))
  return { headMeta: hasHead ? head.meta : {}, slides }
}

const slideTokenCache = new WeakMap<Slide, TokenWithLines[]>()
const lexSlideText = (slide: Slide, text: string, firstLine: number): TokenWithLines[] =>
  lexMarkdownContent(slide.definitions ? `${text}\n\n${slide.definitions}` : text, Math.max(0, firstLine - 1)).tokens as TokenWithLines[]

/** Tokens for one slide, with source line numbers. Settings, notes and neighbouring slides cannot leak in. */
export const getSlideTokens = (slide: Slide): TokenWithLines[] => {
  const cached = slideTokenCache.get(slide)
  if (cached) return cached
  const tokens = slide.text.trim() ? lexSlideText(slide, slide.text, slide.startLine) : []
  slideTokenCache.set(slide, tokens)
  return tokens
}

/** Split a two-column slide at its first `::right::` line outside code. */
export const getSlideColumnTokens = (slide: Slide): { left: TokenWithLines[]; right: TokenWithLines[] } => {
  const lines = splitMarkdownLines(slide.text)
  const at = findColumnBreak(lines)
  if (at < 0) return { left: getSlideTokens(slide), right: [] }
  return {
    left: lexSlideText(slide, lines.slice(0, at).join('\n'), slide.startLine),
    right: lexSlideText(slide, lines.slice(at + 1).join('\n'), slide.startLine + at + 1),
  }
}
