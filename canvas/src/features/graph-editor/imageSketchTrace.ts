import type { SketchMark } from '@/lib/graph/canvasSketch'

type Box = { x: number; y: number; w: number; h: number }
type Part = Box & { pixels: number[] }
export type Region = Box & { label: string; marks: SketchMark[]; kind: string }
export type Trace = { width: number; height: number; regions: Region[]; arrows: { from: number; to: number; region: number }[] }
const right = (a: Box) => a.x + a.w
const bottom = (a: Box) => a.y + a.h
const contains = (a: Box, b: Box) => a.x <= b.x && a.y <= b.y && right(a) >= right(b) && bottom(a) >= bottom(b)
const complex = () => new Error('Too much detail. Crop a smaller diagram or use a simpler image.')

// Trace directed pixel boundaries, including counter-wound holes. Simplify in source pixels.
function outlines(part: Part, stride: number, mask: Uint8Array, fill: string) {
  const paths = new Map<number, number[]>()
  function add(a: number, b: number) {
    const next = paths.get(a)
    if (next) next.push(b)
    else paths.set(a, [b])
  }
  for (const p of part.pixels) {
    if (!mask[p - stride]) add(p, p + 1)
    if (!mask[p + 1]) add(p + 1, p + 1 + stride)
    if (!mask[p + stride]) add(p + stride + 1, p + stride)
    if (!mask[p - 1]) add(p + stride, p)
    if (paths.size > 48000) throw complex()
  }
  const X = (p: number) => p % stride - 1 - part.x
  const Y = (p: number) => Math.floor(p / stride) - 1 - part.y
  const marks: SketchMark[] = []
  let d = ''
  const flush = () => {
    if (d) marks.push({ d, fill, stroke: 'none', width: 0 })
    d = ''
  }
  let budget = 3000000
  for (const start of paths.keys()) while (paths.get(start)?.length) {
    const ring = [start]
    let p = start
    do {
      p = paths.get(p)!.pop()!
      ring.push(p)
    } while (p !== start)
    const keep = new Set([0])
    const stack = [[0, ring.length - 1]]
    while (stack.length) {
      const [lo, hi] = stack.pop()!
      const x = X(ring[lo]), y = Y(ring[lo]), dx = X(ring[hi]) - x, dy = Y(ring[hi]) - y
      let best = Math.max(part.h, part.w) > 300 && Math.min(part.h, part.w) > 20 ? 2 : 0.65, at = 0
      for (let i = lo + 1; i < hi; i++) {
        if (--budget < 0) throw complex()
        const u = X(ring[i]) - x, v = Y(ring[i]) - y
        const t = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy || 1)))
        const dist = (u - dx * t) ** 2 + (v - dy * t) ** 2
        if (dist > best) { best = dist; at = i }
      }
      if (at) { keep.add(at); stack.push([lo, at], [at, hi]) }
    }
    if (keep.size < 3) continue
    const segment = [...keep].sort((a, b) => a - b).map((i, k) => {
      const a = ring[i]
      const x = Number((X(a) * 120 / part.w).toFixed(part.w > 120 ? 1 : 0))
      const y = Number((Y(a) * 100 / part.h).toFixed(part.h > 100 ? 1 : 0))
      return (k ? 'L' : 'M') + x + ' ' + y
    }).join('') + 'Z'
    if (segment.length > 2048) throw complex()
    if (d.length + segment.length > 2048) flush()
    d += segment
  }
  flush()
  if (marks.length > 32) throw complex()
  return marks
}

// Preserve strongly colored annotations while matching neutral ink to the destination.
function ink(part: Part, data: Uint8ClampedArray, stride: number, neutral: string) {
  let red = 0, green = 0, blue = 0, count = 0
  for (const pixel of part.pixels) {
    const i = ((Math.floor(pixel / stride) - 1) * (stride - 2) + (pixel % stride - 1)) * 4
    const r = data[i], g = data[i + 1], b = data[i + 2]
    if (Math.max(r, g, b) - Math.min(r, g, b) < 72) continue
    red += r
    green += g
    blue += b
    count++
  }
  if (count < part.pixels.length * .55) return neutral
  return '#' + [red, green, blue].map(c => Math.round(c / count).toString(16).padStart(2, '0')).join('')
}

export function traceImage({ width, height, data }: Pick<ImageData, 'width' | 'height' | 'data'>, neutral = '#202733'): Trace {
  if (width * height > 2400000 || data.length !== width * height * 4) throw complex()
  const s = width + 2, mask = new Uint8Array(s * (height + 2)), seen = mask.slice()
  const luminance = (i: number) => 255 - (255 - (data[i] * .3 + data[i + 1] * .59 + data[i + 2] * .11)) * data[i + 3] / 255
  const dark = [0, width - 1, width * (height - 1), width * height - 1].filter(i => luminance(i * 4) < 115).length >= 3
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = luminance((y * width + x) * 4)
    mask[(y + 1) * s + x + 1] = Number(dark ? value > 125 : value < 175)
  }
  const parts: Part[] = []
  for (let i = s; i < mask.length - s; i++) {
    if (!mask[i] || seen[i]) continue
    const pixels = [i]
    seen[i] = 1
    let x = width, y = height, r = 0, b = 0
    for (let j = 0; j < pixels.length; j++) {
      const p = pixels[j], px = p % s - 1, py = Math.floor(p / s) - 1
      x = Math.min(x, px); y = Math.min(y, py); r = Math.max(r, px); b = Math.max(b, py)
      if (pixels.length > 180000) throw complex()
      for (const n of [p - 1, p + 1, p - s, p + s, p - s - 1, p - s + 1, p + s - 1, p + s + 1]) {
        if (mask[n] && !seen[n]) { seen[n] = 1; pixels.push(n) }
      }
    }
    if (pixels.length >= 3) parts.push({ x, y, w: r - x + 1, h: b - y + 1, pixels })
    if (parts.length > 7000) throw complex()
  }
  // Enclosed components stay independently editable from their enclosing borders.
  const large = parts.filter(p => p.w >= 32 || p.h >= 30)
  const small = parts.filter(p => !large.includes(p)).sort((a, b) => a.x - b.x)
  const lines: Part[] = []
  for (const p of small) {
    const line = lines.find(q => p.x - right(q) <= 9 && Math.abs(p.y + p.h / 2 - q.y - q.h / 2) < Math.max(4, Math.max(q.h, p.h) * .52) && right(p) - q.x < 235)
    if (!line) { lines.push(p); continue }
    line.w = Math.max(line.w, right(p) - line.x)
    line.h = Math.max(bottom(line), bottom(p)) - Math.min(line.y, p.y)
    line.y = Math.min(line.y, p.y)
    line.pixels.push(...p.pixels)
  }
  const shapes = large.filter(p => p.w >= 40 && p.h >= 22 && p.w / p.h < 10 && p.h / p.w < 4)
  const regions: Region[] = [], traced: Part[] = []
  let bytes = 0
  for (const p of [...large, ...lines]) {
    const marks = outlines(p, s, mask, ink(p, data, s, neutral))
    if (!marks.length) continue
    const { x, y, w, h } = p
    const kind = shapes.includes(p) ? (shapes.some(q => q !== p && contains(p, q)) ? 'Frame' :
      p.pixels.some(i => i % s - 1 < x + w * .13 && Math.floor(i / s) - 1 < y + h * .14) ? 'Box' :
        p.pixels.some(i => i % s - 1 < x + w * .23 && Math.floor(i / s) - 1 < y + h * .23) ? 'Oval' : 'Diamond') :
      lines.includes(p) ? 'Ink' : 'Line'
    bytes += JSON.stringify(marks).length + 480
    if (bytes > 432000 || regions.length >= 380) throw complex()
    regions.push({ x, y, w, h, marks, kind, label: kind + ' ' + (regions.length + 1) })
    traced.push(p)
  }
  if (!regions.length) throw new Error('No distinct strokes found. Try a higher contrast diagram.')
  const arrows: Trace['arrows'] = []
  traced.forEach((p, region) => {
    const horizontal = p.w > p.h
    const len = Math.max(p.w, p.h), thick = Math.min(p.w, p.h)
    if (len < 24 || len < thick * 2 || thick < 4 || thick > 22) return
    let start = 0, end = 0
    for (const i of p.pixels) {
      const a = horizontal ? i % s - 1 - p.x : Math.floor(i / s) - 1 - p.y
      if (a < len * .32) start++
      if (a >= len * .68) end++
    }
    if (Math.max(start, end) < Math.min(start, end) * 1.22) return
    function nearest(after: boolean) {
      let index = -1, best = Math.max(12, thick * 2)
      traced.forEach((q, j) => {
        if (!shapes.includes(q) || q === p || regions[j].kind === 'Frame') return
        const across = horizontal ? p.y + p.h / 2 : p.x + p.w / 2
        if (across < (horizontal ? q.y : q.x) || across > (horizontal ? bottom(q) : right(q))) return
        const gap = horizontal ? (after ? q.x - right(p) : p.x - right(q)) : (after ? q.y - bottom(p) : p.y - bottom(q))
        if (gap >= 0 && gap < best) { best = gap; index = j }
      })
      return index
    }
    const from = nearest(start > end), to = nearest(end > start)
    if (from >= 0 && to >= 0 && from !== to) {
      arrows.push({ from, to, region })
      regions[region].kind = 'Arrow'
      regions[region].label = 'Arrow ' + (region + 1)
    }
  })
  return { width, height, regions, arrows }
}
