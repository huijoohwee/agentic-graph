import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import type { SlideChart } from './slideChart.js'

/** Shared tokens with system-colour fallbacks, so a drawing follows the host theme and still reads alone. */
export const SVG_INK = 'var(--agentic-panel-foreground, CanvasText)'
export const SVG_LINE = 'var(--agentic-intent-neutral-border, GrayText)'
export const SVG_FONT = 'font-family="var(--agentic-font-sans, system-ui, sans-serif)"'
const SERIES = ['primary', 'secondary', 'success', 'orange', 'pink', 'warning'].map(name => `var(--agentic-dashboard-${name}, CanvasText)`)
type Box = { x: number; y: number; width: number; height: number }

export const svgText = (x: number, y: number, size: number, value: string, extra = '', ink = SVG_INK): string =>
  `<text x="${Math.round(x)}" y="${Math.round(y)}" fill="${ink}" ${SVG_FONT} font-size="${size}"${extra}>${escapeOfficeXml(value)}</text>`
const colorOf = (index: number): string => SERIES[index % SERIES.length]!
const short = (value: string, size: number): string => value.length > size ? `${value.slice(0, size - 1)}…` : value

const pieMarks = (chart: SlideChart, box: Box, ink: string): string => {
  const values = chart.series[0]!.values, total = values.reduce((sum, value) => sum + value, 0)
  const radius = Math.min(box.width / 2, box.height) / 2 - 12, cx = box.x + radius + 16, cy = box.y + box.height / 2, hole = chart.style?.ring ? radius * 0.6 : 0
  let from = 0
  return values.map((value, index) => {
    const to = from + value / total
    const point = (at: number, r = radius): string => `${(cx + r * Math.sin(at * 2 * Math.PI)).toFixed(1)} ${(cy - r * Math.cos(at * 2 * Math.PI)).toFixed(1)}`
    const large = to - from > 0.5 ? 1 : 0, color = colorOf(index)
    const slice = value === total
      ? hole ? `<circle cx="${cx}" cy="${cy}" r="${(radius + hole) / 2}" fill="none" stroke="${color}" stroke-width="${radius - hole}"/>` : `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${color}"/>`
      : hole ? `<path d="M${point(from)}A${radius} ${radius} 0 ${large} 1 ${point(to)}L${point(to, hole)}A${hole} ${hole} 0 ${large} 0 ${point(from, hole)}Z" fill="${color}"/>`
        : `<path d="M${cx} ${cy}L${point(from)}A${radius} ${radius} 0 ${large} 1 ${point(to)}Z" fill="${color}"/>`
    from = to
    return `${slice}<rect x="${cx + radius + 24}" y="${box.y + 18 + index * 20}" width="10" height="10" fill="${color}"/>` + svgText(cx + radius + 40, box.y + 28 + index * 20, 13, `${chart.categories[index]} ${Math.round(value / total * 100)}%`, '', ink)
  }).join('')
}

/** The next round number away from zero, so an axis ends on a figure people read at a glance. */
const roundUp = (value: number): number => {
  if (value === 0) return 0
  const size = Math.abs(value), unit = 10 ** Math.floor(Math.log10(size)), step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(candidate => size / unit <= candidate + 1e-9)!
  return Math.sign(value) * Number((step * unit).toPrecision(12))
}

const xyMarks = (chart: SlideChart, box: Box, ink: string): string => {
  const { style = {}, series } = chart, legend = series.length > 1, flat = chart.horizontal, count = chart.categories.length
  const plot = { x: box.x + 56, y: box.y + 12, width: box.width - 68, height: box.height - 44 - (legend ? 22 : 0) }
  // Each mark runs from `start` to `end`. Stacked marks begin where the one below them ends.
  const totals = chart.categories.map((_, at) => series.reduce((sum, item) => sum + Math.abs(item.values[at] ?? 0), 0) || 1)
  const above = chart.categories.map(() => 0), below = chart.categories.map(() => 0)
  const drawsBar = (type: 'bar' | 'line'): boolean => !style.area && !style.scatter && (type === 'bar' || flat)
  const spans = series.map(item => item.values.map((value, at): [number, number] => {
    const own = style.stacked === 'percent' ? value / totals[at]! : value
    if (!style.stacked || !style.area && !drawsBar(item.type)) return [0, own]
    const pile = own < 0 ? below : above, start = pile[at]!
    pile[at] = start + own
    return [start, pile[at]!]
  }))
  const ends = spans.flat(2), high = style.stacked === 'percent' ? 1 : chart.yMax ?? roundUp(Math.max(0, ...ends)), low = style.stacked === 'percent' ? 0 : chart.yMin ?? roundUp(Math.min(0, ...ends)), span = high - low || 1
  const at = (value: number): number => Math.min(1, Math.max(0, (value - low) / span)), up = (value: number): number => plot.y + plot.height * (1 - at(value))
  const slot = (flat ? plot.height : plot.width) / count
  const numbers = style.scatter ? chart.categories.map(Number) : [], left = Math.min(...numbers), across = Math.max(...numbers) - left || 1
  const xOf = (position: number): number => style.scatter ? plot.x + plot.width * (0.04 + 0.92 * (numbers[position]! - left) / across) : plot.x + slot * (position + 0.5)
  const bars = series.filter(item => drawsBar(item.type))
  const marks = series.map((item, index) => {
    const color = colorOf(index), own = spans[index]!
    if (style.scatter) return own.map(([, value], position) => `<circle cx="${xOf(position).toFixed(1)}" cy="${up(value).toFixed(1)}" r="5" fill="${color}"/>`).join('')
    const points = own.map(([, value], position) => `${xOf(position).toFixed(1)},${up(value).toFixed(1)}`)
    if (style.area) return `<polygon points="${[...points, ...own.map(([start], position) => `${xOf(position).toFixed(1)},${up(start).toFixed(1)}`).reverse()].join(' ')}" fill="${color}" fill-opacity="${style.stacked ? 1 : 0.6}"/>`
    if (!drawsBar(item.type)) return `<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="3"/>`
    const thick = slot * 0.7 / (style.stacked ? 1 : bars.length), order = style.stacked ? 0 : bars.indexOf(item)
    return own.map(([start, end], position) => {
      const first = at(Math.min(start, end, Math.max(low, end))), last = at(Math.max(start, end, Math.min(high, start))), offset = slot * position + slot * 0.15 + thick * order
      return flat
        ? `<rect x="${(plot.x + plot.width * first).toFixed(1)}" y="${(plot.y + offset).toFixed(1)}" width="${(plot.width * (last - first)).toFixed(1)}" height="${thick.toFixed(1)}" fill="${color}"/>`
        : `<rect x="${(plot.x + offset).toFixed(1)}" y="${(plot.y + plot.height * (1 - last)).toFixed(1)}" width="${thick.toFixed(1)}" height="${(plot.height * (last - first)).toFixed(1)}" fill="${color}"/>`
    }).join('')
  }).join('')
  const every = Math.max(1, Math.ceil(count / (flat ? plot.height / 14 : plot.width / 44)))
  const labels = chart.categories.map((category, position) => position % every ? '' : flat
    ? svgText(plot.x - 6, plot.y + slot * (position + 0.5) + 4, 11, short(category, 9), ' text-anchor="end"', ink) : svgText(xOf(position), plot.y + plot.height + 16, 11, short(category, Math.max(4, Math.floor(slot * every / 6))), ' text-anchor="middle"', ink)).join('')
  const figure = (value: number): string => style.stacked === 'percent' ? `${Math.round(value * 100)}%` : new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 }).format(value)
  const scale = [low, low + span / 2, high].map((value, step) => flat
    ? svgText(plot.x + plot.width * step / 2, plot.y + plot.height + 16, 11, figure(value), ' text-anchor="middle"', ink)
    : `<path d="M${plot.x} ${up(value).toFixed(1)}H${plot.x + plot.width}" stroke="${SVG_LINE}" stroke-opacity="0.4"/>${svgText(plot.x - 6, up(value) + 4, 11, figure(value), ' text-anchor="end"', ink)}`).join('')
  const names = legend ? series.map((item, index) => `<rect x="${plot.x + index * plot.width / series.length}" y="${box.y + box.height - 18}" width="10" height="10" fill="${colorOf(index)}"/>${svgText(plot.x + index * plot.width / series.length + 14, box.y + box.height - 9, 11, short(item.name, Math.max(4, Math.floor(plot.width / series.length / 7))), '', ink)}`).join('') : ''
  return `${scale}${marks}<path d="M${plot.x} ${plot.y}V${plot.y + plot.height}H${plot.x + plot.width}" fill="none" stroke="${SVG_LINE}"/>${labels}${names}`
}

/** The marks of one chart inside a box, for a larger drawing. */
export const slideChartMarks = (chart: SlideChart, box: Box, ink = SVG_INK): string => {
  const head = chart.title ? 24 : 0
  const title = head ? svgText(box.x + box.width / 2, box.y + 18, 14, chart.title, ' font-weight="700" text-anchor="middle"', ink) : ''
  const body = { ...box, y: box.y + head, height: box.height - head }
  return title + (chart.kind === 'pie' ? pieMarks(chart, body, ink) : xyMarks(chart, body, ink))
}
/** One chart as a self-contained, script-free and style-free SVG. */
export const renderSlideChartSvg = (chart: SlideChart, { width = 720, height = 400, label = '' }: { width?: number; height?: number; label?: string } = {}): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeOfficeXml(label || chart.title || 'Chart')}">${slideChartMarks(chart, { x: 0, y: 0, width, height })}</svg>`
