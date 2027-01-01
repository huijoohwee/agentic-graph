import { escapeEntities } from '../markdown/inlineRuns.js'
import { embedPictures as embed } from '../office/embedPictures.js'
import { openPresentation, type PresentationFile } from './pptxFile.js'
import { readPresentation } from './pptxRead.js'
import type { SlideAssets } from './slideAssets.js'
import type { SlideParagraph, SlideRun } from './slideBlocks.js'
import { slideChartFence } from './slideChart.js'
import type { SlideElementSpec, SlideSpec } from './slideDeck.js'
import type { SlideStepEffect } from './slideSettings.js'

export type PresentationMarkdown = {
  markdown: string
  title: string
  slideCount: number
  commentCount: number
  /** Picture and video bytes by the address the Markdown uses. */
  assets: SlideAssets
  /** What Markdown cannot hold, in plain words. The PowerPoint file still has it. */
  dropped: string[]
}
export type PresentationToMarkdownOptions = {
  /** Folder that picture and video addresses start with. */
  assetFolder?: string
  /** Put pictures of up to this many bytes in total at the end of the Markdown, so it needs no other file. */
  embedPictures?: number
}

const escapeWords = (text: string): string => escapeEntities(text).replace(/\\/g, '\\\\').replace(/([*`[\]<>|])/g, '\\$1').replace(/(^|[^\w])_|_(?=[^\w]|$)/g, match => match.replace('_', '\\_')).replace(/\{\{/g, '{\\{')
const wrap = (text: string, mark: string, close = mark): string => { const [, lead = '', body = '', tail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? []; return body ? `${lead}${mark}${body}${close}${tail}` : text }
const inlineMarkdown = (runs: readonly SlideRun[]): string => runs.map(run => {
  if (run.code) return wrap(run.text.replace(/`/g, "'"), '`')
  let text = escapeWords(run.text)
  if (run.script) text = wrap(text, run.script === 'sub' ? '<sub>' : '<sup>', run.script === 'sub' ? '</sub>' : '</sup>')
  if (run.strike) text = wrap(text, '~~')
  if (run.bold && run.italic) text = wrap(text, '***')
  else if (run.bold) text = wrap(text, '**')
  else if (run.italic) text = wrap(text, '*')
  return run.href ? `[${text.trim()}](${run.href.replace(/[()\s]/g, encodeURIComponent)})` : text
}).join('').replace(/(\*\*\*|\*\*|~~)\1/g, '')
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
/** A line that would start a list, heading, quote or break keeps its first character as plain text. */
const plainStart = (text: string): string => text.replace(/^(#{1,6}\s|[-+]\s|>|=+\s*$|---|::)/, '\\$1').replace(/^(\d{1,9})([.)]\s)/, '$1\\$2')

type Block = { text: string; step: number; effect?: SlideStepEffect; list: boolean }
const paragraphBlocks = (paragraphs: readonly SlideParagraph[]): Block[] => paragraphs.map(paragraph => {
  const lines = inlineMarkdown(paragraph.runs).split('\n').map(line => line.trim()).filter(Boolean), list = paragraph.marker !== ''
  const marker = paragraph.marker === 'number' ? `${paragraph.ordinal ?? 1}. ` : list ? '- ' : ''
  return { text: list ? `${'  '.repeat(paragraph.level)}${marker}${lines.join(' ')}` : lines.map(plainStart).join('  \n'), step: paragraph.step, list, ...(paragraph.effect ? { effect: paragraph.effect } : {}) }
}).filter(block => block.text.trim())

/** Keep list items together, part paragraphs with a blank line, and wrap what a click reveals. */
const joinBlocks = (blocks: readonly Block[]): string => {
  const out: string[] = []
  blocks.forEach((block, at) => {
    const previous = blocks[at - 1], effect = block.effect ? ` effect="${block.effect}"` : ''
    const separator = at === 0 ? '' : block.list && previous!.list && (!block.step || !/\n/.test(block.text)) ? '\n' : '\n\n'
    const item = /^(\s*(?:-|\d+\.) )([\s\S]*)$/.exec(block.text)
    out.push(separator + (!block.step ? block.text
      : item && block.list ? `${item[1]}<v-click at="${block.step}"${effect}>${item[2]}</v-click>`
        : /\n/.test(block.text) ? `<v-click at="${block.step}"${effect}>\n\n${block.text}\n\n</v-click>` : `<v-click at="${block.step}"${effect}>${block.text}</v-click>`))
  })
  return out.join('')
}

const tableMarkdown = (element: SlideElementSpec): string => {
  const table = element.table!, rows = table.runs ?? [table.columns, ...table.rows].map(row => row.map((text): SlideRun[] => [{ text }]))
  const cells = rows.map(row => `| ${row.map(cell => oneLine(inlineMarkdown(cell)) || ' ').join(' | ')} |`)
  return [cells[0]!, `| ${table.alignments.map(align => align === 'right' ? '---:' : align === 'center' ? ':---:' : '---').join(' | ')} |`, ...cells.slice(1)].join('\n')
}
const attributeText = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

const elementBlocks = (element: SlideElementSpec, address: (source: string) => string): Block[] => {
  const step = element.step ?? 0, block = (text: string): Block[] => [{ text, step, list: false, ...(element.effect ? { effect: element.effect } : {}) }]
  if (element.table) return block(tableMarkdown(element))
  if (element.chart) return block(slideChartFence(element.chart))
  if (element.image) return block(`![${oneLine(element.image.alt).replace(/[[\]]/g, '')}](${address(element.image.src)})`)
  if (element.video) {
    const { src, poster, title, autoplay, loop, muted } = element.video
    return block(`<video src="${address(src)}"${poster ? ` poster="${address(poster)}"` : ''} title="${attributeText(title)}"${autoplay ? ' autoplay' : ''}${loop ? ' loop' : ''}${muted ? ' muted' : ''}></video>`)
  }
  if (element.kind === 'metric') { const [label = '', ...value] = element.text.split('\n'); return [{ text: `- **${escapeWords(oneLine(label))}**: ${escapeWords(oneLine(value.join(' ')))}`, step, list: true }] }
  if (element.kind === 'note') return block(`> ${oneLine(inlineMarkdown(element.paragraphs?.flatMap(paragraph => [...paragraph.runs, { text: ' ' }]) ?? []))}`)
  return paragraphBlocks(element.paragraphs ?? [])
}

const inReadingOrder = (elements: readonly SlideElementSpec[]): SlideElementSpec[] => {
  // Rows: elements whose tops are close read left to right.
  const sorted = [...elements].sort((a, b) => a.y - b.y || a.x - b.x), rows: SlideElementSpec[][] = []
  for (const element of sorted) {
    const row = rows[rows.length - 1]
    if (row && element.y - row[0]!.y < Math.min(24, row[0]!.height / 2)) row.push(element)
    else rows.push([element])
  }
  return rows.flatMap(row => row.sort((a, b) => a.x - b.x))
}
/** Two halves side by side: the slide's layout says so, or they share most of their height. Three or more columns read in order instead. */
const splitColumns = (elements: readonly SlideElementSpec[], stageWidth: number, stated: boolean): [SlideElementSpec[], SlideElementSpec[]] | null => {
  const middle = stageWidth / 2, slack = stageWidth * 0.04
  const left = elements.filter(element => element.x + element.width <= middle + slack), right = elements.filter(element => element.x >= middle - slack)
  if (left.length === 0 || right.length === 0 || left.length + right.length !== elements.length || left.some(element => right.includes(element))) return null
  const reach = (side: SlideElementSpec[]): [number, number] => [Math.min(...side.map(element => element.y)), Math.max(...side.map(element => element.y + element.height))]
  const [a, b] = [reach(left), reach(right)], shared = Math.min(a[1], b[1]) - Math.max(a[0], b[0])
  const columns = (side: SlideElementSpec[]): boolean => side.every((one, at) => side.slice(at + 1).every(two => Math.min(one.x + one.width, two.x + two.width) - Math.max(one.x, two.x) > 0))
  return (stated || shared > Math.min(a[1] - a[0], b[1] - b[0]) / 2) && columns(left) && columns(right) ? [inReadingOrder(left), inReadingOrder(right)] : null
}

const slideMarkdown = (slide: SlideSpec, stageWidth: number, address: (source: string) => string): { settings: string[]; body: string } => {
  const { settings } = slide, heading = slide.elements.find(element => element.kind === 'heading'), notes = slide.elements.filter(element => element.kind === 'note'), metrics = slide.elements.filter(element => element.kind === 'metric')
  const rest = slide.elements.filter(element => element !== heading && !notes.includes(element) && !metrics.includes(element)), cover = slide.layout === 'title' && rest.every(element => element.kind === 'body' || element.kind === 'shape')
  const columns = cover ? null : splitColumns(rest, stageWidth, slide.layout === 'two-column'), blocks = (elements: readonly SlideElementSpec[]): string => joinBlocks(elements.flatMap(element => elementBlocks(element, address)))
  const title = [oneLine(heading?.text ?? ''), ...(slide.comments ?? []).map(comment => `\`@comment:${comment.id}\``)].filter(Boolean)
  const parts = [
    title.length > 0 ? `${heading ? '# ' : ''}${heading ? escapeWords(title[0]!) : ''}${(slide.comments ?? []).map(comment => `${heading ? ' ' : ''}\`@comment:${comment.id}\``).join('')}` : '',
    blocks(metrics), ...(columns ? [blocks(columns[0]), '::right::', blocks(columns[1])] : [blocks(inReadingOrder(rest))]), blocks(notes),
    slide.speakerNotes ? `<!-- notes: ${slide.speakerNotes.replace(/--+>?/g, '—').trim()} -->` : '',
  ]
  const layout = cover ? 'cover' : slide.layout === 'section' && rest.every(element => element.kind === 'body') ? 'center' : columns ? 'two-cols' : ''
  const background = settings?.background ?? ''
  return {
    settings: [layout && `layout: ${layout}`, settings?.transition && settings.transition !== 'none' && `transition: ${settings.transition}`, settings?.advance && `advance: ${settings.advance}`, settings?.hidden && 'hidden: true',
      background && `background: '${/^(?:#|linear-gradient)/.test(background) ? background : address(background)}'`].filter((line): line is string => Boolean(line)),
    body: parts.filter(part => part.trim()).join('\n\n'),
  }
}

const yamlText = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const commentField = (value: string): string => oneLine(value).replace(/\|/g, '/').replace(/--+>?/g, '—')

/** Read a PowerPoint file as slide Markdown that opens, presents and exports like any other deck. */
export const readPresentationAsMarkdown = (source: Uint8Array | PresentationFile, { assetFolder = 'media', embedPictures = 0 }: PresentationToMarkdownOptions = {}): PresentationMarkdown => {
  const read = readPresentation(source instanceof Uint8Array ? openPresentation(source) : source), { deck } = read
  const used = new Map<string, string>(), assets: SlideAssets = {}, dropped = [...read.dropped]
  const address = (name: string): string => {
    const known = used.get(name)
    if (known) return known
    const file = name.split('/').pop()!.replace(/[^\w.-]/g, '-'), path = assetFolder ? `${assetFolder.replace(/\/$/, '')}/${file}` : file
    assets[path] = read.assets[name]!
    used.set(name, path)
    return path
  }
  const title = oneLine(read.title || deck.slides[0]?.title || 'Presentation'), pages = deck.slides.map(slide => slideMarkdown(slide, deck.stageWidth, address))
  const cropped = deck.slides.flatMap(slide => slide.elements).filter(element => element.image?.crop).length
  if (cropped > 0) dropped.push(`${cropped} picture ${cropped === 1 ? 'crop' : 'crops'}`)
  const comments = deck.slides.flatMap(slide => slide.comments ?? [])
  const appendix = comments.length > 0 ? `\n\n<!-- appendix -->\n${comments.map(comment => `<!-- comment | id: ${comment.id} | author: ${commentField(comment.author || 'Reviewer')}${comment.date ? ` | date: ${comment.date}` : ''}${comment.resolved ? ' | resolved: true' : ''} | text: ${commentField(comment.text)} -->`).join('\n')}\n<!-- /appendix -->` : ''
  const words = pages.map(page => `${page.settings.length > 0 ? `---\n${page.settings.join('\n')}\n---\n\n` : '---\n\n'}${page.body}`)
  const result: PresentationMarkdown = { markdown: `---\ntitle: ${yamlText(title)}\n---\n\n${words.join('\n\n')}${appendix}\n`, title, slideCount: deck.slides.length, commentCount: comments.length, assets, dropped }
  return embedPictures ? embed(result, embedPictures) : result
}
