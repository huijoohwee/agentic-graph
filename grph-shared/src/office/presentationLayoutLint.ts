import {
  escapeOfficeXml,
  parseBoundedMarkdownPipeTable,
  parseBoundedMarkdownSlides,
  type ParsedMarkdownPipeTable,
} from './markdownOfficeModel.js'

export type SlideLayoutKind = 'title' | 'two-column' | 'metrics-grid' | 'table-spotlight' | 'content'
export type SlideElementKind = 'heading' | 'body' | 'table' | 'metric' | 'note'

export type SlideElementSpec = {
  id: string
  kind: SlideElementKind
  x: number
  y: number
  width: number
  height: number
  text: string
  fontSize: number
}

export type SlideSpec = {
  index: number
  id: string
  layout: SlideLayoutKind
  title: string
  elements: SlideElementSpec[]
  speakerNotes: string
}

export type SlideDeckSpec = {
  stageWidth: number
  stageHeight: number
  slides: SlideSpec[]
}

export type BuildSlideDeckSpecOptions = {
  variables?: Record<string, string | number>
  stageWidth?: number
  stageHeight?: number
}

export type SlideLayoutLintCode =
  | 'off_stage'
  | 'element_overlap'
  | 'text_overflow'
  | 'dense_bullets'
  | 'empty_slide'

export type SlideLayoutFinding = {
  slideIndex: number
  slideId: string
  elementId?: string
  code: SlideLayoutLintCode
  message: string
}

export type SlideLayoutLintResult = {
  ok: boolean
  findings: SlideLayoutFinding[]
}

type RawSlideSegment = {
  headingLine: string
  bodyLines: string[]
  layoutDirective: SlideLayoutKind | null
  speakerNotes: string[]
}

const DEFAULT_STAGE_WIDTH = 960
const DEFAULT_STAGE_HEIGHT = 540
const VALID_LAYOUTS = new Set<SlideLayoutKind>(['title', 'two-column', 'metrics-grid', 'table-spotlight', 'content'])

const isFence = (line: string): '`' | '~' | null => {
  const marker = line.trim().match(/^(`{3,}|~{3,})/)?.[1]
  return marker ? (marker.startsWith('~') ? '~' : '`') : null
}

const stripFrontmatter = (lines: string[]): string[] => {
  if (lines[0]?.trim() !== '---') return lines
  const closingIndex = lines.slice(1, 101).findIndex(line => line.trim() === '---')
  if (closingIndex < 0) return lines
  const candidate = lines.slice(1, closingIndex + 1)
  const valid = candidate.length > 0
    && candidate.some(line => /^\s*[A-Za-z_][\w.-]*\s*:/.test(line))
    && candidate.every(line => !/^\s*#{1,6}\s+/.test(line))
  return valid ? lines.slice(closingIndex + 2) : lines
}

const interpolateVariables = (markdown: string, variables?: Record<string, string | number>): string => {
  if (!variables || Object.keys(variables).length === 0) return markdown
  let fence: '`' | '~' | null = null
  return markdown.replace(/\r\n?/g, '\n').split('\n').map(line => {
    const marker = isFence(line)
    if (marker) {
      fence = fence === marker ? null : (fence || marker)
      return line
    }
    if (fence) return line
    return line.replace(/\{\{\s*([^{}\r\n]+?)\s*\}\}/g, (full, rawKey: string) => {
      const key = rawKey.trim()
      if (!Object.prototype.hasOwnProperty.call(variables, key)) return full
      const resolved = variables[key]
      return resolved === undefined ? full : String(resolved)
    })
  }).join('\n')
}

const parseLayoutDirective = (value: string): SlideLayoutKind | null => {
  const normalized = value.trim().toLowerCase() as SlideLayoutKind
  return VALID_LAYOUTS.has(normalized) ? normalized : null
}

const splitRawSlideSegments = (markdown: string): RawSlideSegment[] => {
  const extractedNotes = new Map<string, string>()
  let noteCounter = 0
  const tokenized = markdown.replace(/<!--\s*(?:speaker-)?notes\s*:\s*([\s\S]*?)-->/gi, (_m, body: string) => {
    const token = `<!--__SPEAKER_NOTE_${noteCounter++}__-->`
    extractedNotes.set(token, body.trim())
    return `\n${token}\n`
  })
  const lines = stripFrontmatter(tokenized.split('\n'))
  const segments: RawSlideSegment[] = []
  let current: RawSlideSegment = { headingLine: '', bodyLines: [], layoutDirective: null, speakerNotes: [] }
  let fence: '`' | '~' | null = null

  const hasContent = (seg: RawSlideSegment): boolean =>
    Boolean(seg.headingLine.trim()) || seg.bodyLines.some(line => Boolean(line.trim()))
  const flush = (): void => {
    if (!hasContent(current)) return
    segments.push(current)
    current = { headingLine: '', bodyLines: [], layoutDirective: null, speakerNotes: [] }
  }

  for (const line of lines) {
    const marker = isFence(line)
    if (marker) {
      fence = fence === marker ? null : (fence || marker)
      current.bodyLines.push(line)
      continue
    }
    if (!fence) {
      const trimmed = line.trim()
      if (extractedNotes.has(trimmed)) {
        const note = extractedNotes.get(trimmed)
        if (note) current.speakerNotes.push(note)
        continue
      }
      const commentLayout = line.match(/^\s*<!--\s*(?:slide-)?layout\s*:\s*([a-z-]+)\s*-->\s*$/i)
      if (commentLayout) {
        current.layoutDirective = parseLayoutDirective(commentLayout[1] || '') ?? current.layoutDirective
        continue
      }
      const inlineNote = line.match(/^\s*(?:speaker\s+notes?|notes)\s*:\s*(.+)$/i)
      if (inlineNote) {
        current.speakerNotes.push((inlineNote[1] || '').trim())
        continue
      }
      if (/^\s*-{3,}\s*$/.test(line)) {
        flush()
        continue
      }
      const heading = line.match(/^\s*(#{1,2})\s+(.+?)\s*#*\s*$/)
      if (heading) {
        if (hasContent(current)) flush()
        let rawHeading = (heading[2] || '').trim()
        const bracketDirective = rawHeading.match(/^(.*?)\s*\[layout\s*:\s*([a-z-]+)\]\s*$/i)
        if (bracketDirective) {
          current.layoutDirective = parseLayoutDirective(bracketDirective[2] || '') ?? current.layoutDirective
          rawHeading = (bracketDirective[1] || '').trim()
        }
        current.headingLine = `${heading[1]} ${rawHeading}`
        continue
      }
    }
    current.bodyLines.push(line)
  }
  flush()
  return segments
}

const isPipeRow = (line: string): boolean => line.trim().startsWith('|') && line.trim().endsWith('|')

const extractSlideComponents = (segment: RawSlideSegment) => {
  let table: ParsedMarkdownPipeTable | null = null
  const nonTableLines: string[] = []
  const quoteLines: string[] = []
  const metricPairs: Array<{ label: string; value: string }> = []
  let subheadingCount = 0
  let columnSplitIndex: number | null = null
  let fence: '`' | '~' | null = null
  const lines = segment.bodyLines

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] || ''
    const marker = isFence(line)
    if (marker) {
      fence = fence === marker ? null : (fence || marker)
      continue
    }
    if (fence) continue
    if (/^\s*<!--\s*column\s*-->\s*$/i.test(line)) {
      columnSplitIndex = nonTableLines.length
      continue
    }
    if (!table && isPipeRow(line) && isPipeRow(lines[index + 1] || '')) {
      let endIndex = index + 2
      while (endIndex < lines.length && isPipeRow(lines[endIndex] || '')) endIndex += 1
      const parsedTable = parseBoundedMarkdownPipeTable(lines.slice(index, endIndex).join('\n'))
      if (parsedTable) {
        table = parsedTable
        index = endIndex - 1
        continue
      }
    }
    const quoteMatch = line.match(/^\s*>\s?(.+)$/)
    if (quoteMatch) {
      quoteLines.push((quoteMatch[1] || '').trim())
      continue
    }
    if (/^\s*#{3,6}\s+\S/.test(line) && ++subheadingCount === 2 && columnSplitIndex === null) {
      columnSplitIndex = nonTableLines.length
    }
    const metricMatch = line.match(/^\s*(?:[-+*]\s+)?\*\*([^*:]{1,36})\*\*\s*:\s*(.{1,48})$/)
    if (metricMatch) metricPairs.push({ label: (metricMatch[1] || '').trim(), value: (metricMatch[2] || '').trim() })
    if (line.trim()) nonTableLines.push(line)
  }

  return {
    cleanedSegmentMarkdown: [segment.headingLine, ...nonTableLines, ...quoteLines].filter(Boolean).join('\n'),
    table,
    nonTableLines,
    quoteLines,
    metricPairs,
    subheadingCount,
    columnSplitIndex,
  }
}

const emptyDeck = (stageWidth: number, stageHeight: number): SlideDeckSpec => ({
  stageWidth,
  stageHeight,
  slides: [{ index: 0, id: 'slide-1', layout: 'content', title: '', elements: [], speakerNotes: '' }],
})

/** Construct a bounded, deterministic SlideDeckSpec from Markdown. */
export const buildSlideDeckSpec = (markdown: string, options: BuildSlideDeckSpecOptions = {}): SlideDeckSpec => {
  const stageWidth = Number.isFinite(options.stageWidth) && (options.stageWidth as number) > 0 ? Math.round(options.stageWidth as number) : DEFAULT_STAGE_WIDTH
  const stageHeight = Number.isFinite(options.stageHeight) && (options.stageHeight as number) > 0 ? Math.round(options.stageHeight as number) : DEFAULT_STAGE_HEIGHT
  const sx = stageWidth / DEFAULT_STAGE_WIDTH
  const sy = stageHeight / DEFAULT_STAGE_HEIGHT
  const sf = Math.min(sx, sy)
  const makeEl = (id: string, kind: SlideElementKind, text: string, x: number, y: number, w: number, h: number, fs: number): SlideElementSpec => ({
    id,
    kind,
    text,
    x: Math.round(x * sx),
    y: Math.round(y * sy),
    width: Math.max(1, Math.round(w * sx)),
    height: Math.max(1, Math.round(h * sy)),
    fontSize: Math.max(8, Math.round(fs * sf)),
  })

  const interpolated = interpolateVariables(String(markdown ?? ''), options.variables)
  if (!interpolated.trim()) return emptyDeck(stageWidth, stageHeight)
  if (!parseBoundedMarkdownSlides(interpolated)) throw new Error('Presentation Markdown exceeds bounded slide limits.')

  const rawSegments = splitRawSlideSegments(interpolated)
  if (rawSegments.length === 0) return emptyDeck(stageWidth, stageHeight)

  const slides: SlideSpec[] = rawSegments.map((segment, index) => {
    const slideId = `slide-${index + 1}`
    const comp = extractSlideComponents(segment)
    const parsed = comp.cleanedSegmentMarkdown.trim() ? parseBoundedMarkdownSlides(comp.cleanedSegmentMarkdown, { maxSlides: 2 }) : null
    const base = parsed?.[0] ?? { title: segment.headingLine.replace(/^\s*#{1,2}\s+/, '').trim() || `Slide ${index + 1}`, bodyLines: [] }
    const quoteCount = comp.quoteLines.length
    const mainBody = quoteCount > 0 && base.bodyLines.length >= quoteCount
      ? base.bodyLines.slice(0, base.bodyLines.length - quoteCount)
      : base.bodyLines
    const noteText = comp.quoteLines.join(' ').trim()
    const titleText = base.title.trim()

    let layout: SlideLayoutKind = 'content'
    if (segment.layoutDirective) layout = segment.layoutDirective
    else if (comp.table) layout = 'table-spotlight'
    else if (comp.metricPairs.length >= 2 && comp.metricPairs.length === comp.nonTableLines.length) layout = 'metrics-grid'
    else if (comp.columnSplitIndex !== null || comp.subheadingCount >= 2) layout = 'two-column'
    else if (index === 0 && !mainBody.some(l => l.startsWith('• ')) && mainBody.length <= 2) layout = 'title'

    const elements: SlideElementSpec[] = []
    if (layout === 'title') {
      if (titleText) elements.push(makeEl(`${slideId}-heading`, 'heading', titleText, 72, 148, 816, 112, 40))
      if (mainBody.length > 0) elements.push(makeEl(`${slideId}-body`, 'body', mainBody.join('\n'), 72, 276, 816, noteText ? 120 : 168, 22))
      if (noteText) elements.push(makeEl(`${slideId}-note`, 'note', noteText, 72, 412, 816, 68, 15))
    } else if (layout === 'table-spotlight' && comp.table) {
      if (titleText) elements.push(makeEl(`${slideId}-heading`, 'heading', titleText, 56, 36, 848, 84, 30))
      const tableText = [comp.table.columns.join(' | '), ...comp.table.rows.map(r => r.join(' | '))].join('\n')
      elements.push(makeEl(`${slideId}-table`, 'table', tableText, 56, 132, 848, mainBody.length > 0 ? 236 : 368, 15))
      if (mainBody.length > 0) elements.push(makeEl(`${slideId}-body`, 'body', mainBody.join('\n'), 56, 384, 848, 116, 16))
    } else if (layout === 'metrics-grid') {
      if (titleText) elements.push(makeEl(`${slideId}-heading`, 'heading', titleText, 56, 36, 848, 84, 30))
      const rawItems = comp.metricPairs.length > 0
        ? comp.metricPairs.map(p => `${p.label}\n${p.value}`)
        : mainBody.map(l => l.replace(/^•\s*/, ''))
      const metricItems = rawItems.slice(0, 6)
      const extraLines = comp.metricPairs.length > 0 ? mainBody.slice(comp.metricPairs.length) : rawItems.slice(6)
      if (metricItems.length > 0) {
        const cols = metricItems.length <= 4 ? Math.min(2, metricItems.length) : 3
        const rows = Math.ceil(metricItems.length / cols)
        const availH = extraLines.length > 0 ? 232 : 352
        const cardW = Math.floor((848 - 24 * (cols - 1)) / cols)
        const cardH = Math.floor((availH - 20 * (rows - 1)) / rows)
        metricItems.forEach((item, idx) => {
          const x = 56 + (idx % cols) * (cardW + 24)
          const y = 132 + Math.floor(idx / cols) * (cardH + 20)
          elements.push(makeEl(`${slideId}-metric-${idx + 1}`, 'metric', item, x, y, cardW, cardH, 20))
        })
        if (extraLines.length > 0) {
          const bodyY = 152 + availH
          elements.push(makeEl(`${slideId}-body`, 'body', extraLines.join('\n'), 56, bodyY, 848, 504 - bodyY, 16))
        }
      }
    } else if (layout === 'two-column') {
      if (titleText) elements.push(makeEl(`${slideId}-heading`, 'heading', titleText, 56, 36, 848, 84, 30))
      const splitAt = comp.columnSplitIndex !== null && comp.columnSplitIndex > 0 && comp.columnSplitIndex < mainBody.length
        ? comp.columnSplitIndex
        : Math.ceil(mainBody.length / 2)
      const colH = noteText ? 288 : 368
      if (splitAt > 0) elements.push(makeEl(`${slideId}-body-left`, 'body', mainBody.slice(0, splitAt).join('\n'), 56, 132, 408, colH, 17))
      if (splitAt < mainBody.length) elements.push(makeEl(`${slideId}-body-right`, 'body', mainBody.slice(splitAt).join('\n'), 496, 132, 408, colH, 17))
      if (noteText) elements.push(makeEl(`${slideId}-note`, 'note', noteText, 56, 436, 848, 64, 15))
    } else {
      if (titleText) elements.push(makeEl(`${slideId}-heading`, 'heading', titleText, 56, 36, 848, 84, 30))
      if (mainBody.length > 0) elements.push(makeEl(`${slideId}-body`, 'body', mainBody.join('\n'), 56, 132, 848, noteText ? 288 : 368, 18))
      if (noteText) elements.push(makeEl(`${slideId}-note`, 'note', noteText, 56, 436, 848, 64, 15))
    }

    return { index, id: slideId, layout, title: titleText, elements, speakerNotes: segment.speakerNotes.join('\n').trim() }
  })

  return { stageWidth, stageHeight, slides }
}

const wrapElementTextLines = (element: SlideElementSpec): { lines: string[]; lineHeight: number } => {
  const fontSize = Math.max(8, element.fontSize || 16)
  const lineHeight = element.kind === 'heading' ? fontSize * 1.25 : fontSize * 1.35
  const rawText = String(element.text ?? '').trim()
  if (!rawText) return { lines: [], lineHeight }
  const charsPerLine = Math.max(1, Math.floor(Math.max(fontSize, element.width - 16) / (fontSize * 0.55)))
  const lines: string[] = []

  for (const rawParagraph of rawText.split('\n')) {
    const trimmed = rawParagraph.trim()
    if (!trimmed) {
      lines.push('')
      continue
    }
    let current = ''
    for (const word of trimmed.split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word
      if ([...candidate].length <= charsPerLine) {
        current = candidate
      } else {
        if (current) lines.push(current)
        if ([...word].length <= charsPerLine) current = word
        else {
          const glyphs = [...word]
          for (let offset = 0; offset < glyphs.length; offset += charsPerLine) {
            const chunk = glyphs.slice(offset, offset + charsPerLine).join('')
            if (offset + charsPerLine < glyphs.length) lines.push(chunk)
            else current = chunk
          }
        }
      }
    }
    if (current) lines.push(current)
  }
  return { lines, lineHeight }
}

/** Deterministic visual layout linter for SlideDeckSpec. */
export const lintSlideDeck = (deck: SlideDeckSpec): SlideLayoutLintResult => {
  const findings: SlideLayoutFinding[] = []
  if (deck.slides.length === 0) {
    findings.push({ slideIndex: 0, slideId: 'deck-empty', code: 'empty_slide', message: 'Slide deck contains zero slides.' })
    return { ok: false, findings }
  }

  for (const slide of deck.slides) {
    const hasVisibleContent = slide.elements.some(el => el.kind !== 'note' && String(el.text ?? '').trim().length > 0)
    if (!String(slide.title ?? '').trim() && !hasVisibleContent) {
      findings.push({ slideIndex: slide.index, slideId: slide.id, code: 'empty_slide', message: `Slide "${slide.id}" has no title and no visible content elements.` })
    }

    for (const el of slide.elements) {
      const offStage = !Number.isFinite(el.x) || !Number.isFinite(el.y) || !Number.isFinite(el.width) || !Number.isFinite(el.height)
        || el.width <= 0 || el.height <= 0 || el.x < 0 || el.y < 0
        || el.x + el.width > deck.stageWidth || el.y + el.height > deck.stageHeight
      if (offStage) {
        findings.push({ slideIndex: slide.index, slideId: slide.id, elementId: el.id, code: 'off_stage', message: `Element "${el.id}" exceeds stage bounds [0, ${deck.stageWidth}]x[0, ${deck.stageHeight}].` })
      }

      const { lines, lineHeight } = wrapElementTextLines(el)
      const estimatedHeight = lines.length * lineHeight
      if (lines.length > 0 && estimatedHeight > el.height) {
        findings.push({ slideIndex: slide.index, slideId: slide.id, elementId: el.id, code: 'text_overflow', message: `Element "${el.id}" estimated text height (${Math.round(estimatedHeight)}px) exceeds height (${el.height}px).` })
      }

      if (el.kind === 'body') {
        const bullets = el.text.split('\n').filter(line => /^\s*(?:•|[-+*]|\d+[.)])\s+\S/.test(line)).length
        if (bullets > 7) {
          findings.push({ slideIndex: slide.index, slideId: slide.id, elementId: el.id, code: 'dense_bullets', message: `Element "${el.id}" contains ${bullets} bullet lines (limit 7).` })
        }
      }
    }

    for (let i = 0; i < slide.elements.length; i += 1) {
      const a = slide.elements[i]!
      for (let j = i + 1; j < slide.elements.length; j += 1) {
        const b = slide.elements[j]!
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
        if (overlapX > 1 && overlapY > 1) {
          findings.push({ slideIndex: slide.index, slideId: slide.id, elementId: b.id, code: 'element_overlap', message: `Elements "${a.id}" and "${b.id}" overlap by ${Math.round(overlapX)}x${Math.round(overlapY)}px.` })
        }
      }
    }
  }
  return { ok: findings.length === 0, findings }
}

const renderSvgElement = (el: SlideElementSpec): string => {
  const parts: string[] = []
  const isCard = el.kind === 'metric' || el.kind === 'table' || el.kind === 'note'
  if (isCard) {
    parts.push(`<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="8" fill="var(--agentic-surface-muted, ButtonFace)" stroke="var(--agentic-border-color, GrayText)" stroke-width="1"/>`)
  }
  if (el.kind === 'table') {
    const rawRows = el.text.split('\n').filter(Boolean)
    const rowHeight = Math.max(20, Math.min(40, Math.floor(el.height / Math.max(1, rawRows.length))))
    rawRows.slice(0, Math.max(1, Math.floor(el.height / rowHeight))).forEach((rowLine, rowIdx) => {
      const cells = rowLine.split(' | ')
      const colWidth = Math.max(40, Math.floor((el.width - 24) / Math.max(1, cells.length)))
      const rowY = el.y + rowIdx * rowHeight
      if (rowIdx > 0) parts.push(`<line x1="${el.x}" y1="${rowY}" x2="${el.x + el.width}" y2="${rowY}" stroke="var(--agentic-border-color, GrayText)" stroke-width="1"/>`)
      cells.forEach((cell, colIdx) => {
        parts.push(`<text x="${el.x + 12 + colIdx * colWidth}" y="${rowY + Math.min(rowHeight - 6, el.fontSize + 6)}" fill="var(--agentic-panel-foreground, CanvasText)" font-family="var(--agentic-font-sans, system-ui, sans-serif)" font-size="${el.fontSize}" font-weight="${rowIdx === 0 ? '700' : '400'}">${escapeOfficeXml(cell.trim())}</text>`)
      })
    })
    return `<g data-element-id="${escapeOfficeXml(el.id)}" data-element-kind="${el.kind}">${parts.join('')}</g>`
  }
  const { lines, lineHeight } = wrapElementTextLines(el)
  const padX = isCard ? 16 : 4
  const padY = isCard ? 14 : 4
  const maxLines = Math.max(1, Math.floor((el.height - padY) / lineHeight))
  const visible = lines.slice(0, maxLines)
  if (lines.length > maxLines && visible.length > 0) visible[visible.length - 1] = `${(visible[visible.length - 1] || '').slice(0, -1)}…`
  visible.forEach((line, idx) => {
    const weight = el.kind === 'heading' || (el.kind === 'metric' && idx === 0) ? '700' : '400'
    parts.push(`<text x="${el.x + padX}" y="${Math.round(el.y + padY + el.fontSize + idx * lineHeight)}" fill="var(--agentic-panel-foreground, CanvasText)" font-family="var(--agentic-font-sans, system-ui, sans-serif)" font-size="${el.fontSize}" font-weight="${weight}">${escapeOfficeXml(line)}</text>`)
  })
  return `<g data-element-id="${escapeOfficeXml(el.id)}" data-element-kind="${el.kind}">${parts.join('')}</g>`
}

/** Render a clean, CSP-safe SVG string for a slide in SlideDeckSpec. */
export const renderSlideDeckSvg = (deck: SlideDeckSpec, slideIndex = 0): string => {
  const width = Number.isFinite(deck.stageWidth) && deck.stageWidth > 0 ? deck.stageWidth : DEFAULT_STAGE_WIDTH
  const height = Number.isFinite(deck.stageHeight) && deck.stageHeight > 0 ? deck.stageHeight : DEFAULT_STAGE_HEIGHT
  const clamped = deck.slides.length > 0 ? Math.max(0, Math.min(deck.slides.length - 1, Math.floor(slideIndex))) : 0
  const slide = deck.slides[clamped]
  const bg = `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="var(--agentic-panel-background, Canvas)" stroke="var(--agentic-border-color, GrayText)" stroke-width="1"/>`
  const body = slide ? slide.elements.map(renderSvgElement).join('') : ''
  const footer = deck.slides.length > 0
    ? `<text x="${width - 24}" y="${height - 18}" text-anchor="end" fill="var(--agentic-panel-foreground, CanvasText)" font-family="var(--agentic-font-sans, system-ui, sans-serif)" font-size="12">${clamped + 1} / ${deck.slides.length}</text>`
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeOfficeXml(slide?.title || `Slide ${clamped + 1}`)}">${bg}${body}${footer}</svg>`
}
