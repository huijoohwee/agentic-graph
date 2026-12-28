import type { GraphNode } from './types'
import { hashSignatureParts } from '@/lib/hash/signature'
import { unwrapGraphCellValue } from './nodeProperties'

export type SketchMark = { d: string; fill: string; stroke: string; width: number; dash?: 'dashed' | 'dotted' }
export type Sketch = { marks: SketchMark[]; caption: boolean }
export type SketchPoint = [number, number]
export const maxStrokePoints = 128
export const maxPathLength = 2048
export const maxSketchMarks = 32
const color = /^(?:none|#[\da-f]{6})$/i

const pathArity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4, A: 7, Z: 0 }
export function isSketchPath(d: unknown): boolean {
  if (typeof d !== 'string' || d.length > maxPathLength || !/^M[\d\s.,+MLHVQTCSAZ-]+$/i.test(d)) return false
  let segments = 0
  for (const match of d.matchAll(/([a-z])([^a-z]*)/gi)) {
    const command = match[1].toUpperCase(), arity = pathArity[command]
    const args = match[2].trim()
    if (command === 'Z') { if (args) return false; continue }
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[\s,]+[+-]?(?:\d+(?:\.\d*)?|\.\d+)|[+-](?:\d+(?:\.\d*)?|\.\d+))*$/.test(args)) return false
    const numbers = args.match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)/g)!.map(Number)
    if (!arity || numbers.length % arity || numbers.some(n => Math.abs(n) > 4096)) return false
    if (command === 'A') {
      for (let i = 0; i < numbers.length; i += 7) {
        if (numbers[i] < 0 || numbers[i + 1] < 0 || ![0, 1].includes(numbers[i + 3]) || ![0, 1].includes(numbers[i + 4])) return false
      }
    }
    segments += numbers.length / arity - (command === 'M' ? 1 : 0)
  }
  return segments > 0
}

// Join closed line rings into paths within the length limit. A counter-wound hole stays in
// the same path as its outline, otherwise the hole would be painted solid.
export function packSketchRings(rings: string[]): string[] {
  const outlines: string[] = []
  for (const ring of rings) {
    const n = ring.match(/-?[\d.]+/g)!.map(Number)
    let area = 0
    for (let i = 0; i < n.length; i += 2) area += n[i] * n[(i + 3) % n.length] - n[(i + 2) % n.length] * n[i + 1]
    if (area < 0 && outlines.length && outlines[outlines.length - 1].length + ring.length <= maxPathLength) outlines[outlines.length - 1] += ring
    else outlines.push(ring)
  }
  const paths: string[] = []
  for (const outline of outlines) {
    const last = paths.length - 1
    if (last >= 0 && paths[last].length + outline.length <= maxPathLength) paths[last] += outline
    else paths.push(outline)
  }
  return paths
}

const validatedSketches = new WeakMap<object, Sketch>()

// Paths are data only. Neither markup, paint-server URLs nor CSS enter the SVG.
export function readNodeSketch(node: Pick<GraphNode, 'properties'>): Sketch | null {
  const value = unwrapGraphCellValue(node.properties?.['visual:sketch']) as Partial<Sketch> | null
  if (!value || !Array.isArray(value.marks) || !value.marks.length || value.marks.length > maxSketchMarks) return null
  const previous = validatedSketches.get(value)
  if (previous) return previous
  for (const mark of value.marks) {
    if (!mark || !isSketchPath(mark.d) ||
        typeof mark.fill !== 'string' || typeof mark.stroke !== 'string' || !color.test(mark.fill) || !color.test(mark.stroke) || !Number.isFinite(mark.width) || mark.width < 0 || mark.width > 16 ||
        mark.dash !== undefined && mark.dash !== 'dashed' && mark.dash !== 'dotted') return null
  }
  const sketch = { marks: value.marks, caption: value.caption === true }
  validatedSketches.set(value, sketch)
  return sketch
}

export function sketchProperties(sketch: Sketch, width: number, height: number) {
  return { 'visual:sketch': sketch, 'visual:shape': 'rect', 'visual:width': width, 'visual:height': height,
    'visual:hideLabel': true, 'visual:fill': 'transparent', 'visual:stroke': 'transparent' }
}

export type SketchPen = Pick<SketchMark, 'stroke' | 'width' | 'dash'>
export const defaultPen: SketchPen = { stroke: '#5294dd', width: 3 }

// Round the corners of sampled input by curving through the midpoints. Typed coordinates stay straight.
function strokePath(points: SketchPoint[], smooth: boolean, digits: number) {
  const at = ([x, y]: SketchPoint) => Number(x.toFixed(digits)) + ' ' + Number(y.toFixed(digits))
  if (!smooth || points.length < 3) return points.map((p, i) => (i ? 'L' : 'M') + at(p)).join('')
  const curves = points.slice(1, -1).map((p, i) => {
    const next = points[i + 2], last = i === points.length - 3
    return 'Q' + at(p) + ' ' + at(last ? next : [(p[0] + next[0]) / 2, (p[1] + next[1]) / 2])
  })
  return 'M' + at(points[0]) + curves.join('')
}

export function createStroke(points: SketchPoint[], { stroke, width: ink, dash }: SketchPen = defaultPen, smooth = false) {
  if (points.length < 2 || points.length > maxStrokePoints || points.some(p => p.some(n => !Number.isFinite(n) || Math.abs(n) > 1e6)))
    throw new Error('A stroke needs 2–128 finite points on the Canvas.')
  const pad = Math.max(3, ink)
  const xs = points.map(p => p[0]), ys = points.map(p => p[1])
  const left = Math.min(...xs) - pad, top = Math.min(...ys) - pad
  const width = Math.max(...xs) + pad - left, height = Math.max(...ys) + pad - top
  const local = points.map(([x, y]): SketchPoint => [(x - left) * 120 / width, (y - top) * 100 / height])
  // Whole units are visible steps on a large stroke. Use them only when the finer path is too long.
  const fine = strokePath(local, smooth, 1)
  const d = fine.length <= maxPathLength ? fine : strokePath(local, smooth, 0)
  return { type: 'Sketch', label: 'Freehand stroke', position: { x: left + width / 2, y: top + height / 2 },
    properties: sketchProperties({ caption: false, marks: [{ d, stroke, width: ink, fill: 'none', ...(dash ? { dash } : {}) }] }, width, height) }
}

// A source parse can settle after the store revision. Include the actual ink in
// presentation identity while keeping viewport and layout cache keys stable.
export function sketchPresentationKey(nodes: GraphNode[]) {
  const figures: string[] = []
  for (const node of nodes) {
    if (!node.properties?.['visual:sketch']) continue
    const sketch = readNodeSketch(node)
    if (sketch) figures.push(hashSignatureParts([node.id, node.label, sketch.caption, String(node.properties['visual:opacity'] ?? ''),
      ...sketch.marks.flatMap(m => [m.d, m.fill, m.stroke, m.width, m.dash ?? ''])]))
  }
  return figures.join(',')
}
