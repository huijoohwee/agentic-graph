import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import { buildWorkbookBytes } from '../office/markdownSpreadsheetArtifact.js'
import { XML_HEADER } from '../office/officePackage.js'
import { fillXml } from './pptxLayouts.js'
import type { SlideChart, SlideChartSeries } from './slideChart.js'

const CHART_NS = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const CATEGORY_AXIS = 111_111_111, VALUE_AXIS = 222_222_222
const SHEET = 'Chart data'

const columnName = (index: number): string => String.fromCharCode(65 + index)
const accent = (index: number): string => `accent${index % 6 + 1}`
const textProperties = (size: number, color = 'tx2', bold = false): string =>
  `<a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size * 100}" b="${bold ? 1 : 0}">${fillXml(color)}</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p>`
const titleXml = (text: string, size: number, vertical = false): string => text
  ? `<c:title><c:tx><c:rich><a:bodyPr${vertical ? ' rot="-5400000" vert="horz"' : ''}/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size * 100}" b="${size > 12 ? 1 : 0}">${fillXml(size > 12 ? 'tx1' : 'tx2')}</a:defRPr></a:pPr><a:r><a:rPr lang="en-US" sz="${size * 100}" b="${size > 12 ? 1 : 0}">${fillXml(size > 12 ? 'tx1' : 'tx2')}</a:rPr><a:t>${escapeOfficeXml(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
  : ''

const seriesXml = (chart: SlideChart, series: SlideChartSeries, index: number, labels: boolean): string => {
  const last = chart.categories.length + 1, column = columnName(index + 1), { style = {} } = chart
  const reference = (range: string): string => `<c:f>'${SHEET}'!${range}</c:f>`
  const name = `<c:tx><c:strRef>${reference(`$${column}$1`)}<c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeOfficeXml(series.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
  const categories = `<c:cat><c:strRef>${reference(`$A$2:$A$${last}`)}<c:strCache><c:ptCount val="${chart.categories.length}"/>${chart.categories.map((category, at) => `<c:pt idx="${at}"><c:v>${escapeOfficeXml(category)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat>`
  const values = `<c:val><c:numRef>${reference(`$${column}$2:$${column}$${last}`)}<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${chart.categories.length}"/>${series.values.map((value, at) => `<c:pt idx="${at}"><c:v>${value}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val>`
  const head = `<c:idx val="${index}"/><c:order val="${index}"/>${name}`
  const labelXml = (position: string, percent = false): string => labels
    ? `<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr>${textProperties(12, 'tx1')}</c:txPr>${position ? `<c:dLblPos val="${position}"/>` : ''}<c:showLegendKey val="0"/><c:showVal val="${percent ? 0 : 1}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="${percent ? 1 : 0}"/><c:showBubbleSize val="0"/></c:dLbls>` : ''
  if (chart.kind === 'pie') {
    const points = chart.categories.map((_, at) => `<c:dPt><c:idx val="${at}"/><c:bubble3D val="0"/><c:spPr>${fillXml(accent(at))}<a:ln w="19050">${fillXml('bg1')}</a:ln></c:spPr></c:dPt>`).join('')
    return `<c:ser>${head}${points}${labelXml(style.ring ? '' : 'outEnd', true)}${categories}${values}</c:ser>`
  }
  const color = fillXml(accent(index))
  if (style.scatter) {
    const across = `<c:xVal><c:numRef>${reference(`$A$2:$A$${last}`)}<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${chart.categories.length}"/>${chart.categories.map((category, at) => `<c:pt idx="${at}"><c:v>${Number(category)}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:xVal>`
    return `<c:ser>${head}<c:spPr><a:ln w="28575"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="8"/><c:spPr>${color}<a:ln>${color}</a:ln></c:spPr></c:marker>${across}${values.replace(/c:val>/g, 'c:yVal>')}<c:smooth val="0"/></c:ser>`
  }
  if (style.area) return `<c:ser>${head}<c:spPr><a:solidFill><a:schemeClr val="${accent(index)}">${style.stacked ? '' : '<a:alpha val="60000"/>'}</a:schemeClr></a:solidFill><a:ln w="19050">${color}</a:ln></c:spPr>${categories}${values}</c:ser>`
  return series.type === 'line'
    ? `<c:ser>${head}<c:spPr><a:ln w="28575" cap="rnd">${color}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${color}<a:ln>${color}</a:ln></c:spPr></c:marker>${labelXml('t')}${categories}${values}<c:smooth val="0"/></c:ser>`
    : `<c:ser>${head}<c:spPr>${color}</c:spPr><c:invertIfNegative val="0"/>${labelXml('outEnd')}${categories}${values}</c:ser>`
}

const axesXml = (chart: SlideChart): string => {
  const { style = {} } = chart
  const line = `<c:spPr><a:ln w="9525">${fillXml('tx2')}</a:ln></c:spPr><c:txPr>${textProperties(12)}</c:txPr>`
  // Bars start at zero unless the source states a range, so their lengths stay comparable.
  const bars = !style.scatter && (style.area || chart.series.some(series => series.type === 'bar')), values = chart.series.flatMap(series => series.values)
  const low = chart.yMin ?? (bars && values.every(value => value >= 0) ? 0 : null)
  const scaling = `<c:scaling><c:orientation val="minMax"/>${chart.yMax === null ? '' : `<c:max val="${chart.yMax}"/>`}${low === null ? '' : `<c:min val="${low}"/>`}</c:scaling>`
  const flat = chart.horizontal, percent = style.stacked === 'percent'
  const axis = (id: number, other: number, position: string, title: string, gridlines: string, scale: string, crosses: string): string =>
    `<c:valAx><c:axId val="${id}"/>${scale}<c:delete val="0"/><c:axPos val="${position}"/>${gridlines}${title}<c:numFmt formatCode="${percent ? '0%' : 'General'}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${line}<c:crossAx val="${other}"/><c:crosses val="${crosses}"/><c:crossBetween val="${style.scatter || style.area ? 'midCat' : 'between'}"/></c:valAx>`
  const gridlines = `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:schemeClr val="tx2"><a:alpha val="25000"/></a:schemeClr></a:solidFill></a:ln></c:spPr></c:majorGridlines>`
  const valueAxisXml = axis(VALUE_AXIS, CATEGORY_AXIS, flat ? 'b' : 'l', titleXml(chart.yTitle, 12, !flat), gridlines, percent ? '<c:scaling><c:orientation val="minMax"/></c:scaling>' : scaling, flat ? 'max' : 'autoZero')
  if (style.scatter) return axis(CATEGORY_AXIS, VALUE_AXIS, 'b', titleXml(chart.xTitle, 12), '', '<c:scaling><c:orientation val="minMax"/></c:scaling>', 'autoZero') + valueAxisXml
  return `<c:catAx><c:axId val="${CATEGORY_AXIS}"/><c:scaling><c:orientation val="${flat ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? 'l' : 'b'}"/>${titleXml(chart.xTitle, 12, flat)}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${line}<c:crossAx val="${VALUE_AXIS}"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
    + valueAxisXml
}

/** Build an editable chart. The embedded workbook holds the figures; `workbookId` is its relationship id. */
export const buildChartXml = (chart: SlideChart, workbookId: string): string => {
  const { style = {} } = chart
  const drawn = chart.horizontal ? chart.series.map(series => ({ ...series, type: 'bar' as const })) : chart.series
  const labels = chart.kind === 'pie' || (drawn.length === 1 && chart.categories.length <= 12)
  const model = { ...chart, series: drawn }
  const plot = (type: 'bar' | 'line'): string => {
    const series = drawn.map((item, index) => style.area || style.scatter || item.type === type ? seriesXml(model, item, index, labels) : '').join('')
    if (!series) return ''
    const axes = `<c:axId val="${CATEGORY_AXIS}"/><c:axId val="${VALUE_AXIS}"/>`
    const stacked = style.stacked === 'percent' ? 'percentStacked' : style.stacked ? 'stacked' : ''
    if (style.scatter) return `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series}${axes}</c:scatterChart>`
    if (style.area) return `<c:areaChart><c:grouping val="${stacked || 'standard'}"/><c:varyColors val="0"/>${series}${axes}</c:areaChart>`
    return type === 'bar'
      ? `<c:barChart><c:barDir val="${chart.horizontal ? 'bar' : 'col'}"/><c:grouping val="${stacked || 'clustered'}"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/>${stacked ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`
      : `<c:lineChart><c:grouping val="${drawn.every(item => item.type === 'line') && stacked || 'standard'}"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`
  }
  const plots = chart.kind === 'pie'
    ? `<c:${style.ring ? 'doughnut' : 'pie'}Chart><c:varyColors val="1"/>${seriesXml(chart, chart.series[0]!, 0, true)}<c:firstSliceAng val="0"/>${style.ring ? '<c:holeSize val="60"/>' : ''}</c:${style.ring ? 'doughnut' : 'pie'}Chart>`
    : `${plot('bar')}${style.area || style.scatter ? '' : plot('line')}${axesXml(model)}`
  const legend = chart.kind === 'pie' || drawn.length > 1
    ? `<c:legend><c:legendPos val="${chart.kind === 'pie' ? 'r' : 'b'}"/><c:overlay val="0"/><c:txPr>${textProperties(12, 'tx1')}</c:txPr></c:legend>` : ''
  return `${XML_HEADER}<c:chartSpace ${CHART_NS}><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart>${titleXml(chart.title, 14)}<c:autoTitleDeleted val="${chart.title ? 0 : 1}"/><c:plotArea><c:layout/>${plots}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:txPr>${textProperties(12)}</c:txPr><c:externalData r:id="${workbookId}"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`
}

/** The workbook PowerPoint opens for "Edit data": categories in column A, one series per further column. */
export const buildChartWorkbook = (chart: SlideChart): Uint8Array<ArrayBuffer> => buildWorkbookBytes({
  columns: [chart.xTitle || 'Category', ...chart.series.map(series => series.name)],
  rows: chart.categories.map((category, at) => [category, ...chart.series.map(series => series.values[at] === undefined ? '' : String(series.values[at]))]),
  alignments: [],
}, SHEET, { textColumns: chart.style?.scatter ? [] : [0] })
