import { inlineText, parseInlineRuns, type DocumentRun, type InlineExtension } from '../markdown/inlineRuns.js'
import { parseMarkdownCommentMarker } from '../markdown/markdownCommentMarker.js'
import { createFenceTracker, readFencedBlock, readFlatYaml, splitFrontmatter, splitLines } from '../markdown/markdownLines.js'
import { extractHtmlAttr } from '../markdown/mediaHtml.js'
import { parseBoundedMarkdownPipeTable, type MarkdownPipeTableAlignment } from '../office/markdownOfficeModel.js'
import { attribute, descendants, elements, parseFragment, serializeNode, type XmlElement } from './xmlTree.js'

export type MarkdownCell = { runs: DocumentRun[]; columns?: number; rows?: number; align?: 'left' | 'center' | 'right'; shading?: string }
export type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; runs: DocumentRun[] }
  | { kind: 'paragraph'; runs: DocumentRun[]; align?: 'left' | 'center' | 'right' | 'justify' }
  | { kind: 'quote'; runs: DocumentRun[] }
  | { kind: 'item'; ordered: boolean; level: number; start: number; /** Items of one list share a number. */ list: number; task: boolean | null; runs: DocumentRun[] }
  | { kind: 'code'; text: string; language: string }
  | { kind: 'table'; header: number; align: MarkdownPipeTableAlignment[]; rows: MarkdownCell[][] }
  | { kind: 'rule' | 'pageBreak' | 'contents' }
export type MarkdownComment = { id: string; author: string; text: string; resolved: boolean }
export type DocumentSettings = { header?: string; footer?: string; firstHeader?: string; firstFooter?: string; size?: string; orientation?: string; margins?: string; columns?: string }
export type ParsedMarkdownDocument = { title: string; settings: DocumentSettings; blocks: MarkdownBlock[]; notes: Map<string, DocumentRun[]>; comments: MarkdownComment[] }

const MAX_CHARACTERS = 512_000, MAX_SOURCE = 8_000_000
const STYLED_TAGS: Record<string, Partial<DocumentRun>> = {
  b: { bold: true }, strong: { bold: true }, i: { italic: true }, em: { italic: true }, s: { strike: true }, strike: { strike: true }, u: { underline: true },
  mark: { highlight: '#FFF59D' }, sub: { script: 'sub' }, sup: { script: 'super' }, code: { code: true }, kbd: { code: true }, span: {}, a: {}, ins: {}, del: {},
}
const ENTITY = /^&(?:(amp|lt|gt|quot|nbsp)|#(\d{1,7})|#x([\da-f]{1,6}));/i
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' }
export const decodeEntities = (value: string): string => value.replace(new RegExp(ENTITY.source.slice(1), 'gi'), (_, name?: string, decimal?: string, hex?: string) => {
  const code = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? '', 16)
  return name ? NAMED[name.toLowerCase()]! : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'
})
const tagAttribute = (tag: string, name: string): string => decodeEntities(extractHtmlAttr(tag, `(?:^|\\s)${name}`))

/** Find where an HTML element that opens at the start of `text` ends. */
const closeOf = (text: string, name: string): { inner: string; length: number } | null => {
  let depth = 0
  for (const match of text.matchAll(new RegExp(`<(/?)${name}\\b[^<>]*>`, 'gi'))) {
    depth += match[1] ? -1 : 1
    if (depth === 0) { const open = text.indexOf('>') + 1; return { inner: text.slice(open, match.index), length: match.index + match[0].length } }
  }
  return null
}
const pixels = (value: string): number | undefined => /^\d+(?:\.\d+)?(?:px)?$/.test(value) ? Number.parseFloat(value) * 0.75 : undefined

/** Syntax that matters in a document and that slides leave out: notes, comments, pictures, colors, tracked changes. */
export const documentInline: InlineExtension = (rest, { run, nested }) => {
  const at = rest[0]
  if (at === '`') {
    const comment = /^`@comment:([\w.-]+)`/.exec(rest)
    if (comment) { run({ text: '', object: { kind: 'comment', id: comment[1]! } }); return comment[0].length }
    const color = /^`((?:bg)?#[\da-f]{6})(?:\|((?:bg)?#[\da-f]{6}))?:([^`\n]+)`/i.exec(rest)
    if (!color) return 0
    const style: Partial<DocumentRun> = {}
    for (const value of [color[1], color[2]]) if (value) style[/^bg/i.test(value) ? 'highlight' : 'color'] = value.replace(/^bg/i, '').toUpperCase()
    run({ text: color[3]!, ...style })
    return color[0].length
  }
  if (at === '[') {
    const note = /^\[\^([^\]\s]+)\](?!:)/.exec(rest)
    if (note) { run({ text: '', object: { kind: 'note', id: note[1]! } }); return note[0].length }
    const jump = /^\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*(#[^)\s]+)\s*\)/.exec(rest)
    if (jump) nested(jump[1]!, { href: jump[2]! })
    return jump?.[0].length ?? 0
  }
  if (at === '!') {
    const picture = /^!\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec(rest)
    if (picture) run({ text: '', object: { kind: 'picture', alt: picture[1]!, source: picture[2]! } })
    return picture?.[0].length ?? 0
  }
  if (at === '=') {
    const marked = /^==(?=\S)([\s\S]*?\S)==(?![\p{L}\p{N}])/u.exec(rest)
    if (marked) nested(marked[1]!, STYLED_TAGS.mark)
    return marked?.[0].length ?? 0
  }
  if (at === '&') {
    const entity = ENTITY.exec(rest)
    if (entity) run({ text: decodeEntities(entity[0]) })
    return entity?.[0].length ?? 0
  }
  if (at !== '<') return 0
  const broken = /^<br\s*\/?>/i.exec(rest)
  if (broken) { run({ text: '\n' }); return broken[0].length }
  const comment = /^<!--[\s\S]*?-->/.exec(rest)
  if (comment) return comment[0].length
  const image = /^<img\b[^<>]*>/i.exec(rest)
  if (image) {
    const width = pixels(tagAttribute(image[0], 'width'))
    run({ text: '', object: { kind: 'picture', source: tagAttribute(image[0], 'src'), alt: tagAttribute(image[0], 'alt'), ...(width ? { width } : {}) } })
    return image[0].length
  }
  const tag = /^<([a-z]+)\b[^<>]*>/i.exec(rest), name = tag?.[1]?.toLowerCase() ?? '', style = Object.hasOwn(STYLED_TAGS, name) ? STYLED_TAGS[name]! : null
  const closed = style && closeOf(rest, name)
  if (!tag || !closed) return 0
  const extra: Partial<DocumentRun> = { ...style }
  if (name === 'ins' || name === 'del') {
    const author = tagAttribute(tag[0], 'data-author'), date = tagAttribute(tag[0], 'datetime')
    extra.change = { kind: name === 'ins' ? 'insert' : 'delete', ...(author ? { author } : {}), ...(date ? { date } : {}) }
  } else if (name === 'a') {
    const href = tagAttribute(tag[0], 'href')
    if (/^(?:https?:\/\/|mailto:|#)[^\s<>"]+$/i.test(href)) extra.href = href
  } else if (name === 'span') {
    const styles = tagAttribute(tag[0], 'style'), color = /(?:^|;)\s*color\s*:\s*(#[\da-f]{6})/i.exec(styles)?.[1], size = /(?:^|;)\s*font-size\s*:\s*([\d.]+)pt/i.exec(styles)?.[1]
    if (color) extra.color = color
    if (size) extra.size = Number.parseFloat(size)
  }
  nested(closed.inner, extra)
  return closed.length
}
export const documentRuns = (text: string): DocumentRun[] => parseInlineRuns(text, { extension: documentInline })
  .map(run => run.href && !/^(?:https?:\/\/|mailto:|#)/i.test(run.href) ? { ...run, href: undefined } : run)

/** Read an HTML table, which Markdown uses when cells span several columns or rows. */
const readHtmlTable = (html: string): Extract<MarkdownBlock, { kind: 'table' }> | null => {
  let table: XmlElement | undefined
  try { table = parseFragment(html.replace(/<(br|img)\b([^<>]*?)\/?>/gi, '<$1$2/>').replace(/&nbsp;/g, '\u00a0'))[0] } catch { return null }
  const rows = descendants(table, 'tr')
  if (table?.name !== 'table' || rows.length === 0) return null
  const header = rows.findIndex(row => elements(row).some(cell => cell.name !== 'th'))
  return { kind: 'table', header: header < 0 ? rows.length : header, align: [], rows: rows.map(row => elements(row).filter(cell => cell.name === 'td' || cell.name === 'th').map(cell => {
    const span = (name: string): number => Math.min(64, Math.max(1, Number(attribute(cell, name)) || 1)), align = attribute(cell, 'align'), shading = attribute(cell, 'bgcolor')
    return { runs: documentRuns(cell.children.map(serializeNode).join('').trim()), columns: span('colspan'), rows: span('rowspan'),
      ...(align === 'left' || align === 'center' || align === 'right' ? { align } : {}), ...(shading && /^#[\da-f]{6}$/i.test(shading) ? { shading } : {}) }
  })) }
}

/** Put link and picture addresses that stand in their own lines back where they are used. */
const inlineDefinitions = (lines: readonly string[]): string[] => {
  const fenced = createFenceTracker(), inside = lines.map(line => fenced(line)), addresses = new Map<string, string>()
  const kept = lines.filter((line, index) => {
    const definition = inside[index] ? null : /^ {0,3}\[([^\]^][^\]]*)\]:\s+<?([^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/.exec(line)
    if (definition) addresses.set(definition[1]!.trim().toLowerCase(), definition[2]!)
    return !definition
  })
  if (addresses.size === 0) return [...lines]
  const again = createFenceTracker()
  return kept.map(line => again(line) ? line : line.replace(/(!?\[((?:[^[\]]|\[[^\]]*\])*)\])\[([^\]]*)\]/g, (full, label: string, text: string, id: string) => {
    const address = addresses.get((id || text).trim().toLowerCase())
    return address ? `${label}(${address})` : full
  }))
}

const isPipeLine = (line: string): boolean => { const text = line.trim(); return text.length > 1 && text.startsWith('|') && text.endsWith('|') }
const SETTING_KEYS = ['header', 'footer', 'firstHeader', 'firstFooter', 'size', 'orientation', 'margins', 'columns'] as const

export const parseMarkdownDocument = (markdown: string): ParsedMarkdownDocument => {
  const tooLong = (): never => { throw new Error('Document Markdown exceeds maximum bounded character limit.') }
  if (markdown.length > MAX_SOURCE) tooLong()
  const source = splitLines(markdown), { yaml, bodyStart } = splitFrontmatter(source), flat = readFlatYaml(yaml), group = flat.document
  // A saved dashboard keeps its data in the header, which the document does not show.
  if (source.slice(bodyStart).reduce((total, line) => total + line.length + 1, 0) > MAX_CHARACTERS + 1) tooLong()
  const settings: DocumentSettings = typeof group === 'object' && !Array.isArray(group) ? Object.fromEntries(SETTING_KEYS.filter(key => group[key]).map(key => [key, group[key]])) : {}
  const lines = inlineDefinitions(source.slice(bodyStart)), blocks: MarkdownBlock[] = [], notes = new Map<string, DocumentRun[]>(), comments: MarkdownComment[] = []
  let prose: string[] = [], quote: string[] = [], item: { block: Extract<MarkdownBlock, { kind: 'item' }>; text: string[] } | null = null, levels: number[] = [], list = 0, appendix = false
  const flushItem = (): void => { if (item) item.block.runs = documentRuns(item.text.join(' ')); item = null }
  const flush = (): void => {
    flushItem()
    if (prose.length > 0) blocks.push({ kind: 'paragraph', runs: documentRuns(prose.join(' ').replace(/ {2,}$/, '')) })
    if (quote.length > 0) blocks.push({ kind: 'quote', runs: documentRuns(quote.join(' ')) })
    prose = []; quote = []
  }
  const endList = (): void => { levels = [] }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!, text = line.trim(), indent = /^\s*/.exec(line)![0].replace(/\t/g, '    ').length
    if (text.startsWith('<!--')) {
      let end = index
      while (end < lines.length && !lines[end]!.includes('-->')) end += 1
      if (end < lines.length && /-->\s*$/.test(lines[end]!)) {
        const marker = parseMarkdownCommentMarker(lines.slice(index, end + 1).join('\n').trim())
        flush()
        if (marker.kind === 'appendix-open' || marker.kind === 'appendix-close') appendix = marker.kind === 'appendix-open'
        else if (marker.kind === 'review-comment') comments.push({ id: marker.id, author: marker.author, text: marker.text, resolved: marker.resolved })
        else if (marker.kind === 'plain-comment' && /^page-?break$/i.test(marker.text)) { blocks.push({ kind: 'pageBreak' }); endList() }
        index = end
        continue
      }
    }
    if (appendix && !/^\[\^/.test(text)) continue
    const fence = readFencedBlock(lines, index)
    if (fence) {
      flush(); endList()
      if (fence.code.length > 0) blocks.push({ kind: 'code', text: fence.code.join('\n'), language: fence.language })
      index = fence.end
      continue
    }
    if (!text) { flush(); continue }
    const note = /^\[\^([^\]\s]+)\]:\s*(.*)$/.exec(text)
    if (note) {
      flush()
      const body = [note[2]!]
      while (/^(?: {2,}|\t)\S/.test(lines[index + 1] ?? '')) body.push(lines[index += 1]!.trim())
      notes.set(note[1]!, documentRuns(body.join(' ')))
      continue
    }
    if (isPipeLine(line) && isPipeLine(lines[index + 1] ?? '')) {
      let end = index + 2
      while (end < lines.length && isPipeLine(lines[end]!)) end += 1
      const table = parseBoundedMarkdownPipeTable(lines.slice(index, end).join('\n'))
      if (table) {
        flush(); endList()
        const header = table.columns.some(Boolean)
        blocks.push({ kind: 'table', header: header ? 1 : 0, align: table.alignments, rows: [...(header ? [table.columns] : []), ...table.rows].map(row => row.map(cell => ({ runs: documentRuns(cell) }))) })
        index = end - 1
        continue
      }
    }
    if (/^<table\b/i.test(text)) {
      let end = index
      while (end < lines.length && !/<\/table>\s*$/i.test(lines[end]!)) end += 1
      const table = end < lines.length ? readHtmlTable(lines.slice(index, end + 1).join('\n').trim()) : null
      if (table) { flush(); endList(); blocks.push(table); index = end; continue }
    }
    const aligned = /^<(p|h[1-6]|div)\b([^<>]*)>([\s\S]*)<\/\1>$/i.exec(text)
    if (aligned) {
      const align = tagAttribute(aligned[2]!, 'align').toLowerCase(), runs = documentRuns(aligned[3]!)
      flush(); endList()
      if (/^h/i.test(aligned[1]!)) blocks.push({ kind: 'heading', level: Number(aligned[1]![1]) as 1, runs })
      else blocks.push({ kind: 'paragraph', runs, ...(align === 'left' || align === 'center' || align === 'right' || align === 'justify' ? { align } : {}) })
      continue
    }
    if (/^(?:-{3,}|\*{3,}|_{3,}|(?:- ){2,}-|(?:\* ){2,}\*)$/.test(text)) { flush(); endList(); blocks.push({ kind: 'rule' }); continue }
    if (/^\[\[?toc\]?\]$/i.test(text)) { flush(); endList(); blocks.push({ kind: 'contents' }); continue }
    const heading = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line)
    if (heading) { flush(); endList(); blocks.push({ kind: 'heading', level: heading[1]!.length as 1, runs: documentRuns(heading[2]!) }); continue }
    const quoted = /^\s*>\s?(.*)$/.exec(line)
    if (quoted) {
      const content = quoted[1]!.replace(/^(?:>\s?)+/, '').trim(), callout = /^\[!(\w+)\]\s*(.*)$/.exec(content)
      if (quote.length === 0) { flush(); endList() }
      if (!content) flush()
      else if (callout) { flush(); quote.push(`**${callout[2] || callout[1]![0]!.toUpperCase() + callout[1]!.slice(1).toLowerCase()}**`); flush() }
      else quote.push(content)
      continue
    }
    const entry = /^(\s*)([-+*]|\d{1,9}[.)])\s+(.+)$/.exec(line)
    if (entry) {
      flush()
      while (levels.length > 1 && indent < levels.at(-1)!) levels.pop()
      if (levels.length === 0) { levels = [indent]; list += 1 } else if (indent >= levels.at(-1)! + 2 && levels.length < 9) levels.push(indent)
      const ordered = /^\d/.test(entry[2]!), task = /^\[([ xX])\]\s+/.exec(entry[3]!), previous = blocks.filter(block => block.kind === 'item' && block.list === list && block.level === levels.length - 1).at(-1)
      if (levels.length === 1 && previous?.kind === 'item' && previous.ordered !== ordered) list += 1
      item = { text: [entry[3]!.slice(task?.[0].length ?? 0)], block: { kind: 'item', ordered, level: levels.length - 1, start: ordered ? Number.parseInt(entry[2]!, 10) : 1, list, task: task ? task[1] !== ' ' : null, runs: [] } }
      blocks.push(item.block)
      continue
    }
    const open = item as { text: string[] } | null
    if (open) { open.text.push(text); continue }
    if (indent < 2) endList()
    if (quote.length > 0) { quote.push(text); continue }
    // Two spaces or a backslash at the end of a line keep the line break.
    prose.push(/(?: {2}|\\)$/.test(line) && lines[index + 1]?.trim() ? `${text.replace(/\\$/, '')}<br>` : text)
  }
  flush()
  const title = typeof flat.title === 'string' ? flat.title : ''
  return { title, settings, blocks: blocks.filter(block => !('runs' in block) || block.runs.length > 0 || block.kind === 'item'), notes, comments }
}
/** The words of a block as they read once changes are accepted. */
export const blockText = (block: MarkdownBlock): string => 'runs' in block ? inlineText(block.runs.filter(run => run.change?.kind !== 'delete')) : ''
