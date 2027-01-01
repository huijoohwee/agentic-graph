import { readPart, type OfficeFile } from '../office/officeParts.js'
import { attribute, descendants, elements, first, textOf, type XmlElement } from '../office/xmlTree.js'
import { CHART_LIMITS, type SlideChart, type SlideChartSeries, type SlideChartStyle } from './slideChart.js'

/** `chart` is null for a kind this model cannot draw; `table` always has the figures, so none are lost. */
export type ReadChart = { chart: SlideChart | null; table: { columns: string[]; rows: string[][] }; notes: string[] }

const number = (value: string): number => Number(Number(value).toPrecision(12))
/** A spreadsheet date number as year-month-day. */
const serialDate = (value: number): string => new Date(Math.round((value - 25_569) * 86_400_000)).toISOString().slice(0, 10)
const points = (source: XmlElement | undefined): string[] => {
  const cache = descendants(source, 'c:strCache', 'c:numCache', 'c:strLit', 'c:numLit')[0] ?? descendants(source, 'c:lvl')[0]
  if (!cache) return []
  const dated = /[yd]/i.test(textOf(first(cache, 'c:formatCode')).replace(/"[^"]*"|\[[^\]]*\]/g, '')), out: string[] = []
  for (const point of elements(cache, 'c:pt')) {
    const value = textOf(first(point, 'c:v'))
    out[Number(attribute(point, 'idx'))] = dated && Number.isFinite(Number(value)) ? serialDate(Number(value)) : value
  }
  return Array.from({ length: Math.min(10_000, Math.max(out.length, Number(attribute(first(cache, 'c:ptCount'), 'val')) || 0)) }, (_, at) => out[at] ?? '')
}
const titleOf = (owner: XmlElement | undefined): string => {
  const title = first(owner, 'c:title')
  return (descendants(title, 'a:t').map(textOf).join('') || points(title)[0] || '').replace(/\s+/g, ' ').trim()
}

export const readPresentationChart = (file: OfficeFile, part: string): ReadChart => {
  const chartRoot = first(readPart(file, part), 'c:chart'), plot = first(chartRoot, 'c:plotArea'), notes: string[] = []
  const groups = elements(plot).filter(group => /Chart$/.test(group.name)), kinds = groups.map(group => group.name.slice(2).replace(/3D(?=Chart)/, '').replace(/Chart$/, ''))
  let categories: string[] = [], sameAcross = true
  const series: Array<SlideChartSeries & { gaps: boolean }> = []
  groups.forEach((group, at) => {
    for (const item of elements(group, 'c:ser')) {
      const across = points(first(item, 'c:cat') ?? first(item, 'c:xVal')), raw = points(first(item, 'c:val') ?? first(item, 'c:yVal'))
      if (across.length > categories.length) categories = across
      if (kinds[at] === 'scatter' && series.length > 0 && across.join('\n') !== categories.join('\n')) sameAcross = false
      while (raw.length > 0 && raw.at(-1) === '') raw.pop()
      series.push({ name: points(first(item, 'c:tx'))[0] || textOf(first(item, 'c:tx', 'c:v')) || `Series ${series.length + 1}`, type: kinds[at] === 'bar' ? 'bar' : 'line', values: raw.map(value => Number.isFinite(Number(value)) ? number(value) : 0), gaps: raw.includes('') })
    }
  })
  const longest = Math.max(0, ...series.map(item => item.values.length))
  categories = Array.from({ length: Math.max(categories.length, longest) }, (_, at) => (categories[at] ?? '').replace(/\s+/g, ' ').trim() || String(at + 1))
  const axes = elements(plot), category = axes.find(axis => /^c:(?:cat|date)Ax$/.test(axis.name)) ?? axes.find(axis => axis.name === 'c:valAx'), values = axes.filter(axis => axis.name === 'c:valAx')
  const value = kinds.includes('scatter') ? values[1] : values[0]
  const bound = (name: string): number | null => { const text = attribute(first(value, 'c:scaling', name), 'val'); return text === undefined ? null : Number(text) }
  const grouping = groups.map(group => attribute(first(group, 'c:grouping'), 'val') ?? '')
  const style: SlideChartStyle = {}, title = titleOf(chartRoot)
  const table = { columns: [titleOf(category) || 'Category', ...series.map(item => item.name)], rows: categories.map((name, at) => [name, ...series.map(item => item.values[at] === undefined ? '' : String(item.values[at]))]) }
  if (series.some(item => item.gaps)) notes.push('empty chart figure (shown as 0)')
  const fits = longest > 0 && categories.length <= CHART_LIMITS.categories && series.length <= CHART_LIMITS.series
  const pie = kinds.length === 1 && /^(?:pie|doughnut|ofPie)$/.test(kinds[0]!)
  if (!fits || !pie && !kinds.every(kind => /^(?:bar|line|area|scatter)$/.test(kind)) || !sameAcross || pie && (series[0]!.values.some(item => item < 0) || !series[0]!.values.some(item => item > 0))) return { chart: null, table, notes }
  const clean = series.map(({ gaps: _, ...item }) => item)
  if (pie) {
    if (kinds[0] === 'doughnut') style.ring = true
    if (clean.length > 1) notes.push('further ring of a doughnut chart')
    return { chart: { kind: 'pie', ...(style.ring ? { style } : {}), title, horizontal: false, xTitle: '', yTitle: '', yMin: null, yMax: null, categories, series: [{ ...clean[0]!, type: 'bar', values: categories.map((_, at) => clean[0]!.values[at] ?? 0) }] }, table, notes }
  }
  const horizontal = groups.some(group => attribute(first(group, 'c:barDir'), 'val') === 'bar')
  if (kinds.every(kind => kind === 'scatter')) { if (categories.every(name => Number.isFinite(Number(name)))) style.scatter = true }
  else if (kinds.every(kind => kind === 'area') && !horizontal) style.area = true
  if (!style.scatter && series.length > 1 && grouping.some(name => name === 'percentStacked')) style.stacked = 'percent'
  else if (!style.scatter && series.length > 1 && grouping.some(name => name === 'stacked')) style.stacked = 'sum'
  if (!style.scatter && values.length > 1) notes.push('second value axis of a chart')
  const yMin = bound('c:min'), yMax = bound('c:max'), ranged = yMin !== null && yMax !== null && yMin < yMax
  return { chart: { kind: 'xy', ...(Object.keys(style).length > 0 ? { style } : {}), title, horizontal, xTitle: titleOf(category), yTitle: titleOf(value), yMin: ranged ? yMin : null, yMax: ranged ? yMax : null, categories, series: clean }, table, notes }
}
