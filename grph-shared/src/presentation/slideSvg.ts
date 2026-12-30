import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import { UI_FONT_SANS } from '../ui/fontStacks.js'
import type { SlideChart } from './slideChart.js'
import type { SlideDeckSpec, SlideElementSpec } from './slideDeck.js'
import { lineHeightOf, tableColumnWidths, tableRowHeights, wrapText } from './slideText.js'

/** Shared tokens with system-colour fallbacks, so a preview follows the host theme and still reads alone. */
const INK = 'var(--agentic-panel-foreground, CanvasText)'
const MUTED = 'var(--agentic-intent-neutral-bg, ButtonFace)'
const LINE = 'var(--agentic-intent-neutral-border, GrayText)'
const FONT = `font-family="${UI_FONT_SANS.replace(/"/g, "'")}"`
const SERIES = ['primary', 'secondary', 'success', 'orange', 'pink', 'warning'].map(name => `var(--agentic-dashboard-${name}, CanvasText)`)

const text = (x: number, y: number, size: number, value: string, extra = ''): string => `<text x="${Math.round(x)}" y="${Math.round(y)}" fill="${INK}" ${FONT} font-size="${size}"${extra}>${escapeOfficeXml(value)}</text>`
const box = (element: SlideElementSpec, extra = ''): string => `<rect x="${element.x}" y="${element.y}" width="${element.width}" height="${element.height}" rx="8" fill="${MUTED}" stroke="${LINE}"${extra}/>`

const textBlock = (element: SlideElementSpec, padX: number, padY: number): string => {
  const heading = element.kind === 'heading', height = lineHeightOf(element.fontSize, heading)
  const lines = wrapText(element.text, element.width, element.fontSize), limit = Math.max(1, Math.floor((element.height - padY) / height))
  const shown = lines.length > limit ? [...lines.slice(0, limit - 1), `${lines[limit - 1]!.slice(0, -1)}…`] : lines
  return shown.map((line, index) => text(element.x + padX, element.y + padY + element.fontSize + index * height, element.fontSize, line, heading || (element.kind === 'metric' && index === 0) ? ' font-weight="700"' : '')).join('')
}

const tableBlock = (element: SlideElementSpec): string => {
  const table = element.table!, widths = tableColumnWidths(table, element.width), heights = tableRowHeights(table, element.width, element.fontSize)
  let y = element.y
  return box(element) + [table.columns, ...table.rows].map((row, index) => {
    let x = element.x
    const cells = row.map((cell, column) => {
      const lines = wrapText(cell, widths[column]!, element.fontSize).map((line, at) => text(x + 8, y + 4 + element.fontSize * (1 + at * 1.2), element.fontSize, line, index === 0 ? ' font-weight="700"' : '')).join('')
      x += widths[column]!
      return lines
    }).join('')
    const rule = index > 0 ? `<line x1="${element.x}" y1="${Math.round(y)}" x2="${element.x + element.width}" y2="${Math.round(y)}" stroke="${LINE}"/>` : ''
    y += heights[index]!
    return rule + cells
  }).join('')
}

const pieBlock = (chart: SlideChart, element: SlideElementSpec): string => {
  const values = chart.series[0]!.values, total = values.reduce((sum, value) => sum + value, 0)
  const radius = Math.min(element.width / 2, element.height) / 2 - 12, cx = element.x + radius + 16, cy = element.y + element.height / 2
  let from = 0
  return values.map((value, index) => {
    const to = from + value / total, point = (at: number): string => `${(cx + radius * Math.sin(at * 2 * Math.PI)).toFixed(1)} ${(cy - radius * Math.cos(at * 2 * Math.PI)).toFixed(1)}`
    const slice = value === total ? `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${SERIES[index % 6]}"/>`
      : `<path d="M${cx} ${cy}L${point(from)}A${radius} ${radius} 0 ${to - from > 0.5 ? 1 : 0} 1 ${point(to)}Z" fill="${SERIES[index % 6]}"/>`
    from = to
    return slice + text(cx + radius + 24, element.y + 28 + index * 20, 13, `${chart.categories[index]} ${Math.round(value / total * 100)}%`)
  }).join('')
}

const xyBlock = (chart: SlideChart, element: SlideElementSpec): string => {
  const plot = { x: element.x + 48, y: element.y + (chart.title ? 32 : 12), width: element.width - 60, height: element.height - (chart.title ? 64 : 44) }
  const values = chart.series.flatMap(series => series.values), high = chart.yMax ?? Math.max(0, ...values), low = chart.yMin ?? Math.min(0, ...values), span = high - low || 1
  const bars = chart.series.filter(series => series.type === 'bar'), slot = (chart.horizontal ? plot.height : plot.width) / chart.categories.length
  const at = (value: number): number => Math.min(1, Math.max(0, (value - low) / span))
  const marks = chart.series.map((series, index) => {
    const color = SERIES[index % 6]
    if (series.type === 'line' && !chart.horizontal) {
      const points = series.values.map((value, position) => `${(plot.x + slot * (position + 0.5)).toFixed(1)},${(plot.y + plot.height * (1 - at(value))).toFixed(1)}`).join(' ')
      return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="3"/>`
    }
    const group = chart.horizontal ? chart.series : bars, order = group.indexOf(series), thick = slot * 0.7 / group.length
    return series.values.map((value, position) => {
      const start = at(Math.min(value, Math.max(low, 0))), end = at(Math.max(value, Math.max(low, 0))), offset = slot * position + slot * 0.15 + thick * order
      return chart.horizontal
        ? `<rect x="${(plot.x + plot.width * start).toFixed(1)}" y="${(plot.y + offset).toFixed(1)}" width="${(plot.width * (end - start)).toFixed(1)}" height="${thick.toFixed(1)}" fill="${color}"/>`
        : `<rect x="${(plot.x + offset).toFixed(1)}" y="${(plot.y + plot.height * (1 - end)).toFixed(1)}" width="${thick.toFixed(1)}" height="${(plot.height * (end - start)).toFixed(1)}" fill="${color}"/>`
    }).join('')
  }).join('')
  const labels = chart.categories.map((category, index) => chart.horizontal
    ? text(element.x + 4, plot.y + slot * (index + 0.5) + 4, 11, category.slice(0, 8)) : text(plot.x + slot * (index + 0.5), plot.y + plot.height + 16, 11, category, ' text-anchor="middle"')).join('')
  return `${marks}<path d="M${plot.x} ${plot.y}V${plot.y + plot.height}H${plot.x + plot.width}" fill="none" stroke="${LINE}"/>${labels}`
}

const renderElement = (element: SlideElementSpec): string => {
  let body: string
  if (element.table) body = tableBlock(element)
  else if (element.chart) body = (element.chart.title ? text(element.x + element.width / 2, element.y + 18, 14, element.chart.title, ' font-weight="700" text-anchor="middle"') : '') + (element.chart.kind === 'pie' ? pieBlock(element.chart, element) : xyBlock(element.chart, element))
  else if (element.image || element.video) body = box(element, ' stroke-dasharray="6 4"') + textBlock({ ...element, text: `${element.image ? 'Picture' : 'Video'}: ${element.text || element.image?.src || element.video?.src || ''}` }, 16, 14)
  else if (element.kind === 'metric') body = box(element) + textBlock(element, 16, 14)
  else body = textBlock(element, 4, 4)
  return `<g data-element-id="${escapeOfficeXml(element.id)}" data-element-kind="${element.kind}">${body}</g>`
}

/** Render one slide of the layout model as a self-contained, script-free and style-free SVG. */
export const renderSlideDeckSvg = (deck: SlideDeckSpec, slideIndex = 0): string => {
  const { stageWidth: width, stageHeight: height, slides } = deck
  const index = Math.max(0, Math.min(slides.length - 1, Math.floor(slideIndex))), slide = slides[index]
  const page = slide ? text(width - 24, height - 18, 12, `${index + 1} / ${slides.length}`, ' text-anchor="end"') : ''
  const stamp = deck.stamp ? text(24, height - 18, 12, deck.stamp) : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeOfficeXml(slide?.title || `Slide ${index + 1}`)}"><rect width="${width}" height="${height}" fill="var(--agentic-panel-background, Canvas)"/>${slide?.elements.map(renderElement).join('') ?? ''}${stamp}${page}</svg>`
}
