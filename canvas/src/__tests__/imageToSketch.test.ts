import test from 'node:test'
import assert from 'node:assert/strict'
import { traceImage } from '../features/graph-editor/imageSketchTrace'
import { connectAll, initialReview, projectReview, stageImageSketch } from '../features/graph-editor/imageSketch'
import { similarRegions } from '../features/graph-editor/imageSketchFigures'
import { readSketchStyle, restyleMarks, shapeMark, defaultStyle } from '../features/graph-editor/canvasSketchFigures'
import { registerStrybldrImageFiles } from '../features/strybldr/strybldrImageFileRegistry'
import { readRasterResponse } from '../lib/ocr/ocrSource'
import { isImageSketchCommand } from '../features/graph-editor/imageSketchAction'
import { createStroke, packSketchRings, readNodeSketch, type SketchPoint } from '../lib/graph/canvasSketch'
import { readAuthoringFlow } from '../features/graph-editor/canvasAuthoringFlow'
import { clearBackground, cutoutScale, subjectInput, subjectLevel, subjectModelSize } from '../lib/imageBackground/subjectMask'
import type { GraphState } from '../hooks/store/types'

function fixture() {
  const width = 220, height = 80
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  const dot = (x: number, y: number) => data.fill(0, (x + width*y)*4, (x + width*y)*4+3)
  for (const left of [10, 150]) {
    for (let x = left; x <= left+60; x++) { dot(x, 20); dot(x, 60) }
    for (let y = 20; y <= 60; y++) { dot(left, y); dot(left+60, y) }
  }
  for (let x = 77; x <= 143; x++) dot(x, 40)
  for (let d = 1; d <= 8; d++) { dot(143-d, 40-d); dot(143-d, 40+d) }
  return { width, height, data }
}

test('local image addresses are read without fetch, which the live security policy refuses', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
  const file = new File([png], 'local.png', { type: 'image/png' })
  const urls = registerStrybldrImageFiles({ files: [file],
    sourceUnits: [{ id: 'local', mediaKind: 'image', originalName: 'local.png', workspacePath: 'local.png' } as never] })
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('fetch must not be used') }
  try {
    for (const url of [urls.local!, 'data:image/png;base64,' + Buffer.from(png).toString('base64')]) {
      const read = await readRasterResponse(url, AbortSignal.timeout(5000))
      assert.deepEqual(new Uint8Array(await read.arrayBuffer()), png)
      assert.equal(read.type, 'image/png')
    }
    await assert.rejects(readRasterResponse('data:text/html;base64,' + Buffer.from('<p>').toString('base64'), AbortSignal.timeout(5000)), /raster image/)
  } finally {
    globalThis.fetch = realFetch
    URL.revokeObjectURL(urls.local!)
  }
})

test('local image syntax never consumes ordinary drawing prompts', () => {
  assert.ok(isImageSketchCommand('/canvas.project @image @canvas #canvas #sketch'))
  assert.ok(!isImageSketchCommand('/canvas.project @canvas #canvas\nDraw a circle'))
})

test('pixels yield positioned, editable and connected sketches without embedding the source', () => {
  const source = fixture()
  const trace = traceImage(source)
  assert.deepEqual(trace.arrows, [{ from: 0, to: 1, region: 2 }])
  const empty = { graphData: null, markdownDocumentText: '' } as GraphState
  const review = initialReview()
  review.background = false
  review.labels.set(0, 'Start')
  const first = stageImageSketch(empty, trace, review)
  assert.equal(first.graph.nodes[0].label, 'Start')
  assert.equal(first.graph.nodes[0].x, 40.5)
  assert.ok(first.graph.nodes.every(n => readNodeSketch(n)))
  assert.equal(first.graph.edges.length, 1)
  assert.ok(!first.text.includes('data:image'))
  review.links.set(2, { mode: 'ink', from: 0, to: 1 })
  const next = stageImageSketch({ ...empty, graphData: first.graph, markdownDocumentText: first.text }, trace, review)
  assert.equal(readAuthoringFlow(next.text).nodes.length, 6)
  assert.equal(next.graph.edges.length, 1)
  source.data.fill(255)
  assert.throws(() => traceImage(source), /No distinct strokes/)
})

test('live connectors replace the arrow ink, preserve labels and follow corrected endpoints', () => {
  const trace = traceImage(fixture())
  const review = initialReview()
  review.background = false
  review.labels.set(2, ' Return ')
  review.links.set(2, { from: 1, to: 0, mode: 'live' })
  const empty = { graphData: null, markdownDocumentText: '' } as GraphState
  const staged = stageImageSketch(empty, trace, review)
  const flow = readAuthoringFlow(staged.text)
  assert.equal(flow.nodes.length, 2)
  assert.equal(flow.edges.length, 1)
  assert.equal(flow.edges[0].source, flow.nodes[1].id)
  assert.equal(flow.edges[0].target, flow.nodes[0].id)
  assert.equal(flow.edges[0].label, 'Return')
  assert.equal(staged.graph.edges[0].properties?.['visual:markerEnd'], 'arrow')
  assert.equal(flow.edges[0]['visual:opacity'], undefined)
  assert.deepEqual(flow.subgraphs?.[0].memberNodeIds, flow.nodes.map(n => n.id))
  assert.deepEqual(trace.arrows, [{ from: 0, to: 1, region: 2 }])
})

test('excluded endpoints suspend links and restore arrow ink without shifting identities or breaking frames', () => {
  const trace = traceImage(fixture())
  trace.regions.push({ ...trace.regions[0], kind: 'Frame', x: 0, y: 0, w: trace.width, h: trace.height })
  const review = initialReview()
  review.background = false
  review.links.set(2, { from: 1, to: 0, mode: 'live' })
  review.excluded.add(0)
  const empty = { graphData: null, markdownDocumentText: '' } as GraphState
  const stage = () => readAuthoringFlow(stageImageSketch(empty, trace, review).text)
  const flow = stage()
  assert.equal(flow.edges.length, 0)
  assert.deepEqual(flow.nodes.map(n => n.label), trace.regions.slice(1).map(r => r.label))
  assert.deepEqual(flow.subgraphs?.[0].memberNodeIds, flow.nodes.map(n => n.id))
  review.excluded.clear()
  review.links.set(2, { from: 1, to: 3, mode: 'live' })
  const rebound = stage()
  assert.equal(rebound.edges[0].target, rebound.nodes[2].id)
  review.excluded.add(2)
  assert.equal(stage().edges.length, 0)
  review.excluded = new Set(trace.regions.keys())
  assert.throws(stage, /Include at least one/)
})

test('reject invalid self, missing and arrow endpoints before staging', () => {
  const trace = traceImage(fixture())
  for (const to of [0, 2, 99]) {
    const review = initialReview()
  review.background = false
    review.links.set(2, { from: 0, to, mode: 'live' })
    assert.throws(() => projectReview(trace, review), /different regions/)
  }
})

test('preserves the source background and flat colors as editable native figures', () => {
  const width = 80, height = 60
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 15; y < 40; y++) for (let x = 20; x < 60; x++) {
    const i = (y * width + x) * 4
    data.set([210, 240, 220, 255], i)
  }
  for (let y = 20; y < 35; y++) {
    const i = (y * width + 40) * 4
    data.set([24, 24, 24, 255], i)
  }
  const trace = traceImage({ width, height, data })
  assert.equal(trace.background, '#ffffff')
  assert.ok(trace.regions.some(r => r.kind === 'Color' && r.marks.some(m => m.fill === '#d2f0dc')))
  const staged = stageImageSketch({ graphData: null, markdownDocumentText: '' } as GraphState, trace, initialReview())
  const background = staged.graph.nodes[0]
  assert.equal(background.properties?.['visual:sketchBackground'], true)
  assert.equal(readNodeSketch(background)?.marks[0].fill, '#ffffff')
  assert.ok(staged.graph.nodes.every(n => readNodeSketch(n)))
  assert.ok(!staged.text.includes('data:image'))
  const review = initialReview()
  review.background = false
  assert.ok(!stageImageSketch({ graphData: null, markdownDocumentText: '' } as GraphState, trace, review)
    .graph.nodes.some(n => n.properties?.['visual:sketchBackground']))
})

test('transparent input keeps a transparent canvas background', () => {
  const width = 20, height = 20, data = new Uint8ClampedArray(width * height * 4)
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) data.set([255, 0, 0, 255], (y * width + x) * 4)
  const trace = traceImage({ width, height, data })
  assert.equal(trace.background, null)
  assert.ok(trace.regions.some(r => r.marks.some(m => m.fill === '#ff0000')))
})

const empty = { graphData: null, markdownDocumentText: '' } as GraphState
function drawing(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  const dot = (x: number, y: number, color = [20, 20, 20]) => data.set([...color, 255], (x + width * y) * 4)
  const box = (x0: number, y0: number, x1: number, y1: number) => {
    for (let t = 0; t < 2; t++) {
      for (let x = x0; x <= x1; x++) { dot(x, y0 + t); dot(x, y1 - t) }
      for (let y = y0; y <= y1; y++) { dot(x0 + t, y); dot(x1 - t, y) }
    }
  }
  const fill = (x0: number, y0: number, x1: number, y1: number, color: number[]) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) dot(x, y, color)
  }
  // An arrow pointing down, from y0 to its tip at y1.
  const down = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1; y++) dot(x, y)
    for (let d = 1; d <= 8; d++) { dot(x - d, y1 - d); dot(x + d, y1 - d); dot(x - d, y1 - d - 1); dot(x + d, y1 - d - 1) }
  }
  return { image: { width, height, data }, dot, box, fill, down }
}

test('a connector that crosses panel borders leaves separate panels and one whole arrow', () => {
  const { image, box, down } = drawing(320, 420)
  box(10, 10, 300, 180); box(60, 60, 200, 110)
  box(10, 220, 300, 400); box(60, 300, 200, 350)
  down(130, 116, 294)
  const trace = traceImage(image)
  const frames = trace.regions.filter(r => r.kind === 'Frame')
  assert.equal(frames.length, 2)
  assert.ok(frames.every(f => f.h < 190), 'panels stay apart')
  assert.equal(trace.arrows.length, 1)
  const [{ from, to, region }] = trace.arrows
  assert.ok(trace.regions[region].h > 170, 'the arrow keeps the part drawn over each border')
  assert.ok(trace.regions[from].y < 70 && trace.regions[from].h < 60)
  assert.ok(trace.regions[to].y > 290)
})

test('boxes joined by touching strokes stay separate shapes, while table rules stay with their table', () => {
  const joined = drawing(300, 120)
  joined.box(10, 30, 100, 80); joined.box(190, 30, 280, 80)
  for (let x = 100; x <= 190; x++) joined.dot(x, 55)
  assert.equal(traceImage(joined.image).regions.filter(r => r.kind === 'Box').length, 2)
  const table = drawing(260, 160)
  table.box(10, 10, 240, 140)
  for (let y = 10; y <= 140; y++) table.dot(120, y)
  for (let x = 10; x <= 240; x++) table.dot(x, 70)
  assert.equal(traceImage(table.image).regions.length, 1)
})

test('a shape carries its fill and text as one figure, and excluded shapes release their contents', () => {
  const { image, box, fill } = drawing(260, 140)
  fill(20, 20, 200, 110, [220, 240, 225])
  box(20, 20, 200, 110)
  for (let i = 0; i < 4; i++) fill(60 + i * 14, 55, 66 + i * 14, 70, [20, 20, 20])
  const trace = traceImage(image), review = initialReview()
  review.background = false
  review.labels.set(trace.regions.findIndex(r => r.kind === 'Ink'), 'Start here')
  const one = stageImageSketch(empty, trace, review)
  assert.equal(one.graph.nodes.length, 1)
  assert.equal(one.graph.nodes[0].label, 'Start here')
  const marks = readNodeSketch(one.graph.nodes[0])!.marks
  assert.equal(marks[0].fill, '#dcf0e1', 'the fill is painted below the ink')
  const numbers = marks.at(-1)!.d.match(/-?[\d.]+/g)!.map(Number)
  const xs = numbers.filter((_, i) => i % 2 === 0).map(x => trace.regions[0].x + x * trace.regions[0].w / 120)
  assert.ok(Math.abs(Math.min(...xs) - 60) < 1.5 && Math.abs(Math.max(...xs) - 109) < 1.5, 'text keeps its place inside the shape')
  assert.equal(stageImageSketch(empty, trace, { ...review, combine: false }).graph.nodes.length, trace.regions.length)
  review.excluded.add(0)
  assert.equal(stageImageSketch(empty, trace, review).graph.nodes.length, trace.regions.length - 1)
})

test('similar regions match kind and color, and connecting all arrows is reversible', () => {
  const trace = traceImage(fixture())
  const region = (fill: string) => ({ ...trace.regions[0], kind: 'Ink', marks: [{ ...trace.regions[0].marks[0], fill }] })
  trace.regions.push(region('#c8c8c8'), region('#cacaca'), region('#101010'))
  assert.deepEqual(similarRegions(trace, 3), [3, 4])
  const live = connectAll(trace, initialReview(), true)
  assert.equal(projectReview(trace, live).edges[0].mode, 'live')
  assert.equal(projectReview(trace, connectAll(trace, live, false)).edges[0].mode, 'linked')
})

test('long paths split between outlines and never detach a hole', () => {
  const outline = (x: number) => 'M' + x + ' 0L' + (x + 9) + ' 0L' + (x + 9) + ' 9L' + x + ' 9Z'
  const hole = (x: number) => 'M' + (x + 3) + ' 3L' + (x + 3) + ' 6L' + (x + 6) + ' 6L' + (x + 6) + ' 3Z'
  const rings = Array.from({ length: 80 }, (_, i) => [outline(i * 10), hole(i * 10)]).flat()
  const paths = packSketchRings(rings)
  assert.ok(paths.length > 1 && paths.every(d => d.length <= 2048))
  assert.equal(paths.join(''), rings.join(''))
  assert.ok(paths.every(d => d.split('M').length % 2 === 1), 'each path holds outline and hole pairs')
})

test('freehand strokes curve within limits, and restyling keeps shapes and traced ink distinct', () => {
  const wave: SketchPoint[] = Array.from({ length: 128 }, (_, i) => [i * 9, Math.sin(i / 6) * 300])
  const stroke = createStroke(wave, { stroke: '#e88378', width: 5, dash: 'dotted' }, true)
  const mark = readNodeSketch(stroke)!.marks[0]
  assert.match(mark.d, /^M[\d. ]+Q/)
  assert.deepEqual([mark.stroke, mark.width, mark.dash], ['#e88378', 5, 'dotted'])
  const box = shapeMark('rectangle', { ...defaultStyle, color: '#87c79b', fill: 'tint' })
  assert.equal(readSketchStyle({ marks: [box], caption: false }, undefined).fill, 'tint')
  const [solid] = restyleMarks([box], { color: '#74a7d3', fill: 'solid', line: 'dashed', width: 8 })
  assert.deepEqual([solid.stroke, solid.fill, solid.dash, solid.width], ['#74a7d3', '#74a7d3', 'dashed', 8])
  const traced = [{ d: box.d, fill: '#dcf0e1', stroke: 'none', width: 0 }, { d: box.d, fill: '#141414', stroke: 'none', width: 0 }]
  const recolored = restyleMarks(traced, { color: '#e88378', width: 8 })
  assert.deepEqual(recolored.map(m => m.fill), ['#dcf0e1', '#e88378'])
  assert.equal(recolored[1].width, 0, 'traced ink has no stroke to thicken')
})

function subject(size: number, kind: 'round' | 'flat') {
  const data = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4
    // A busy backdrop, then a red subject with a white patch and a dark patch.
    const noise = Math.imul(x * 7919 + y * 104729 + 13, 2654435761) >>> 0
    data.set([noise & 255, noise >> 8 & 255, noise >> 16 & 255], i)
    if (Math.hypot(x - size / 2, y - size / 2) > size / 4) continue
    data.set([200, 40, 40], i)
    if (kind === 'round' && Math.abs(x - size / 2) < size / 16) data.set(y < size / 2 ? [250, 250, 250] : [10, 10, 10], i)
  }
  return { width: size, height: size, data }
}
const mask = (radius: number, inside = 0.95, outside = 0.02) => Float32Array.from({ length: subjectModelSize ** 2 }, (_, i) =>
  Math.hypot(i % subjectModelSize - subjectModelSize / 2, Math.floor(i / subjectModelSize) - subjectModelSize / 2) <= radius ? inside : outside)

test('removing the background traces only the subject, in its own colors, with nothing behind it', () => {
  const image = subject(240, 'round')
  assert.ok(traceImage(image).regions.some(r => r.x < 56 || r.x + r.w > 184))
  const response = mask(subjectModelSize * 0.23)
  const level = subjectLevel(response)!
  assert.ok(Math.abs(level.share - Math.PI * 0.23 ** 2) < 0.01)
  clearBackground(image, response, level.cut)
  const trace = traceImage(image, true)
  assert.equal(trace.background, null)
  assert.ok(trace.regions.every(r => r.x >= 56 && r.y >= 56 && r.x + r.w <= 184 && r.y + r.h <= 184))
  const fills = trace.regions.flatMap(r => r.marks.map(m => m.fill))
  // White stays a color of the subject instead of reading as an empty page.
  assert.ok(fills.includes('#c82828') && fills.includes('#fafafa'))
  assert.ok(trace.regions.some(r => r.kind !== 'Color' && r.marks[0].fill === '#0a0a0a'))
  const empty = { graphData: null, markdownDocumentText: '' } as GraphState
  assert.ok(stageImageSketch(empty, trace, initialReview()).graph.nodes.every(n => readNodeSketch(n)))
})

test('a flat subject that fills most of the image is never mistaken for the page', () => {
  const image = subject(120, 'flat')
  const response = mask(subjectModelSize * 0.23)
  clearBackground(image, response, subjectLevel(response)!.cut)
  const trace = traceImage(image, true)
  assert.equal(trace.background, null)
  assert.ok(trace.regions.length >= 1 && trace.regions.every(r => r.marks.every(m => m.fill === '#c82828')))
})

test('a weak, flat or tiny response keeps the image, and large subjects are reduced', () => {
  assert.equal(subjectLevel(mask(80, 0.08, 0)), null)
  assert.equal(subjectLevel(mask(80, 0.9, 0.8)), null)
  assert.equal(subjectLevel(mask(5)), null)
  assert.equal(cutoutScale(200, 100, 0.5, 80000), 1)
  const scale = cutoutScale(2000, 1000, 0.5, 80000)
  assert.ok(Math.abs(2000 * scale * 1000 * scale * 0.5 - 80000) < 1)
  const input = subjectInput(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]))
  assert.equal(input.length, 6)
  assert.ok(Math.abs(input[0] - (1 - 0.485) / 0.229) < 1e-5 && Math.abs(input[1] + 0.485 / 0.229) < 1e-5)
})

test('only a cut-out simplifies an outline that is too long to store', () => {
  const width = 280, height = 280, data = new Uint8ClampedArray(width * height * 4)
  for (let y = 40; y < 240; y++) for (let x = 40; x < 240; x++)
    if (Math.hypot(x - 140, y - 140) < 70 + 25 * Math.sin(Math.atan2(y - 140, x - 140) * 60)) data.set([10, 10, 10, 255], (y * width + x) * 4)
  assert.throws(() => traceImage({ width, height, data }), /Too much detail/)
  assert.ok(traceImage({ width, height, data }, true).regions.length > 0)
})

test('the published model name matches the pinned download', async () => {
  const { subjectModelFile } = await import('../../scripts/prepare-subject-model.mjs' as string)
  const { subjectModelUrl } = await import('../lib/imageBackground/subjectMask')
  assert.ok(subjectModelUrl.endsWith('/assets/' + subjectModelFile))
})
