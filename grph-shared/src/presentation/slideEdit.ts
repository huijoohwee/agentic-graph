import { createFenceTracker, splitFrontmatter, splitLines } from '../markdown/markdownLines.js'
import { SLIDE_LAYOUT_NAMES, SLIDE_TRANSITIONS } from './slideSettings.js'
import { findSlideHeading, findSlideRanges, isSettingsBlock, withoutNotes } from './slideSource.js'

/** Settings an editor can change on one slide. An empty value takes the setting out again. */
export type SlideSettingValues = Partial<Record<'layout' | 'transition' | 'advance' | 'hidden' | 'background', string>>
/** One change to a deck. Slides count from 0, in source order. */
export type SlideEdit =
  | { type: 'move'; index: number; to: number }
  /** Every slide once, by its current place. `index` is not used. */
  | { type: 'order'; index?: number; order: readonly number[] }
  | { type: 'duplicate' | 'remove'; index: number }
  | { type: 'insert'; index: number; markdown?: string }
  | { type: 'settings'; index: number; values: SlideSettingValues }
  | { type: 'notes'; index: number; notes: string }
  | { type: 'body'; index: number; markdown: string }

type Page = { settings: string[]; body: string[] }
const isBlank = (line: string): boolean => !line.trim()
const trimEdges = (lines: readonly string[]): string[] => {
  let start = 0, end = lines.length
  while (start < end && isBlank(lines[start]!)) start += 1
  while (end > start && isBlank(lines[end - 1]!)) end -= 1
  return lines.slice(start, end)
}
/** Picture data, link addresses and the comment list at the end of a document belong to all slides, so they never move with the last one. */
const splitAppendix = (lines: readonly string[]): [body: string[], appendix: string[]] => {
  const inFence = createFenceTracker(), marked = lines.findIndex(line => !inFence(line) && /^\s*<!--\s*appendix\s*-->\s*$/.test(line))
  let at = marked < 0 ? lines.length : marked
  while (at > 0 && (isBlank(lines[at - 1]!) || /^ {0,3}\[[^\]]+\]:\s+\S/.test(lines[at - 1]!))) at -= 1
  return [lines.slice(0, at), trimEdges(lines.slice(at))]
}
const anchorsIn = (lines: readonly string[]): string[] => [...lines.join('\n').matchAll(/`@comment:([\w.-]+)`/g)].map(match => match[1]!)
const withoutAnchors = (lines: readonly string[]): string[] => lines.map(line => line.replace(/ ?`@comment:[\w.-]+`/g, ''))

const checkValues = (values: SlideSettingValues): void => {
  const allowed: Record<string, readonly string[]> = { layout: SLIDE_LAYOUT_NAMES, transition: SLIDE_TRANSITIONS, hidden: ['true', 'false'] }
  for (const [key, value] of Object.entries(values)) {
    if (!['layout', 'transition', 'advance', 'hidden', 'background'].includes(key)) throw new Error(`Slides have no setting "${key}".`)
    if (value && allowed[key] && !allowed[key].includes(value)) throw new Error(`"${value}" is not a slide ${key}.`)
    if (value && key === 'advance' && !(Number(value) > 0)) throw new Error('Slides move on after a number of seconds above 0.')
    if (value && /[\r\n]/.test(value)) throw new Error('A slide setting must fit on one line.')
  }
}
const applySettings = (settings: readonly string[], values: SlideSettingValues): string[] => {
  let next = [...settings]
  for (const [key, value] of Object.entries(values)) {
    const at = next.findIndex(line => new RegExp(`^${key}[ \\t]*:`).test(line)), line = `${key}: ${key === 'background' && value ? `'${value.replace(/'/g, '')}'` : value}`
    if (value) { if (at >= 0) next[at] = line; else next.push(line) }
    else if (at >= 0) next = next.filter((_, index) => index !== at)
  }
  return next.filter(line => !isBlank(line))
}

const readPages = (markdown: string) => {
  const source = String(markdown ?? '').replace(/\r\n?/g, '\n'), lines = splitLines(source), { bodyStart } = splitFrontmatter(lines)
  const [content, appendix] = splitAppendix(lines), ranges = findSlideRanges(content, bodyStart)
  const pages = ranges.map((range): Page => ({ settings: range.settings ? content.slice(...range.settings).filter(line => !isBlank(line)) : [], body: trimEdges(content.slice(range.settings ? range.settings[1] + 1 : range.start, range.end)) }))
  return { source, lines, bodyStart, content, appendix, ranges, pages }
}
/** Each slide's own text, as the `body` edit replaces it: without settings and notes. */
export const readSlideBodies = (markdown: string): string[] => readPages(markdown).pages.map(page => trimEdges(withoutNotes(page.body)).join('\n'))

/** Change one slide of a Markdown deck and leave the rest of the source as it is written. */
export const editSlides = (markdown: string, edit: SlideEdit): string => {
  const { source, lines, bodyStart, content, appendix, ranges, pages } = readPages(markdown)
  const last = pages.length - (edit.type === 'insert' ? 0 : 1), index = edit.type === 'order' ? 0 : edit.index
  if (!Number.isInteger(index) || index < 0 || index > last) throw new Error(`Slide ${index + 1} does not exist; the deck has ${pages.length}.`)
  const page = pages[index]!
  let comments = appendix
  switch (edit.type) {
    case 'move':
      if (!Number.isInteger(edit.to) || edit.to < 0 || edit.to >= pages.length) throw new Error(`Slide ${edit.index + 1} cannot move to place ${edit.to + 1}.`)
      pages.splice(edit.to, 0, ...pages.splice(edit.index, 1))
      break
    case 'order':
      if (edit.order.length !== pages.length || new Set(edit.order).size !== pages.length || edit.order.some(at => !pages[at])) throw new Error(`The new order must name each of the ${pages.length} slides once.`)
      pages.splice(0, pages.length, ...edit.order.map(at => pages[at]!))
      break
    case 'duplicate': pages.splice(edit.index + 1, 0, { settings: [...page.settings], body: withoutAnchors(page.body) }); break
    case 'remove': {
      if (pages.length === 1) throw new Error('A deck needs at least one slide.')
      pages.splice(edit.index, 1)
      const kept = new Set(pages.flatMap(other => anchorsIn(other.body))), gone = anchorsIn(page.body).filter(id => !kept.has(id))
      comments = appendix.filter(line => !gone.some(id => new RegExp(`^\\s*<!--\\s*comment\\s*\\|[^]*\\bid\\s*:\\s*${id.replace(/[.-]/g, '\\$&')}\\s*(?:\\||-->)`).test(line)))
      if (!comments.some(line => /^\s*<!--(?!\s*\/?appendix\s*-->)/.test(line))) comments = trimEdges(comments.filter(line => !/^\s*<!--\s*\/?appendix\s*-->\s*$/.test(line)))
      break
    }
    case 'insert': pages.splice(edit.index, 0, { settings: [], body: trimEdges(splitLines((edit.markdown ?? '# New slide').replace(/\r\n?/g, '\n'))) }); break
    case 'settings': checkValues(edit.values); page.settings = applySettings(page.settings, edit.values); break
    case 'body': {
      const next = trimEdges(splitLines(edit.markdown.replace(/\r\n?/g, '\n')))
      if (next.join('\n') === trimEdges(withoutNotes(page.body)).join('\n')) break
      // Notes are edited on their own, so new words for the slide keep them.
      const spoken = page.body.filter(line => !withoutNotes(page.body).includes(line) && !isBlank(line))
      page.body = [...next, ...(spoken.length > 0 ? ['', ...spoken] : [])]
      break
    }
    case 'notes': {
      const text = edit.notes.replace(/\r\n?/g, '\n').replace(/--+>/g, '—').trim(), body = trimEdges(withoutNotes(page.body))
      page.body = text ? [...body, ...(body.length > 0 ? [''] : []), ...`<!-- notes: ${text} -->`.split('\n')] : body
    }
  }
  const head = trimEdges(lines.slice(0, bodyStart)), titled = (body: readonly string[]): boolean => /^ {0,3}#{1,2}\s+\S/.test(body[0] ?? '')
  // A document without breaks starts a slide at each `#` or `##`. Keep that form while it still says the same.
  const broken = ranges.some(range => range.start > 0 && content[range.start - 1]?.trim() === '---' && range.start > bodyStart) || pages.some(item => item.settings.length > 0)
  const headings = (body: readonly string[]): number => { const inFence = createFenceTracker(); return body.filter(line => !inFence(line) && /^ {0,3}#{1,2}\s+\S/.test(line)).length }
  const plain = !broken && pages.every(item => titled(item.body) && headings(item.body) === 1)
  if (head.length === 0 && pages[0]!.settings.length > 0) head.push('---', `title: "${(findSlideHeading(pages[0]!.body.join('\n')) || 'Presentation').replace(/["\\]/g, '')}"`, '---')
  const out = [...head]
  pages.forEach((item, at) => {
    if (out.length > 0) out.push('')
    if (!plain && (at > 0 || item.settings.length > 0)) out.push('---')
    if (item.settings.length > 0) out.push(...(isSettingsBlock(item.settings) ? [] : ['---']), ...item.settings, '---')
    if (out.length > 0 && !isBlank(out[out.length - 1]!)) out.push('')
    out.push(...item.body)
  })
  if (comments.length > 0) out.push('', ...comments)
  return `${trimEdges(out).join('\n')}${/\n$/.test(source) ? '\n' : ''}`
}
