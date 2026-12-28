import test from 'node:test'
import assert from 'node:assert/strict'
import { traceImage } from '../features/graph-editor/imageSketchTrace'
import { initialReview, projectReview, stageImageSketch } from '../features/graph-editor/imageSketch'
import { isImageSketchCommand } from '../features/graph-editor/imageSketchAction'
import { readNodeSketch } from '../lib/graph/canvasSketch'
import { readAuthoringFlow } from '../features/graph-editor/canvasAuthoringFlow'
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
