import assert from 'node:assert/strict'
import test from 'node:test'

import { strFromU8, unzipSync } from 'fflate'

import { parseSlideChart } from '../dist/presentation/index.js'
import { build, shownText } from './fixtures/presentation.mjs'

const fence = (...lines) => ['```mermaid', ...lines, '```']
const BAR = ['xychart-beta', 'title "Revenue & plan"', 'x-axis "Quarter" [2025, "Q2, late", Q3]', 'y-axis "USD k" 0 --> 120', 'bar "Actual" [42, 58.5, 71]', 'line "Plan" [40, 60, 70]']

test('bar, line and pie source becomes the same chart data the screen shows', () => {
  assert.deepEqual(parseSlideChart(BAR.join('\n')), {
    kind: 'xy', title: 'Revenue & plan', horizontal: false, xTitle: 'Quarter', yTitle: 'USD k', yMin: 0, yMax: 120, categories: ['2025', 'Q2, late', 'Q3'],
    series: [{ name: 'Actual', type: 'bar', values: [42, 58.5, 71] }, { name: 'Plan', type: 'line', values: [40, 60, 70] }],
  })
  assert.deepEqual(parseSlideChart('%% note\nxychart horizontal\nx-axis 0 --> 10\nbar [1, -2, +3]').categories, ['0', '5', '10'])
  assert.deepEqual(parseSlideChart('xychart\nline [1, 2]').categories, ['1', '2'])
  const pie = parseSlideChart('pie showData title Funds\n  "R&D" : 55\n  "Sales" : 45.5')
  assert.deepEqual([pie.kind, pie.title, pie.categories, pie.series[0].values], ['pie', 'Funds', ['R&D', 'Sales'], [55, 45.5]])
})

test('a chart that is not fully understood is refused, never guessed', () => {
  for (const source of [
    'xychart-beta\nbar [1, two]', 'xychart-beta\nx-axis [A]\nbar [1, 2]', 'xychart-beta\nx-axis [A, B]\nscatter [1, 2]', 'xychart-beta', 'pie\n"A" : -1', 'pie\n"A" : 0', 'pie\nA : 1',
    'xychart-beta\ny-axis 10 --> 1\nbar [1]', 'flowchart LR\nA-->B', '',
  ]) assert.equal(parseSlideChart(source), null, source)
})

test('a chart is exported as an editable chart with its own workbook and a text alternative', () => {
  const { files, slide, rels, codes } = build(['## Revenue', ...fence(...BAR)])
  assert.deepEqual(codes, [])
  assert.match(slide(1), /<p:graphicFrame>[\s\S]*<c:chart [^>]*r:id="rId2"\/>/)
  assert.match(slide(1), /descr="Bar and line chart: Revenue &amp; plan\. Actual: 2025 42, Q2, late 58\.5, Q3 71\. Plan: 2025 40/)
  assert.match(rels(1), /relationships\/chart" Target="\.\.\/charts\/chart1\.xml"/)
  const chart = files['ppt/charts/chart1.xml']
  assert.ok(chart.includes('<c:barChart>') && chart.includes('<c:lineChart>'))
  assert.match(chart, /<c:max val="120"\/><c:min val="0"\/>/)
  assert.ok(!shownText(slide(1)).some(text => text.includes('xychart')))
  const workbook = unzipSync(files['ppt/embeddings/Microsoft_Excel_Sheet1.xlsx'])
  const sheet = strFromU8(workbook['xl/worksheets/sheet1.xml'])
  assert.match(sheet, /<c r="A2" s="2" t="inlineStr"><is><t xml:space="preserve">2025<\/t>/, 'a year stays a label')
  assert.match(sheet, /<c r="B3" s="\d+" t="n"><v>58\.5<\/v>/)
  assert.match(strFromU8(workbook['xl/workbook.xml']), /<sheet name="Chart data"/)
  assert.ok(chart.includes("'Chart data'!$B$2:$B$4"))
})

test('bars start at zero unless the source states a range or goes below it', () => {
  const minimum = lines => /<c:min val="([^"]+)"/.exec(build(['## A', ...fence('xychart-beta', ...lines)]).files['ppt/charts/chart1.xml'])?.[1]
  assert.equal(minimum(['bar [90, 95]']), '0')
  assert.equal(minimum(['y-axis 80 --> 100', 'bar [90, 95]']), '80')
  assert.equal(minimum(['bar [-5, 95]']), undefined)
  assert.equal(minimum(['line [90, 95]']), undefined)
})

test('values grow up or to the right, and categories read from the left or the top', () => {
  const axes = lines => {
    const chart = build(['## A', ...fence(...lines)]).files['ppt/charts/chart1.xml']
    const read = axis => ['orientation', 'axPos', 'crosses'].map(name => new RegExp(`<c:${name} val="([^"]+)"`).exec(new RegExp(`<c:${axis}>[\\s\\S]*</c:${axis}>`).exec(chart)[0])[1])
    return { bars: /<c:barDir val="([^"]+)"/.exec(chart)?.[1], category: read('catAx'), value: read('valAx') }
  }
  const upright = { category: ['minMax', 'b', 'autoZero'], value: ['minMax', 'l', 'autoZero'] }
  for (const range of [[], ['y-axis 0 --> 120']]) {
    assert.deepEqual(axes(['xychart-beta', ...range, 'bar [42, 71]']), { bars: 'col', ...upright })
    assert.deepEqual(axes(['xychart-beta', ...range, 'line [42, 71]']), { bars: undefined, ...upright })
    // Sideways bars list the first category at the top, which is a reversed axis; the value axis then crosses at the bottom.
    assert.deepEqual(axes(['xychart-beta horizontal', ...range, 'bar [42, 71]']), { bars: 'bar', category: ['maxMin', 'l', 'autoZero'], value: ['minMax', 'b', 'max'] })
  }
})

test('a chart or diagram that cannot be exported keeps its source text and is reported', () => {
  const chart = build(['## A', ...fence('xychart-beta', 'bar [1, two]')])
  assert.deepEqual(chart.codes, ['chart_as_text'])
  assert.ok(shownText(chart.slide(1)).includes('bar [1, two]'))
  const diagram = build(['## A', ...fence('flowchart LR', 'A-->B')])
  assert.deepEqual(diagram.codes, ['diagram_as_text'])
  assert.ok(shownText(diagram.slide(1)).includes('A-->B'))
})
