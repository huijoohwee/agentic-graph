export type InlineRun = { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; script?: 'sub' | 'super'; href?: string }
/** Formatting that only Word documents carry. Slides never set it. */
export type DocumentRun = InlineRun & {
  underline?: boolean; highlight?: string; color?: string; size?: number; font?: string
  change?: InlineChange; object?: InlineObject
}
export type InlineChange = { kind: 'insert' | 'delete'; author?: string; date?: string }
/** Something that sits between words: a comment mark, a note, a picture, a field, a bookmark or a break. */
export type InlineObject =
  | { kind: 'comment'; id: string }
  | { kind: 'note'; id: string }
  | { kind: 'picture'; source: string; alt: string; width?: number }
  | { kind: 'field'; code: string }
  | { kind: 'bookmark'; name: string }
  | { kind: 'break'; type: 'page' | 'column' }
type InlineStyle = Omit<DocumentRun, 'text'>
/** Read extra syntax at the start of `rest`. Return how many characters it used, or 0. */
export type InlineExtension = (rest: string, write: { run: (run: DocumentRun) => void; nested: (text: string, style?: InlineStyle) => void }) => number

const sameStyle = (a: DocumentRun, b: DocumentRun): boolean =>
  (['bold', 'italic', 'code', 'strike', 'script', 'href', 'underline', 'highlight', 'color', 'size', 'font', 'change', 'object'] as const).every(key => (a[key] || '') === (b[key] || ''))
const append = (runs: DocumentRun[], next: DocumentRun): void => {
  if (!next.text && !next.object) return
  const last = runs[runs.length - 1]
  if (last && sameStyle(last, next)) last.text += next.text
  else runs.push({ ...next })
}

/** Find inline code: a run of backticks closes at the next run of the same length. Runs in linear time. */
export const findCodeSpans = (text: string): Array<{ start: number; end: number; ticks: number }> => {
  const runs = [...text.matchAll(/`+/g)].map(match => ({ at: match.index, ticks: match[0].length }))
  const later = new Map<number, number[]>()
  runs.forEach((run, index) => later.set(run.ticks, [...(later.get(run.ticks) ?? []), index]))
  const spans: Array<{ start: number; end: number; ticks: number }> = []
  for (let index = 0; index < runs.length; index += 1) {
    const { at, ticks } = runs[index]!, same = later.get(ticks)!
    while (same.length > 0 && same[0]! <= index) same.shift()
    const close = same[0]
    if (close === undefined) continue
    spans.push({ start: at, end: runs[close]!.at + ticks, ticks })
    index = close
  }
  return spans
}

/** Paired markers need a non-word character outside them, so `2*3*4` and `net_new_revenue` stay data. */
const EMPHASIS = /^(\*\*\*|\*\*|__|~~|==|\*|_)(?=\S)([\s\S]*?\S)\1(?![\p{L}\p{N}])/u
const EMPHASIS_STYLE: Record<string, InlineStyle> = {
  '***': { bold: true, italic: true }, '**': { bold: true }, __: { bold: true }, '~~': { strike: true }, '==': {}, '*': { italic: true }, _: { italic: true },
}
const ENTITY = /^&(?:(amp|lt|gt|quot|nbsp)|#(\d{1,7})|#x([\da-f]{1,6}));/i
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' }
/** Characters written as HTML codes, such as `&amp;` and `&#47;`. */
export const decodeEntities = (value: string): string => value.replace(new RegExp(ENTITY.source.slice(1), 'gi'), (_, name?: string, decimal?: string, hex?: string) => {
  const code = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? '', 16)
  return name ? NAMED[name.toLowerCase()]! : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'
})
/** Keep `&amp;` that is text from turning into `&` when Markdown is read again. */
export const escapeEntities = (value: string): string => value.replace(new RegExp(`&(?=${ENTITY.source.slice(2)})`, 'gi'), '&amp;')
/** Words that stay words: nothing in them starts a style, a link, a tag or a code. */
export const escapeMarkdown = (text: string): string => escapeEntities(text).replace(/[\\`*[\]]/g, '\\$&').replace(/(^|[^\p{L}\p{N}])_|_(?=$|[^\p{L}\p{N}])/gu, match => match.replace('_', '\\_'))
  .replace(/~~/g, '\\~\\~').replace(/&(?=#?\w+;)/g, '&amp;').replace(/==/g, '=&#61;').replace(/</g, '&lt;')
const SAFE_HREF = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i
const COLOUR_CODE = /^(?:(?:bg)?#[0-9a-f]{6}(?:\|(?:bg)?#[0-9a-f]{6})?):(?=\S)/i

/**
 * Split one line of Markdown into styled runs. Only http, https and mailto addresses become links.
 * `html: 'strip'` removes tags the way the slide viewer does; `'keep'` leaves them as text.
 */
export const parseInlineRuns = (text: string, options: { html?: 'strip' | 'keep'; extension?: InlineExtension } = {}, style: InlineStyle = {}, depth = 0): DocumentRun[] => {
  if (depth > 8) return text ? [{ text, ...style }] : []
  const runs: DocumentRun[] = []
  const codeSpans = new Map(findCodeSpans(text).map(span => [span.start, span])), lastLink = text.lastIndexOf('](')
  const nested = (value: string, extra: InlineStyle = {}): void => {
    for (const run of parseInlineRuns(value, options, { ...style, ...extra }, depth + 1)) append(runs, run)
  }
  let index = 0
  while (index < text.length) {
    const rest = text.slice(index)
    const take = (length: number): void => { index += length }
    if (/^\\[\\`*_~[\]{}()#+\-.!|>$]/.test(rest)) {
      append(runs, { text: rest[1]!, ...style })
      take(2)
      continue
    }
    const used = options.extension?.(rest, { run: run => append(runs, { ...style, ...run }), nested }) ?? 0
    if (used > 0) {
      take(used)
      continue
    }
    const ticks = /^`+/.exec(rest)?.[0].length ?? 0
    const code = codeSpans.get(index)
    if (ticks > 0 && !code) {
      append(runs, { text: rest.slice(0, ticks), ...style })
      take(ticks)
      continue
    }
    if (code) {
      const value = text.slice(code.start + code.ticks, code.end - code.ticks)
      if (!/^@comment:[\w.-]+$/.test(value)) append(runs, COLOUR_CODE.test(value) ? { text: value.replace(COLOUR_CODE, ''), ...style } : { text: value, ...style, code: true })
      take(code.end - code.start)
      continue
    }
    const link = index > lastLink || !/^!?\[/.test(rest) ? null : /^(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec(rest)
    if (link) {
      nested(link[2]!, !link[1] && SAFE_HREF.test(link[3]!) ? { href: link[3]! } : {})
      take(link[0].length)
      continue
    }
    const address = !style.href && /^<?(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])>?/i.exec(rest)
    if (address && !/[\p{L}\p{N}]$/u.test(text.slice(0, index))) {
      append(runs, { text: address[1]!, ...style, href: address[1]! })
      take(address[0].length)
      continue
    }
    const emphasis = /[\p{L}\p{N}]$/u.test(text.slice(0, index)) ? null : EMPHASIS.exec(rest)
    if (emphasis) {
      nested(emphasis[2]!, EMPHASIS_STYLE[emphasis[1]!])
      take(emphasis[0].length)
      continue
    }
    const script = /^([~^])([^\s~^]+)\1/.exec(rest)
    if (script) {
      nested(script[2]!, { script: script[1] === '~' ? 'sub' : 'super' })
      take(script[0].length)
      continue
    }
    const entity = rest[0] === '&' ? ENTITY.exec(rest) : null
    if (entity) {
      append(runs, { text: decodeEntities(entity[0]), ...style })
      take(entity[0].length)
      continue
    }
    const raised = options.html === 'strip' ? /^<(sub|sup)>([^<>]*)<\/\1>/i.exec(rest) : null
    if (raised) {
      nested(raised[2]!, { script: raised[1]!.toLowerCase() === 'sub' ? 'sub' : 'super' })
      take(raised[0].length)
      continue
    }
    const tag = options.html === 'strip' ? /^<\/?([a-z][\w-]*)(?:\s[^<>]*)?\/?>/i.exec(rest) : null
    if (tag) {
      if (tag[1]!.toLowerCase() === 'br') append(runs, { text: '\n', ...style })
      take(tag[0].length)
      continue
    }
    append(runs, { text: String.fromCodePoint(rest.codePointAt(0)!), ...style })
    take(String.fromCodePoint(rest.codePointAt(0)!).length)
  }
  return runs
}

export const inlineText = (runs: readonly InlineRun[]): string => runs.map(run => run.text).join('')
