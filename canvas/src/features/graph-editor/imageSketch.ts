import type { GraphState } from '@/hooks/store/types'
import { sketchProperties, readNodeSketch } from '@/lib/graph/canvasSketch'
import { readRasterResponse, validateRasterBlob } from '@/lib/ocr/ocrSource'
import { resolveBinaryDownloadProxyUrl } from '@/lib/chatEndpoint'
import { buildLocalFsFetchPath, normalizeGitHubBlobLikeUrl } from '@/lib/url'
import { stageSketchFlow } from './canvasSketchPrompt'
import { figureLabel, figureMarks, inside, shapeContents } from './imageSketchFigures'
import { traceImage, type Trace } from './imageSketchTrace'

export type Draft = { trace: Trace; canvas: HTMLCanvasElement }

export async function readSource(source: Blob | string, signal: AbortSignal) {
  let blob: Blob
  if (typeof source === 'string') {
    const local = buildLocalFsFetchPath(source)
    let url = local
    if (!url) {
      const parsed = new URL(normalizeGitHubBlobLikeUrl(source) || source)
      if (!['blob:', 'http:', 'https:', 'data:'].includes(parsed.protocol) || parsed.username || parsed.password)
        throw new Error('Choose an image or an HTTP image URL.')
      if (parsed.protocol === 'data:' && !/^data:image\/(png|jpeg|gif|webp|avif);base64,/i.test(source)) throw new Error('Unsupported image data.')
      url = parsed.origin === location.origin || !parsed.protocol.startsWith('http') ? parsed.href : resolveBinaryDownloadProxyUrl(parsed.href)
    }
    blob = await readRasterResponse(url, signal)
  } else blob = await validateRasterBlob(source)
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(blob)
  try {
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height), Math.sqrt(2350000 / (bitmap.width * bitmap.height)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2D drawing is unavailable.')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    signal.throwIfAborted()
    return canvas
  } finally { bitmap.close() }
}

export function traceCanvas(canvas: HTMLCanvasElement): Draft {
  return { trace: traceImage(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)), canvas }
}

// Trace the main subject only. The result carries its own copy of the image at the traced size.
export async function traceSubject(source: HTMLCanvasElement, signal: AbortSignal): Promise<Draft> {
  const { removeImageBackground } = await import('@/lib/imageBackground/subjectMask')
  const { pixels, canvas } = await removeImageBackground(source, signal)
  return { trace: traceImage(pixels, true), canvas }
}

export async function suggestLabels(canvas: HTMLCanvasElement, trace: Trace, signal: AbortSignal) {
  const { recognizeRasterImageInBrowser } = await import('@/lib/ocr/browserOcr')
  const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Unable to prepare image.'))))
  const result = await recognizeRasterImageInBrowser({ source: '', image, signal, preserveCoordinates: true, timeoutMs: 30000 })
  const suggestions = new Map<number, string>()
  for (const block of result.blocks) for (const line of block.lines?.length ? block.lines : [block]) {
    const b = line.bbox
    if (!b || !line.text.trim()) continue
    const x = b.left + b.width / 2, y = b.top + b.height / 2
    const match = trace.regions.map((r, i) => ({ r, i })).filter(({ r }) => r.kind !== 'Arrow' && r.kind !== 'Frame' &&
      r.x - 3 <= x && r.y - 3 <= y && r.x + r.w + 3 >= x && r.y + r.h + 3 >= y).sort((a, b) => a.r.w * a.r.h - b.r.w * b.r.h)[0]
    if (match) suggestions.set(match.i, ((suggestions.get(match.i) || '') + ' ' + line.text).trim().slice(0, 100))
  }
  return suggestions
}

export type LinkChoice = { mode: 'ink' | 'linked' | 'live'; from: number; to: number }
export type SketchReview = {
  labels: Map<number, string>
  excluded: Set<number>
  links: Map<number, LinkChoice>
  background: boolean
  combine: boolean
}

export function initialReview(): SketchReview {
  return { labels: new Map(), excluded: new Set(), links: new Map(), background: true, combine: true }
}

export function connectAll({ arrows }: Trace, review: SketchReview, live: boolean): SketchReview {
  const links = new Map(review.links)
  for (const { region, from, to } of arrows) {
    if (live) links.set(region, { ...links.get(region) ?? { from, to }, mode: 'live' })
    else links.delete(region)
  }
  return { ...review, links }
}

// Keep trace indices stable through filtering. Removing an endpoint suspends its
// link and restores the arrow's original ink until both endpoints are included.
export function projectReview(trace: Trace, review: SketchReview) {
  const { links, excluded } = review
  const nodes = new Set(trace.regions.keys())
  for (const i of excluded) nodes.delete(i)
  const arrows = new Set(trace.arrows.map(a => a.region))
  const edges = trace.arrows.flatMap(({ region, from, to }) => {
    const choice = links.get(region) ?? { from, to, mode: 'linked' as const }
    if (!nodes.has(region) || choice.mode === 'ink') return []
    if (choice.from === choice.to || [choice.from, choice.to].some(i => !trace.regions[i] || arrows.has(i))) {
      throw new Error('Choose two different regions for the connector.')
    }
    if (!nodes.has(choice.from) || !nodes.has(choice.to)) return []
    if (choice.mode === 'live') nodes.delete(region)
    return [{ region, ...choice }]
  })
  const contents = review.combine ? shapeContents(trace, nodes, new Set(edges.flatMap(({ from, to }) => [from, to]))) : new Map<number, number[]>()
  // `drawn` keeps every visible region. `nodes` holds one entry for each combined figure.
  const drawn = new Set(nodes)
  for (const members of contents.values()) for (const i of members) nodes.delete(i)
  return { nodes, drawn, contents, edges }
}

export function stageImageSketch(state: GraphState, trace: Trace, review: SketchReview) {
  if (state.documentStructureBaselineLock && (state.canvasRenderMode !== '2d' || state.canvas2dRenderer !== 'd3')) throw new Error('Unlock the document view before drawing.')
  const plan = projectReview(trace, review)
  if (!plan.nodes.size) throw new Error('Include at least one region.')
  const { labels } = review
  const base = 'sketch-' + crypto.randomUUID() + '-'
  const y0 = (state.graphData?.nodes || []).reduce((v, n) => {
    const height = Number(n.properties?.['visual:height'])
    return Math.max(v, (n.y || 0) + (Number.isFinite(height) ? height : 100) / 2 + 80)
  }, state.markdownDocumentText?.trim() ? 540 : 0)
  const nodes = Array.from(plan.nodes, i => {
    const r = trace.regions[i]
    const members = plan.contents.get(i) ?? []
    const marks = members.length ? figureMarks(trace.regions, i, members)! : r.marks
    const properties = sketchProperties({ caption: false, marks }, r.w, r.h)
    if (!readNodeSketch({ properties })) throw new Error('Invalid outline. Crop and retry.')
    return {
      id: base + i, label: figureLabel(trace.regions, labels, i, members), type: 'Sketch', position: { x: r.x + r.w / 2, y: y0 + r.y + r.h / 2 },
      properties: { ...properties, ...(r.kind === 'Color' ? { 'visual:zIndex': -1 } : {}), 'sketch:kind': r.kind, 'sketch:bounds': [r.x, r.y, r.w, r.h] }
    }
  })
  if (trace.background && review.background !== false) {
    const properties = { ...sketchProperties({ caption: false, marks: [
      { d: 'M0 0 L120 0 L120 100 L0 100 Z', fill: trace.background, stroke: 'none', width: 0 }
    ] }, trace.width, trace.height), 'visual:sketchBackground': true, 'visual:zIndex': -2,
      'sketch:kind': 'Background', 'sketch:bounds': [0, 0, trace.width, trace.height] }
    nodes.unshift({
      id: base + 'background', label: 'Image background', type: 'Sketch',
      position: { x: trace.width / 2, y: y0 + trace.height / 2 },
      properties
    })
  }
  const edges = plan.edges.map(({ from, to, region, mode }) => ({
    id: base + 'link-' + region, source: base + from, target: base + to, label: labels.get(region)?.trim() || '',
    relation: 'points to',
    // A live connector replaces the arrow, so it keeps the arrow's ink.
    ...(mode === 'live' ? { 'visual:markerEnd': 'arrow', 'visual:stroke': trace.regions[region].marks[0].fill, 'visual:strokeWidth': 2 } : { 'visual:opacity': 0, 'visual:hideLabel': true }),
  }))
  const groups = trace.regions.flatMap((r, i) => r.kind === 'Frame' && plan.nodes.has(i) ? [{
    id: base + 'frame-' + i, label: labels.get(i)?.trim() || r.label,
    memberNodeIds: [...plan.nodes].filter(j => inside(r, trace.regions[j])).map(j => base + j)
  }] : [])
  return stageSketchFlow(state, 'Image to Sketch', {
    nodes, edges, subgraphs: groups.length ? groups : [
      { id: base + 'group', label: 'Image to Sketch', memberNodeIds: nodes.map(n => n.id) }]
  })
}
