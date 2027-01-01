import { interpolateVariables, splitFrontmatter, splitLines } from '../markdown/markdownLines.js'
import { describeSlideChart, type SlideChart } from './slideChart.js'
import { paragraphText, parseSlideContent, type SlideColumn, type SlideImage, type SlideParagraph, type SlideTable, type SlideVideo, type SlideVisual } from './slideBlocks.js'
import { readRevisionStamp, readSlideSettings, type SlideSettings, type SlideStepEffect } from './slideSettings.js'
import { splitSlideSource, type SlideComment } from './slideSource.js'
import { estimateTextHeight } from './slideText.js'

export type SlideLayoutKind = 'title' | 'content' | 'two-column' | 'table-spotlight' | 'metrics-grid' | 'section'
export type SlideElementKind = 'heading' | 'body' | 'table' | 'metric' | 'note' | 'chart' | 'image' | 'video' | 'shape'
/** A drawn outline such as `roundRect`. Colours are RRGGBB; without a fill only the line shows. */
export type SlideShape = { preset: string; fill?: string; line?: string }
export type SlideElementSpec = {
  id: string
  kind: SlideElementKind
  x: number
  y: number
  width: number
  height: number
  text: string
  fontSize: number
  /** Click step that reveals the element; paragraphs may carry their own. */
  step?: number
  effect?: SlideStepEffect
  paragraphs?: SlideParagraph[]
  /** Where text sits inside its box; the slide layout decides when this is missing. */
  anchor?: 'top' | 'middle' | 'bottom'
  /** Clockwise degrees. */
  rotation?: number
  shape?: SlideShape
  table?: SlideTable
  chart?: SlideChart
  image?: SlideImage
  video?: SlideVideo
}
export type SlideSpec = {
  index: number
  id: string
  layout: SlideLayoutKind
  title: string
  elements: SlideElementSpec[]
  /** Drawn behind the elements: what an opened file's layout and master add. The checks ignore it. */
  backdrop?: SlideElementSpec[]
  speakerNotes: string
  settings?: SlideSettings
  comments?: SlideComment[]
}
export type SlideFindingCode =
  | 'off_stage' | 'element_overlap' | 'text_overflow' | 'dense_bullets' | 'empty_slide' | 'missing_title'
  | 'chart_as_text' | 'diagram_as_text' | 'media_as_link' | 'step_not_exported' | 'retired_syntax' | 'unknown_layout'
  | 'missing_asset' | 'unsupported_asset' | 'missing_alt_text' | 'background_not_exported' | 'comments_left_out' | 'comment_without_slide'
export type SlideFinding = { slideIndex: number; slideId: string; elementId?: string; code: SlideFindingCode; message: string }
export type SlideDeckSpec = {
  stageWidth: number
  stageHeight: number
  slides: SlideSpec[]
  /** `continuity_id@version` of the source, when it has both. */
  stamp?: string
  /** Problems seen while reading the source; layout problems come from `lintSlideDeck`. */
  sourceFindings?: SlideFinding[]
}
export type BuildSlideDeckSpecOptions = { variables?: Record<string, string | number>; stageWidth?: number; stageHeight?: number }

export const DECK_LIMITS = Object.freeze({ characters: 256_000, slides: 100, linesPerSlide: 200, lineCharacters: 4_096, titleCharacters: 240 })
const STAGE = { width: 960, height: 540 }
type Box = { x: number; y: number; width: number; height: number }

const assertBounds = (markdown: string): void => {
  const fail = (detail: string): never => { throw new Error(`Presentation Markdown exceeds bounded slide limits: ${detail}.`) }
  // A document may keep its own data in its header, which never reaches a slide.
  const lines = splitLines(markdown), { bodyStart } = splitFrontmatter(lines), characters = lines.slice(bodyStart).reduce((total, line) => total + line.length + 1, -1)
  if (characters > DECK_LIMITS.characters) fail(`${characters} characters, limit ${DECK_LIMITS.characters}`)
  const long = lines.findIndex((line, index) => index >= bodyStart && line.length > DECK_LIMITS.lineCharacters)
  if (long >= 0) fail(`line ${long + 1} is longer than ${DECK_LIMITS.lineCharacters} characters`)
}

const visualText = (visual: SlideVisual): string => {
  if (visual.kind === 'table') return [visual.table.columns, ...visual.table.rows].map(row => row.join(' | ')).join('\n')
  if (visual.kind === 'chart') return describeSlideChart(visual.chart)
  return visual.kind === 'image' ? visual.image.alt : visual.video.title
}

/** Build a bounded, deterministic layout model from Markdown. One stage pixel is one point on the exported slide. */
export const buildSlideDeckSpec = (markdown: string, options: BuildSlideDeckSpecOptions = {}): SlideDeckSpec => {
  const size = (value: number | undefined, fallback: number): number => Number.isFinite(value) && (value as number) > 0 ? Math.round(value as number) : fallback
  const stageWidth = size(options.stageWidth, STAGE.width), stageHeight = size(options.stageHeight, STAGE.height)
  const sx = stageWidth / STAGE.width, sy = stageHeight / STAGE.height, scale = Math.min(sx, sy)
  const source = interpolateVariables(String(markdown ?? ''), options.variables)
  assertBounds(source)
  const deck = splitSlideSource(source)
  if (deck.slides.length > DECK_LIMITS.slides) throw new Error(`Presentation Markdown exceeds bounded slide limits: ${deck.slides.length} slides, limit ${DECK_LIMITS.slides}.`)
  const sourceFindings: SlideFinding[] = deck.unplacedComments.map(comment => ({ slideIndex: 0, slideId: 'slide-1', code: 'comment_without_slide', message: `Review comment "${comment.id}" marks no text on any slide.` }))

  const slides = deck.slides.map((slide, index): SlideSpec => {
    const id = `slide-${index + 1}`
    const settings = readSlideSettings(deck.frontmatter, slide.settings, index)
    const content = parseSlideContent(slide.text, { definitions: deck.definitions, steps: settings.steps })
    const report = (code: SlideFindingCode, message: string): void => { sourceFindings.push({ slideIndex: index, slideId: id, code, message }) }
    if (content.title.length > DECK_LIMITS.titleCharacters) throw new Error(`Presentation Markdown exceeds bounded slide limits: the title of slide ${index + 1} is longer than ${DECK_LIMITS.titleCharacters} characters.`)
    if (content.columns.some(column => column.paragraphs.length > DECK_LIMITS.linesPerSlide)) throw new Error(`Presentation Markdown exceeds bounded slide limits: slide ${index + 1} has more than ${DECK_LIMITS.linesPerSlide} lines.`)
    content.issues.forEach(issue => report(issue.code, issue.message))
    slide.retired.forEach(syntax => report('retired_syntax', `"${syntax}" has no effect. Use slide settings for layout, ::right:: for columns and <!-- … --> for notes.`))
    if (settings.unknownLayout) report('unknown_layout', `Layout "${settings.unknownLayout}" does not exist; the default layout is used.`)

    const elements: SlideElementSpec[] = []
    const add = (name: string, kind: SlideElementKind, text: string, box: Box, fontSize: number, extra: Partial<SlideElementSpec> = {}): void => {
      elements.push({ id: `${id}-${name}`, kind, text, x: Math.round(box.x * sx), y: Math.round(box.y * sy), width: Math.max(1, Math.round(box.width * sx)), height: Math.max(1, Math.round(box.height * sy)), fontSize: Math.max(8, Math.round(fontSize * scale)), ...extra })
    }
    const addBody = (name: string, paragraphs: SlideParagraph[], box: Box, fontSize: number): void => {
      if (paragraphs.length > 0) add(name, 'body', paragraphs.map(paragraphText).join('\n'), box, fontSize, { paragraphs })
    }
    const counts = new Map<string, number>()
    const addVisual = (visual: SlideVisual, box: Box): void => {
      const count = (counts.get(visual.kind) ?? 0) + 1
      counts.set(visual.kind, count)
      const { step, kind, effect, ...payload } = visual
      add(count === 1 ? kind : `${kind}-${count}`, kind, visualText(visual), box, 15, { ...payload, ...(step ? { step } : {}), ...(effect ? { effect } : {}) })
    }
    /** Pictures, charts and videos share the box as a grid of equal cells. */
    const addGrid = (visuals: SlideVisual[], box: Box): void => {
      const across = visuals.length === 1 || box.width < 500 && visuals.length === 2 ? 1 : visuals.length <= 4 ? 2 : 3
      const down = Math.ceil(visuals.length / across), width = (box.width - 16 * (across - 1)) / across, height = (box.height - 12 * (down - 1)) / down
      visuals.forEach((visual, at) => addVisual(visual, { x: box.x + (at % across) * (width + 16), y: box.y + Math.floor(at / across) * (height + 12), width, height }))
    }
    const addColumn = (name: string, column: SlideColumn, box: Box, fontSize: number): void => {
      if (column.visuals.length === 0) return addBody(name, column.paragraphs, box, fontSize)
      if (column.paragraphs.length === 0) return addGrid(column.visuals, box)
      const needed = estimateTextHeight(column.paragraphs.map(paragraphText).join('\n'), box.width, fontSize) + 8
      const height = Math.min(Math.max(needed, 40), box.height * 0.5)
      addBody(name, column.paragraphs, { ...box, height }, fontSize)
      addGrid(column.visuals, { ...box, y: box.y + height + 12, height: box.height - height - 12 })
    }

    const { title, columns, metrics, evidence } = content
    const [left, right] = [columns[0]!, columns[1]]
    const visuals = columns.flatMap(column => column.visuals), tables = left.visuals.filter(visual => visual.kind === 'table')
    const bottom = evidence ? 420 : 500, area: Box = { x: 56, y: 132, width: 848, height: bottom - 132 }
    let layout: SlideLayoutKind = 'content'
    if (settings.layout === 'cover' || settings.layout === 'intro') layout = 'title'
    else if (settings.layout === 'two-cols' || right) layout = 'two-column'
    else if (settings.layout === 'center') layout = 'section'
    else if (tables.length > 0 && tables.length === visuals.length) layout = 'table-spotlight'
    else if (metrics.length > 0 && metrics.length <= 8) layout = 'metrics-grid'
    else if (index === 0 && visuals.length === 0 && left.paragraphs.length <= 2 && left.paragraphs.every(item => !item.marker && !item.code)) layout = 'title'
    if ((layout === 'title' || layout === 'section') && visuals.length > 0) layout = right ? 'two-column' : 'content'

    const cover = layout === 'title'
    if (title) add('heading', 'heading', title, cover ? { x: 72, y: 148, width: 816, height: 112 } : layout === 'section' ? { x: 56, y: 148, width: 848, height: 112 } : { x: 56, y: 36, width: 848, height: 84 }, cover ? 40 : layout === 'section' ? 36 : 30)
    if (cover) addBody('body', columns.flatMap(column => column.paragraphs), { x: 72, y: 276, width: 816, height: 120 }, 22)
    else if (layout === 'section') addBody('body', left.paragraphs, { x: 56, y: 276, width: 848, height: bottom - 276 }, 20)
    else if (layout === 'two-column') {
      addColumn('body-left', left, { ...area, width: 408 }, 17)
      if (right) addColumn('body-right', right, { ...area, x: 496, width: 408 }, 17)
    } else if (layout === 'table-spotlight') {
      const bodyHeight = evidence ? 92 : 116, hasBody = left.paragraphs.length > 0
      const available = (hasBody ? bottom - bodyHeight - 16 : bottom) - area.y - 12 * (tables.length - 1)
      const rows = tables.reduce((sum, visual) => sum + (visual.kind === 'table' ? visual.table.rows.length + 1 : 0), 0)
      let y = area.y
      for (const visual of tables) {
        const height = Math.floor(available * (visual.kind === 'table' ? visual.table.rows.length + 1 : 1) / rows)
        addVisual(visual, { ...area, y, height })
        y += height + 12
      }
      addBody('body', left.paragraphs, { ...area, y: bottom - bodyHeight, height: bodyHeight }, 16)
    } else if (layout === 'metrics-grid') {
      const across = metrics.length === 4 ? 2 : metrics.length <= 6 ? Math.min(3, metrics.length) : 4, down = Math.ceil(metrics.length / across)
      const width = Math.floor((848 - 24 * (across - 1)) / across), height = Math.floor((area.height - 16 - 20 * (down - 1)) / down)
      metrics.forEach((metric, at) => add(`metric-${at + 1}`, 'metric', `${metric.label}\n${metric.value}`,
        { x: 56 + (at % across) * (width + 24), y: area.y + Math.floor(at / across) * (height + 20), width, height }, 20, metric.step ? { step: metric.step, ...(metric.effect ? { effect: metric.effect } : {}) } : {}))
    } else if (visuals.length > 0 && left.paragraphs.length > 0) {
      addBody('body', left.paragraphs, { ...area, width: 408 }, 17)
      addGrid(visuals, { ...area, x: 496, width: 408 })
    } else addColumn('body', left, area, 18)
    if (evidence) add('note', 'note', evidence, cover ? { x: 72, y: 412, width: 816, height: 68 } : { x: 56, y: 436, width: 848, height: 64 }, 15)
    return { index, id, layout, title, elements, speakerNotes: slide.notes, settings, ...(slide.comments.length > 0 ? { comments: slide.comments } : {}) }
  })
  const stamp = readRevisionStamp(deck.frontmatter)
  return { stageWidth, stageHeight, slides, ...(stamp ? { stamp } : {}), ...(sourceFindings.length > 0 ? { sourceFindings } : {}) }
}
