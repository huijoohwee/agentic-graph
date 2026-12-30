import { readMermaidDiagramDeclaration } from '../markdown/mermaidInput.js'

export type SlideChartSeries = { name: string; type: 'bar' | 'line'; values: number[] }
export type SlideChart = {
  kind: 'xy' | 'pie'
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

/** Read the bar, line and pie charts the on-screen viewer already draws. Anything unclear returns null and stays text. */
export const parseSlideChart = (code: string): SlideChart | null => {
  const declaration = readMermaidDiagramDeclaration(code)
  if (!declaration || (declaration.kind !== 'pie' && declaration.kind !== 'xychart')) return null
  const lines = code.split('\n').slice(declaration.lineIndex + 1).map(line => line.trim()).filter(line => line && !line.startsWith('%%'))
  const header = declaration.line.replace(/\s+/g, ' ')
  return declaration.kind === 'pie' ? readPie(header, lines) : readXy(header, lines)
}

/** A text alternative that carries the figures, for readers who cannot see the chart. */
export const describeSlideChart = (chart: SlideChart): string => {
  const total = chart.kind === 'pie' ? chart.series[0]!.values.reduce((sum, value) => sum + value, 0) : 0
  const series = chart.series.map(item => `${item.name}: ${item.values.map((value, index) =>
    `${chart.categories[index]} ${value}${total ? ` (${Math.round(value / total * 100)}%)` : ''}`).join(', ')}`)
  const kind = chart.kind === 'pie' ? 'Pie chart' : chart.series.every(item => item.type === 'line') ? 'Line chart' : chart.series.some(item => item.type === 'line') ? 'Bar and line chart' : 'Bar chart'
  return `${kind}${chart.title ? `: ${chart.title}` : ''}. ${series.join('. ')}`.slice(0, 1_000)
}
