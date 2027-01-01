import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'

import {
  buildPresentationArtifactFromMarkdown, buildSlideDeckSpec, checkPresentation, duplicateSlide, editSlides, openPresentation, parseSlideChart, readPresentation, readSlideBodies, removeSlides, renderSlideChartSvg, renderSlideDeckSvg,
  reorderSlides, savePresentation, setSlideHidden, setSlideNotes, setSlideTransition, slideChartFence,
} from '../dist/presentation/index.js'
import { splitSlideSource } from '../dist/presentation/slideSource.js'
import { build, png } from './fixtures/presentation.mjs'

const CHART = (style, lines = ['bar "A" [1, 2]', 'bar "B" [3, 4]']) => ['```mermaid', 'xychart-beta', ...(style ? [`%% chart: ${style}`] : []), 'x-axis [10, 20]', ...lines, '```'].join('\n')
const titles = markdown => splitSlideSource(markdown).slides.map(slide => /^#+ (.*)/m.exec(slide.text)?.[1])
const reopen = file => openPresentation(savePresentation(file))

test('chart styles reach the file, the preview and the source again', () => {
  const plot = style => build(`# A\n\n${CHART(style)}`).files['ppt/charts/chart1.xml']
  assert.match(plot('stacked'), /<c:grouping val="stacked"\/>[\s\S]*<c:overlap val="100"\/>/)
  assert.match(plot('percent'), /<c:grouping val="percentStacked"\/>[\s\S]*formatCode="0%"/)
  assert.match(plot('stacked area'), /<c:areaChart><c:grouping val="stacked"\/>/)
  assert.match(plot('scatter'), /<c:scatterChart>[\s\S]*<c:xVal>[\s\S]*<c:v>10<\/c:v>[\s\S]*<c:yVal>/)
  assert.ok(!/<c:catAx>/.test(plot('scatter')), 'a scatter chart has two number axes')
  const ring = build('# A\n\n```mermaid\npie title Share\n%% chart: doughnut\n"A" : 3\n"B" : 1\n```').files['ppt/charts/chart1.xml']
  assert.match(ring, /<c:doughnutChart>[\s\S]*<c:holeSize val="60"\/>/)
  assert.ok(!/<c:dLblPos/.test(ring), 'PowerPoint repairs a doughnut whose labels state a place')
  for (const style of ['', 'stacked', 'percent', 'area', 'stacked area', 'scatter']) {
    const chart = parseSlideChart(CHART(style).split('\n').slice(1, -1).join('\n')), again = parseSlideChart(slideChartFence(chart).split('\n').slice(1, -1).join('\n')), svg = renderSlideChartSvg(chart)
    assert.deepEqual(again, chart)
    assert.match(svg, /^<svg /)
    assert.doesNotMatch(svg, /NaN|undefined|<script|\bstyle=/)
  }
  assert.equal(parseSlideChart(CHART('scatter').replace('[10, 20]', '[a, b]').split('\n').slice(1, -1).join('\n')).style, undefined, 'a style that does not fit is ignored')
})

test('click steps use the effect they name', () => {
  const { slide, artifact } = build('---\ntransition: split\n---\n\n# A\n\n<v-clicks effect="wipe">\n\n- One\n- Two\n\n</v-clicks>\n\n<v-click effect="fade">Last</v-click>\n\n<v-click>Plain</v-click>'), xml = slide(1)
  assert.deepEqual([...xml.matchAll(/presetID="(\d+)" presetClass="entr" presetSubtype="(\d+)"/g)].map(match => `${match[1]}.${match[2]}`), ['22.8', '22.8', '10.0', '1.0'])
  assert.match(xml, /<p:split orient="vert" dir="out"\/>/)
  assert.deepEqual([...xml.matchAll(/<p:cTn id="(\d+)"/g)].map(match => Number(match[1])), [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((_, index) => index + 1), 'timing ids count up without gaps')
  assert.deepEqual(artifact.findings, [])
})

test('timed, hidden and styled slides reach the file', () => {
  const { slide, files, rels } = build('# A\n\n---\nadvance: 2.5\nhidden: true\n---\n\n# B\n\n| A | B |\n| --- | --- |\n| **x** | [y](https://example.com) |')
  assert.match(slide(2), /<p:sld [^>]*show="0"/)
  assert.match(slide(2), /<p:transition spd="fast" advTm="2500"><\/p:transition>/)
  assert.match(files['docProps/app.xml'], /<HiddenSlides>1</)
  assert.match(slide(2), /b="1"[^>]*>[\s\S]*?<a:t>x<\/a:t>[\s\S]*<a:hlinkClick r:id="rId\d+"\/>[\s\S]*<a:t>y<\/a:t>/)
  assert.match(rels(2), /https:\/\/example\.com/)
})

test('previews show real pictures and the slide background', () => {
  const deck = buildSlideDeckSpec('---\nbackground: "#14213d"\n---\n\n# A\n\n![One](a.png)'), svg = renderSlideDeckSvg(deck, 0, { assets: { 'a.png': png(40, 20) } })
  assert.match(svg, /href="data:image\/png;base64,/)
  assert.match(svg, /fill="rgb\(20, 33, 61\)"/)
  assert.match(svg, /<text [^>]*fill="white"/)
})

test('slides in an open file can be copied, moved, hidden, annotated and removed', () => {
  const source = `# One\n\n${CHART()}\n\n<!-- notes: first -->\n\n---\n\n# Two\n\n---\n\n# Three`, file = openPresentation(buildPresentationArtifactFromMarkdown({ markdown: source }).bytes)
  const names = open => readPresentation(open).deck.slides.map(slide => slide.title)
  assert.equal(duplicateSlide(file, 1), 2)
  setSlideNotes(file, 2, 'copy\nonly')
  setSlideNotes(file, 4, 'new page')
  setSlideHidden(file, 2, true)
  setSlideTransition(file, 3, 'wipe', 4)
  reorderSlides(file, [3, 1, 2, 4])
  const saved = reopen(file), { slides } = readPresentation(saved).deck
  assert.deepEqual(checkPresentation(saved), [])
  assert.deepEqual(names(saved), ['Two', 'One', 'One', 'Three'])
  assert.deepEqual(slides.map(slide => slide.speakerNotes), ['', 'first', 'copy\nonly', 'new page'])
  assert.deepEqual([slides[2].settings.hidden, slides[0].settings.transition, slides[0].settings.advance], [true, 'wipe', 4])
  assert.equal(Object.keys(saved.files).filter(path => /^ppt\/charts\/chart\d+\.xml$/.test(path)).length, 2, 'a copied chart has its own data')
  removeSlides(saved, [2, 3])
  const last = reopen(saved)
  assert.deepEqual(checkPresentation(last), [])
  assert.deepEqual(names(last), ['Two', 'Three'])
  assert.throws(() => removeSlides(last, [1, 2]), /at least one slide/)
  assert.throws(() => reorderSlides(last, [1, 1]), /each of the 2 slides once/)
  assert.throws(() => setSlideHidden(last, 9, true), /slide 9 does not exist/)
})

test('parts nobody edits keep their bytes', () => {
  const bytes = build('# One\n\nText\n\n---\n\n# Two').artifact.bytes, before = unzipSync(bytes), file = openPresentation(bytes)
  setSlideHidden(file, 2, true)
  const after = unzipSync(savePresentation(file))
  assert.deepEqual(Object.keys(before).filter(path => Buffer.compare(Buffer.from(before[path]), Buffer.from(after[path])) !== 0), ['ppt/slides/slide2.xml'])
})

test('the checker finds what makes PowerPoint repair a file', () => {
  const file = openPresentation(build('# One\n\n- <v-click>x</v-click>').artifact.bytes)
  file.files['ppt/slides/slide1.xml'] = new TextEncoder().encode(strFromU8(file.files['ppt/slides/slide1.xml']).replace(/spid="\d+"/, 'spid="77"').replace('</p:spTree>', '<p:pic><p:nvPicPr><p:cNvPr id="2" name="x"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId88"/></p:blipFill></p:pic></p:spTree>'))
  file.trees.delete('ppt/slides/slide1.xml')
  delete file.files['ppt/theme/theme1.xml']
  const found = checkPresentation(file).map(problem => problem.message).join('\n')
  for (const pattern of [/names shape 77/, /unknown relationship rId88/, /shape number 2 repeats/, /theme1\.xml, which is missing/]) assert.match(found, pattern)
})

const SOURCE = '---\ntitle: D\n---\n\n# A\n\nx `@comment:c1`\n\n---\ntransition: fade\n---\n\n# B\n\n<!-- notes: say | it -->\n\n```md\n---\n# not a slide\n```\n\n---\n\n# C\n\n<!-- appendix -->\n<!-- comment | id: c1 | text: hi -->\n<!-- /appendix -->\n'
test('source edits change one slide and keep the rest as written', () => {
  const moved = editSlides(SOURCE, { type: 'move', index: 0, to: 2 })
  const bodies = readSlideBodies(SOURCE)
  assert.equal(bodies.length, 3)
  bodies.forEach((markdown, index) => assert.equal(editSlides(SOURCE, { type: 'body', index, markdown }), SOURCE, 'writing a slide\'s own text back changes nothing'))
  assert.deepEqual(titles(moved), ['B', 'C', 'A'])
  assert.ok(moved.includes('transition: fade\n---\n\n# B') && moved.includes('```md\n---\n# not a slide\n```') && moved.trimEnd().endsWith('<!-- /appendix -->'))
  assert.equal(editSlides(moved, { type: 'move', index: 2, to: 0 }), SOURCE)
  assert.ok(!editSlides(SOURCE, { type: 'remove', index: 0 }).includes('comment'), 'a removed slide takes its comments along')
  const copy = editSlides(SOURCE, { type: 'duplicate', index: 0 })
  assert.deepEqual(titles(copy), ['A `@comment:c1`'.slice(0, 1), 'A', 'B', 'C'])
  assert.equal(copy.match(/@comment:c1/g).length, 1)
  assert.deepEqual(titles(editSlides(SOURCE, { type: 'insert', index: 1, markdown: '# New' })), ['A', 'New', 'B', 'C'])
})

test('picture data at the end of a deck stays there when slides move or go', () => {
  const source = '# A\n\n---\n\n# B\n\n![x][b.png]\n\n[b.png]: data:image/png;base64,AAAA\n'
  assert.equal(editSlides(source, { type: 'move', index: 1, to: 0 }), '# B\n\n![x][b.png]\n\n---\n\n# A\n\n[b.png]: data:image/png;base64,AAAA\n')
  assert.equal(editSlides(source, { type: 'order', order: [1, 0] }), editSlides(source, { type: 'move', index: 1, to: 0 }))
  assert.throws(() => editSlides(source, { type: 'order', order: [0, 0] }), /each of the 2 slides once/)
})

test('settings and notes edits touch only their lines', () => {
  const noted = editSlides(SOURCE, { type: 'notes', index: 1, notes: 'New\nwords -->' }), slide = splitSlideSource(noted).slides[1]
  assert.equal(slide.notes, 'New\nwords —')
  assert.equal(splitSlideSource(editSlides(noted, { type: 'notes', index: 1, notes: '' })).slides[1].notes, '')
  const body = editSlides(SOURCE, { type: 'body', index: 1, markdown: '# B2\n\nNew' })
  assert.deepEqual([splitSlideSource(body).slides[1].notes, titles(body)[1]], ['say | it', 'B2'])
  const hidden = editSlides(SOURCE, { type: 'settings', index: 0, values: { hidden: 'true', background: '#fff' } })
  assert.equal(splitSlideSource(hidden).slides[0].settings, "hidden: true\nbackground: '#fff'")
  assert.equal(editSlides(hidden, { type: 'settings', index: 0, values: { hidden: '', background: '' } }), SOURCE)
  assert.throws(() => editSlides(SOURCE, { type: 'settings', index: 0, values: { transition: 'spin' } }), /not a slide transition/)
  assert.throws(() => editSlides(SOURCE, { type: 'remove', index: 7 }), /Slide 8 does not exist/)
})

test('a document without breaks stays one until an edit needs them', () => {
  const plain = '# A\n\none\n\n## B\n\ntwo\n'
  assert.equal(editSlides(plain, { type: 'move', index: 1, to: 0 }), '## B\n\ntwo\n\n# A\n\none\n')
  const set = editSlides(plain, { type: 'settings', index: 1, values: { layout: 'center' } })
  assert.deepEqual(splitSlideSource(set).slides.map(slide => slide.settings), ['', 'layout: center'])
  assert.deepEqual(titles(editSlides('', { type: 'insert', index: 0 })), ['New slide'])
})

test('table words stay readable on a dark slide, because their box keeps the page colours', () => {
  const svg = renderSlideDeckSvg(buildSlideDeckSpec("# A\n\n---\nbackground: '#102030'\n---\n\n# B\n\n| **One** | Two |\n| --- | --- |\n| `1` | 2 |"), 1)
  const cells = [...svg.matchAll(/<text[^>]*fill="([^"]+)"[^>]*>(?:<tspan[^>]*>)?(One|Two|1|2)</g)]
  assert.equal(cells.length, 4)
  for (const [, fill] of cells) assert.match(fill, /^var\(--agentic-panel-foreground/)
})
