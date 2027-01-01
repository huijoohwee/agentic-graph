import { readFencedBlock, splitLines } from '../markdown/markdownLines.js'
import { extractHtmlAttr, parseHtmlNumberAttr } from '../markdown/mediaHtml.js'
import { isMermaidCodeFenceLang } from '../markdown/mermaidInput.js'
import { inlineText, parseInlineRuns, type DocumentRun, type InlineRun } from '../markdown/inlineRuns.js'
import { parseBoundedMarkdownPipeTable, type ParsedMarkdownPipeTable } from '../office/markdownOfficeModel.js'
import { inferMediaKindFromUrl } from '../rich-media/mediaKind.js'
import { parseSlideChart, type SlideChart } from './slideChart.js'
import { resolveStepEffect, type SlideStepEffect } from './slideSettings.js'
import { findColumnBreak } from './slideSource.js'

/** Words with their look. Colour (RRGGBB), size and underline come only from opened files; the slide grammar has no syntax for them. */
export type SlideRun = InlineRun & Pick<DocumentRun, 'color' | 'size' | 'underline'>
export type SlideParagraph = { runs: SlideRun[]; marker: '' | 'bullet' | 'number'; level: number; step: number; effect?: SlideStepEffect; strong?: boolean; code?: boolean; ordinal?: number; align?: 'center' | 'right' }
/** `runs` holds every row's styled cells, header first, when any cell carries a style. */
export type SlideTable = ParsedMarkdownPipeTable & { runs?: SlideRun[][][] }
/** `crop` hides these shares of the picture, left, top, right and bottom, and then fills the box. Only opened files state one. */
export type SlideImage = { src: string; alt: string; width: number | null; height: number | null; crop?: [number, number, number, number] }
export type SlideVideo = { src: string; poster: string; title: string; autoplay: boolean; loop: boolean; muted: boolean }
export type SlideVisual = { step: number; effect?: SlideStepEffect } & (
  | { kind: 'table'; table: SlideTable }
  | { kind: 'chart'; chart: SlideChart }
  | { kind: 'image'; image: SlideImage }
  | { kind: 'video'; video: SlideVideo })
export type SlideMetric = { label: string; value: string; step: number; effect?: SlideStepEffect }
export type SlideColumn = { paragraphs: SlideParagraph[]; visuals: SlideVisual[] }
export type SlideContentIssue = { code: 'chart_as_text' | 'diagram_as_text' | 'media_as_link' | 'step_not_exported'; message: string }
export type SlideContent = { title: string; columns: SlideColumn[]; metrics: SlideMetric[]; evidence: string; issues: SlideContentIssue[] }

const METRIC = /^\s*(?:[-+*]\s+)?\*\*([^*]{1,36}?)(?::\*\*|\*\*\s*:)\s+(.{1,48})$/
const LIST_ITEM = /^(\s*)([-*+]|(\d{1,9})[.)])\s+(\S.*)$/
const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g
const inline = (value: string): InlineRun[] => parseInlineRuns(value, { html: 'strip' })
const plain = (value: string): string => inlineText(inline(value)).trim()
const isPipeRow = (line: string): boolean => /^\s*\|.*\|\s*$/.test(line)

export const paragraphText = (paragraph: SlideParagraph): string =>
  `${paragraph.marker === 'bullet' ? '• ' : paragraph.marker === 'number' ? `${paragraph.ordinal ?? 1}. ` : ''}${inlineText(paragraph.runs)}`

const readListItem = (entry: RegExpExecArray): Omit<SlideParagraph, 'runs' | 'step'> => ({
  marker: entry[3] ? 'number' : 'bullet', level: Math.min(4, Math.floor(entry[1]!.replace(/\t/g, '  ').length / 2)), ...(entry[3] ? { ordinal: Number(entry[3]) } : {}),
})

/** Read the text of one placed box: every line is a paragraph with its list marker and inline styles, and nothing is a title, visual or step. */
export const readSlideParagraphs = (text: string): SlideParagraph[] => splitLines(text).filter(line => line.trim()).map(line => {
  const entry = LIST_ITEM.exec(line.replace(/^(\s*)•\s+/, '$1- '))
  return { runs: inline(entry ? entry[4]! : line.trim()), marker: '', level: 0, step: 0, ...(entry ? readListItem(entry) : {}) }
})

/** Turn one slide's visible Markdown into titled, stepped content that every output can place. */
export const parseSlideContent = (text: string, options: { definitions?: Record<string, string>; steps?: boolean } = {}): SlideContent => {
  const definitions = options.definitions ?? {}, stepsOn = options.steps ?? true
  const columns: SlideColumn[] = [{ paragraphs: [], visuals: [] }]
  const issues: SlideContentIssue[] = [], quotes: string[] = [], footnotes = new Set<string>()
  const metrics: SlideMetric[] = []
  let onlyMetrics = true, title = '', wrapper = 0, list: { step: number; count: number } | null = null, wrapperEffect: SlideStepEffect = 'appear', effect: SlideStepEffect = 'appear'
  /** How the current step enters. Most steps just appear, so that is left out. */
  const entering = (step: number): { effect?: SlideStepEffect } => step && effect !== 'appear' ? { effect } : {}
  let buffer: { text: string; paragraph: Omit<SlideParagraph, 'runs'> } | null = null
  const column = (): SlideColumn => columns[columns.length - 1]!
  const resolve = (value: string): string => value
    .replace(/\[\^([^\]]+)\](?!:)/g, (full, id: string) => definitions[`^${id}`] ? (footnotes.add(id), `[${id}]`) : full)
    .replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (full, label: string, id: string) => definitions[id || label] ? `[${label}](${definitions[id || label]!.split(/\s/)[0]})` : full)
  const flush = (): void => {
    if (!buffer) return
    const runs = inline(resolve(buffer.text))
    if (inlineText(runs).trim()) column().paragraphs.push({ runs, ...buffer.paragraph })
    buffer = null
  }
  const addVisual = (visual: SlideVisual): void => { flush(); onlyMetrics = false; column().visuals.push({ ...visual, ...entering(visual.step) }) }
  const addLink = (address: string, label: string, kind: string): void => {
    flush()
    onlyMetrics = false
    const text = label || address
    column().paragraphs.push({ runs: /^https?:/i.test(address) ? [{ text, href: address }] : [{ text }], marker: '', level: 0, step: wrapper, ...entering(wrapper) })
    issues.push({ code: 'media_as_link', message: `${kind} "${text.slice(0, 80)}" is exported as text, not as playable media.` })
  }
  const addMedia = (address: string, label: string, step: number, size: Pick<SlideImage, 'width' | 'height'> = { width: null, height: null }): void => {
    const [, prefix = '', rest = ''] = /^(image|video|audio|iframe)\b\s*(.*)$/i.exec(label) ?? []
    const kind = prefix.toLowerCase() || inferMediaKindFromUrl(address) || 'image'
    const name = prefix ? rest.trim() : label
    if (kind === 'video' && !/^https?:/i.test(address)) addVisual({ kind: 'video', step, video: { src: address, poster: '', title: name, autoplay: false, loop: false, muted: false } })
    else if (kind === 'image' || kind === 'svg') addVisual({ kind: 'image', step, image: { src: address, alt: name, ...size } })
    else addLink(address, name, kind === 'video' ? 'Online video' : kind)
  }
  const readHtml = (html: string, step: number): void => {
    const caption = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(html)?.[1]
    const media = /<(img|video|audio|iframe)\b[^>]*>/i.exec(html)
    const tag = media?.[0] ?? '', name = media?.[1]?.toLowerCase()
    const source = extractHtmlAttr(tag, 'src') || extractHtmlAttr(/<source\b[^>]*>/i.exec(html)?.[0] ?? '', 'src')
    const label = extractHtmlAttr(tag, 'alt') || extractHtmlAttr(tag, 'title') || (caption ? plain(caption) : '')
    if (source && name === 'video' && !/^https?:/i.test(source)) {
      const has = (key: string): boolean => new RegExp(`\\s${key}(?=[\\s=>/])`, 'i').test(tag)
      addVisual({ kind: 'video', step, video: { src: source, poster: extractHtmlAttr(tag, 'poster'), title: label, autoplay: has('autoplay'), loop: has('loop'), muted: has('muted') } })
    } else if (source && name === 'img') {
      addVisual({ kind: 'image', step, image: { src: source, alt: label, width: parseHtmlNumberAttr(extractHtmlAttr(tag, 'width')), height: parseHtmlNumberAttr(extractHtmlAttr(tag, 'height')) } })
    } else if (source) addLink(source, label, name === 'video' ? 'Online video' : name ?? 'media')
    if (caption) quotes.push(plain(caption))
  }

  const lines = splitLines(text), columnBreak = findColumnBreak(lines)
  for (let index = 0; index < lines.length; index += 1) {
    // A picture may name its address once, at the end of the document.
    let line = lines[index]!.replace(/!\[([^\]]*)\]\[([^\]]+)\]/g, (full, alt: string, id: string) => definitions[id] ? `![${alt}](${definitions[id]!.split(/\s/)[0]})` : full)
    effect = wrapperEffect
    const fence = readFencedBlock(lines, index)
    if (fence) {
      flush()
      const { language, code } = fence
      index = fence.end
      const chart = isMermaidCodeFenceLang(language) ? parseSlideChart(code.join('\n')) : null
      if (chart) addVisual({ kind: 'chart', chart, step: wrapper })
      else {
        if (isMermaidCodeFenceLang(language)) {
          const data = /^\s*(?:pie|xychart)/im.test(code.join('\n'))
          issues.push(data ? { code: 'chart_as_text', message: 'A chart uses syntax the exporter cannot read, so its source is shown as text.' }
            : { code: 'diagram_as_text', message: 'Only bar, line and pie charts are exported as charts; this diagram is shown as its source text.' })
        }
        onlyMetrics = false
        for (const row of code) column().paragraphs.push({ runs: [{ text: row || ' ', code: true }], marker: '', level: 0, step: wrapper, ...entering(wrapper), code: true })
      }
      continue
    }
    if (!line.trim()) { flush(); continue }
    if (index === columnBreak) {
      flush()
      onlyMetrics = false
      columns.push({ paragraphs: [], visuals: [] })
      continue
    }
    const wrapperOpen = /^\s*<(v-clicks?)\b([^>]*)>\s*$/i.exec(line), wrapperClose = /^\s*<\/v-clicks?>\s*$/i.test(line)
    if (wrapperOpen || wrapperClose) {
      flush()
      const step = wrapperOpen && stepsOn ? Number(extractHtmlAttr(wrapperOpen[2]!, 'at')) || 0 : 0
      list = wrapperOpen?.[1]!.toLowerCase() === 'v-clicks' ? { step, count: 0 } : null
      wrapper = wrapperOpen && !list ? step : 0
      wrapperEffect = resolveStepEffect(wrapperOpen && extractHtmlAttr(wrapperOpen[2]!, 'effect'))
      continue
    }
    let step = wrapper
    const item = LIST_ITEM.exec(line)
    const whole = /^\s*(?:<v-click\b([^>]*)>([\s\S]*)<\/v-click>|<([a-z]\w*)\b([^>]*\bdata-fragment-index\b[^>]*)>([\s\S]*)<\/\3>)\s*$/i.exec(item ? item[4]! : line)
    if (whole) {
      if (stepsOn) step = Number(extractHtmlAttr(whole[1] ?? '', 'at') || extractHtmlAttr(whole[4] ?? '', 'data-fragment-index')) || wrapper
      const content = whole[2] ?? whole[5] ?? ''
      if (/\beffect\s*=/i.test(whole[1] ?? '')) effect = resolveStepEffect(extractHtmlAttr(whole[1]!, 'effect'))
      line = item ? `${item[1]}${item[2]} ${content}` : content
    } else if (stepsOn && /<v-click\b|\bdata-fragment-index\b|<v-mark\b[^>]*\bat\s*=/i.test(line)) {
      issues.push({ code: 'step_not_exported', message: 'A click step covers only part of a line, so that text shows from the start in the exported file.' })
    }
    if (list && item && !item[1]!.slice(1)) {
      if (stepsOn) step = list.step + list.count
      list.count += 1
    } else if (list && list.count > 0 && stepsOn) step = list.step + list.count - 1
    if (isPipeRow(line) && isPipeRow(lines[index + 1] ?? '')) {
      let end = index + 2
      while (end < lines.length && isPipeRow(lines[end]!)) end += 1
      const table = parseBoundedMarkdownPipeTable(lines.slice(index, end).join('\n'))
      if (table) {
        const runs = [table.columns, ...table.rows].map(row => row.map(cell => inline(resolve(cell))))
        const [columns, ...rows] = runs.map(row => row.map(cell => inlineText(cell).trim()))
        const styled = runs.some(row => row.some(cell => cell.some(run => Object.keys(run).length > 1)))
        addVisual({ kind: 'table', step, table: { ...table, columns: columns!, rows, ...(styled ? { runs } : {}) } })
        index = end - 1
        continue
      }
    }
    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote) {
      flush()
      const words = plain(resolve(quote[1]!.replace(/^\[![\w-]+\][+-]?\s*/, '')))
      if (words) quotes.push(words)
      continue
    }
    const block = /^\s*<(img|video|audio|figure|picture|iframe)\b/i.exec(line)?.[1]
    if (block) {
      let html = line
      if (!/^img$/i.test(block)) while (!new RegExp(`</${block}>`, 'i').test(html) && index + 1 < lines.length && lines[index + 1]!.trim()) html += `\n${lines[index += 1]!}`
      readHtml(html, step)
      continue
    }
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) {
      flush()
      const words = plain(resolve(heading[2]!))
      if (!title && words) title = words
      else if (words) {
        onlyMetrics = false
        column().paragraphs.push({ runs: [{ text: words, bold: true }], marker: '', level: 0, step, ...entering(step), strong: true })
      }
      continue
    }
    if (/^\s*=+\s*$/.test(line) && buffer && !title) {
      title = plain(buffer.text)
      buffer = null
      continue
    }
    if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) { flush(); continue }
    if (line.includes('![') && !line.replace(IMAGE, '').trim()) {
      for (const match of line.matchAll(IMAGE)) addMedia(match[2]!, match[1]!, step)
      continue
    }
    if (/^\s*https?:\/\/\S+\s*$/i.test(line) && /youtube\.com|youtu\.be|vimeo\.com|bilibili\.com|\.mp4(?:\?|$)/i.test(line)) { addLink(line.trim(), '', 'Online video'); continue }
    const metric = METRIC.exec(line)
    if (metric) metrics.push({ label: plain(metric[1]!), value: plain(metric[2]!), step, ...entering(step) })
    else onlyMetrics = false
    const entry = LIST_ITEM.exec(line)
    if (entry) {
      flush()
      const task = /^\[([ xX])\]\s+(.*)$/.exec(entry[4]!)
      buffer = { text: task ? `${task[1] === ' ' ? '☐' : '☑'} ${task[2]}` : entry[4]!, paragraph: { ...readListItem(entry), step, ...entering(step) } }
    } else if (buffer && buffer.paragraph.step === step) buffer.text += ` ${line.trim()}`
    else {
      flush()
      buffer = { text: line.trim(), paragraph: { marker: '', level: 0, step, ...entering(step) } }
    }
    if (/(?: {2,}|\\)$/.test(line)) {
      if (buffer && buffer.text.endsWith('\\')) buffer.text = buffer.text.slice(0, -1)
      flush()
    }
  }
  flush()
  const first = columns[0]!.paragraphs[0]
  if (!title && first && !first.marker && !first.code && inlineText(first.runs).length <= 120) title = inlineText(columns[0]!.paragraphs.shift()!.runs).trim()
  for (const id of footnotes) quotes.push(`[${id}] ${plain(definitions[`^${id}`]!)}`)
  return { title, columns, metrics: onlyMetrics && metrics.length >= 2 ? metrics : [], evidence: quotes.join(' ').trim(), issues }
}
