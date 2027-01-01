import { readMermaidDiagramDeclaration } from '../markdown/mermaidInput.js'

export type SlideChartSeries = { name: string; type: 'bar' | 'line'; values: number[] }
/** How the same figures are drawn: bars on top of each other, filled lines, a ring, or points on two number axes. */
export type SlideChartStyle = { stacked?: 'sum' | 'percent'; area?: boolean; ring?: boolean; scatter?: boolean }
export type SlideChart = {
  kind: 'xy' | 'pie'
  style?: SlideChartStyle
  title: string
  horizontal: boolean
  xTitle: string
  yTitle: string
  yMin: number | null
  yMax: number | null
  categories: string[]
  series: SlideChartSeries[]
}

export const CHART_LIMITS = Object.freeze({ categories: 100, series: 12 })
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)'
const NAME = '(?:"([^"]*)"|([^\\s"[\\]]+))'

const splitList = (value: string): string[] | null => {
  const items: string[] = []
  const pattern = /\s*(?:"([^"]*)"|([^",[\]]*))\s*(,|$)/y
  while (pattern.lastIndex < value.length || items.length === 0) {
    const match = pattern.exec(value)
    if (!match) return null
    items.push((match[1] ?? match[2] ?? '').trim())
    if (!match[3]) break
  }
  return items.some(item => !item) ? null : items
}

const readPie = (header: string, lines: readonly string[]): SlideChart | null => {
  const start = /^pie(?:\s+showData)?(?:\s+title\s+(.+))?$/i.exec(header)
  if (!start) return null
  let title = (start[1] ?? '').trim()
  const categories: string[] = [], values: number[] = []
  for (const line of lines) {
    const named = /^title\s+(.+)$/i.exec(line), slice = /^"([^"]+)"\s*:\s*(\d+(?:\.\d+)?)$/.exec(line)
    if (named) title = named[1]!.trim()
    else if (slice) {
      categories.push(slice[1]!.trim())
      values.push(Number(slice[2]))
    } else if (!/^(?:showData|acc(?:Title|Descr)\s*:.*)$/i.test(line)) return null
  }
  if (categories.length === 0 || categories.length > CHART_LIMITS.categories || !values.some(value => value > 0)) return null
  return { kind: 'pie', title, horizontal: false, xTitle: '', yTitle: '', yMin: null, yMax: null, categories, series: [{ name: title || 'Share', type: 'bar', values }] }
}

const readXy = (header: string, lines: readonly string[]): SlideChart | null => {
  const start = /^xychart(?:-beta)?(?:\s+(horizontal|vertical))?$/i.exec(header)
  if (!start) return null
  const chart: SlideChart = { kind: 'xy', title: '', horizontal: start[1]?.toLowerCase() === 'horizontal', xTitle: '', yTitle: '', yMin: null, yMax: null, categories: [], series: [] }
  let range: [number, number] | null = null
  for (const line of lines) {
    const title = /^title\s+(?:"([^"]*)"|(.+))$/i.exec(line)
    const axis = new RegExp(`^(x|y)-axis(?:\\s+${NAME})?(?:\\s+(?:\\[(.*)\\]|(${NUMBER})\\s*-->\\s*(${NUMBER})))?$`, 'i').exec(line)
    const plot = new RegExp(`^(bar|line)(?:\\s+${NAME})?\\s*\\[(.*)\\]$`, 'i').exec(line)
    if (title) chart.title = (title[1] ?? title[2] ?? '').trim()
    else if (axis) {
      const name = (axis[2] ?? axis[3] ?? '').trim(), horizontalAxis = axis[1]!.toLowerCase() === 'x'
      if (horizontalAxis) chart.xTitle = name
      else chart.yTitle = name
      const list = axis[4] === undefined ? null : splitList(axis[4])
      if (axis[4] !== undefined && (!list || !horizontalAxis)) return null
      if (list) chart.categories = list
      if (axis[5] !== undefined) {
        const bounds: [number, number] = [Number(axis[5]), Number(axis[6])]
        if (bounds[0] >= bounds[1]) return null
        if (horizontalAxis) range = bounds
        else [chart.yMin, chart.yMax] = bounds
      }
    } else if (plot) {
      const values = splitList(plot[4]!)
      if (!values || !values.every(value => new RegExp(`^${NUMBER}$`).test(value))) return null
      chart.series.push({ name: (plot[2] ?? plot[3] ?? '').trim(), type: plot[1]!.toLowerCase() as 'bar' | 'line', values: values.map(Number) })
    } else if (!/^acc(?:Title|Descr)\s*:/i.test(line)) return null
  }
  const points = Math.max(0, ...chart.series.map(series => series.values.length))
  if (points === 0 || chart.series.length > CHART_LIMITS.series) return null
  if (chart.categories.length === 0) {
    const [low, high] = range ?? [1, points]
    chart.categories = Array.from({ length: points }, (_, index) => String(Number((points === 1 ? low : low + (high - low) * index / (points - 1)).toFixed(4))))
  }
  if (points > chart.categories.length || chart.categories.length > CHART_LIMITS.categories) return null
  const unnamed = chart.series.length === 1 ? chart.yTitle || chart.title || 'Value' : ''
  chart.series.forEach((series, index) => { series.name ||= unnamed || `Series ${index + 1}` })
  return chart
}

const STYLE = /^\s*%%\s*chart\s*:\s*([a-z %]+?)\s*$/im
/**
 * Read `%% chart: stacked area`. It is a comment to Mermaid, so other viewers still draw the same figures as plain bars,
 * lines or a pie. A style that does not fit the figures is ignored.
 */
const readStyle = (code: string, chart: SlideChart): SlideChart => {
  const words = new Set((STYLE.exec(code)?.[1] ?? '').toLowerCase().split(/\s+/))
  const style: SlideChartStyle = {}
  if (chart.kind === 'pie') { if (words.has('doughnut') || words.has('ring')) style.ring = true }
  else if (words.has('scatter')) { if (!chart.horizontal && chart.categories.every(category => category.trim() !== '' && Number.isFinite(Number(category)))) style.scatter = true }
  else {
    if (words.has('area') && !chart.horizontal) style.area = true
    if (words.has('percent')) style.stacked = 'percent'
    else if (words.has('stacked')) style.stacked = 'sum'
    if (style.stacked && chart.series.length < 2) delete style.stacked
  }
  return Object.keys(style).length > 0 ? { ...chart, style } : chart
}

/** Read the bar, line and pie charts the on-screen viewer already draws. Anything unclear returns null and stays text. */
export const parseSlideChart = (code: string): SlideChart | null => {
  const declaration = readMermaidDiagramDeclaration(code)
  if (!declaration || (declaration.kind !== 'pie' && declaration.kind !== 'xychart')) return null
  const lines = code.split('\n').slice(declaration.lineIndex + 1).map(line => line.trim()).filter(line => line && !line.startsWith('%%'))
  const header = declaration.line.replace(/\s+/g, ' ')
  const chart = declaration.kind === 'pie' ? readPie(header, lines) : readXy(header, lines)
  return chart && readStyle(code, chart)
}

/** A text alternative that carries the figures, for readers who cannot see the chart. */
export const describeSlideChart = (chart: SlideChart): string => {
  const total = chart.kind === 'pie' ? chart.series[0]!.values.reduce((sum, value) => sum + value, 0) : 0
  const series = chart.series.map(item => `${item.name}: ${item.values.map((value, index) =>
    `${chart.categories[index]} ${value}${total ? ` (${Math.round(value / total * 100)}%)` : ''}`).join(', ')}`)
  const { style = {} } = chart
  const kind = style.ring ? 'Doughnut chart' : style.scatter ? 'Scatter chart' : style.area ? `${style.stacked ? 'Stacked area' : 'Area'} chart` : style.stacked && chart.series.every(item => item.type === 'bar') ? `${style.stacked === 'percent' ? '100% stacked' : 'Stacked'} bar chart`
    : chart.kind === 'pie' ? 'Pie chart' : chart.series.every(item => item.type === 'line') ? 'Line chart' : chart.series.some(item => item.type === 'line') ? 'Bar and line chart' : 'Bar chart'
  return `${kind}${chart.title ? `: ${chart.title}` : ''}. ${series.join('. ')}`.slice(0, 1_000)
}

const quote = (value: string): string => `"${value.replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim()}"`
/** Write a chart back as the fence `parseSlideChart` reads. */
export const slideChartFence = (chart: SlideChart): string => {
  const { style = {} } = chart, words = [style.stacked === 'percent' ? 'percent' : style.stacked ? 'stacked' : '', style.area ? 'area' : '', style.ring ? 'doughnut' : '', style.scatter ? 'scatter' : ''].filter(Boolean)
  const note = words.length > 0 ? [`%% chart: ${words.join(' ')}`] : []
  if (chart.kind === 'pie') return ['```mermaid', `pie${chart.title ? ` title ${chart.title.replace(/[\r\n]+/g, ' ')}` : ''}`, ...note, ...chart.categories.map((category, at) => `  ${quote(category)} : ${Math.max(0, chart.series[0]?.values[at] ?? 0)}`), '```'].join('\n')
  const range = chart.yMin !== null && chart.yMax !== null ? ` ${chart.yMin} --> ${chart.yMax}` : ''
  return ['```mermaid', `xychart-beta${chart.horizontal ? ' horizontal' : ''}`, ...note, ...(chart.title ? [`  title ${quote(chart.title)}`] : []),
    `  x-axis${chart.xTitle ? ` ${quote(chart.xTitle)}` : ''} [${chart.categories.map(quote).join(', ')}]`, ...(chart.yTitle || range ? [`  y-axis${chart.yTitle ? ` ${quote(chart.yTitle)}` : ''}${range}`] : []),
    ...chart.series.map(series => `  ${series.type} ${quote(series.name)} [${series.values.join(', ')}]`), '```'].join('\n')
}
