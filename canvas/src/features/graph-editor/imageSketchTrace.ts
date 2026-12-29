import { maxPathLength, maxSketchMarks, packSketchRings, type SketchMark } from '@/lib/graph/canvasSketch'
import { separateFrames, type Box, type Part } from './imageSketchFrames'
import { averageColor, imageInkColor, imageSketchPalette } from './imageSketchPalette'

export type Region = Box & { label: string; marks: SketchMark[]; kind: string }
export type Trace = { width: number; height: number; background?: string | null; regions: Region[]; arrows: { from: number; to: number; region: number }[] }
const right = (a: Box) => a.x + a.w
const bottom = (a: Box) => a.y + a.h
const contains = (a: Box, b: Box) => a.x <= b.x && a.y <= b.y && right(a) >= right(b) && bottom(a) >= bottom(b)
const complex = () => new Error('Too much detail. Crop a smaller diagram or use a simpler image.')

// Trace directed pixel boundaries, including counter-wound holes. Simplify in source pixels.
// `mask` is blank scratch space, so parts separated from one component keep their own edges.
// `adapt` simplifies an outline further when it is too long to store. Without it the image is rejected.
function outlines(part: Part, stride: number, mask: Uint8Array, fill: string, adapt = false) {
  for (const p of part.pixels) mask[p] = 1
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
  for (const p of part.pixels) mask[p] = 0
  const X = (p: number) => p % stride - 1 - part.x
  const Y = (p: number) => Math.floor(p / stride) - 1 - part.y
  const rings: string[] = []
  let budget = 3000000
  function simplify(xs: number[], ys: number[], tolerance: number): string {
    const keep = new Set([0])
    const stack = [[0, xs.length - 1]]
    while (stack.length) {
      const [lo, hi] = stack.pop()!
      const x = xs[lo], y = ys[lo], dx = xs[hi] - x, dy = ys[hi] - y
      let best = tolerance, at = 0
      for (let i = lo + 1; i < hi; i++) {
        if (--budget < 0) throw complex()
        const u = xs[i] - x, v = ys[i] - y
        const t = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy || 1)))
        const dist = (u - dx * t) ** 2 + (v - dy * t) ** 2
        if (dist > best) { best = dist; at = i }
      }
      if (at) { keep.add(at); stack.push([lo, at], [at, hi]) }
    }
    if (keep.size < 3) return ''
    const segment = [...keep].sort((a, b) => a - b).map((i, k) => {
      const x = Number((xs[i] * 120 / part.w).toFixed(part.w > 60 ? 1 : 0))
      const y = Number((ys[i] * 100 / part.h).toFixed(part.h > 50 ? 1 : 0))
      return (k ? 'L' : 'M') + x + ' ' + y
    }).join('') + 'Z'
    if (segment.length <= maxPathLength) return segment
    if (!adapt) throw complex()
    return simplify(xs, ys, tolerance * 2)
  }
  for (const start of paths.keys()) while (paths.get(start)?.length) {
    const ring = [start]
    let p = start
    do {
      p = paths.get(p)!.pop()!
      ring.push(p)
    } while (p !== start)
    // Follow the middle of each pixel edge, which turns staircases into slopes. Dots keep their exact pixels.
    const from = (i: number) => ring.length <= 16 ? ring[i + 1] : ring[i]
    const xs = ring.slice(1).map((q, i) => (X(q) + X(from(i))) / 2), ys = ring.slice(1).map((q, i) => (Y(q) + Y(from(i))) / 2)
    xs.push(xs[0]); ys.push(ys[0])
    const segment = simplify(xs, ys, Math.max(part.h, part.w) > 300 && Math.min(part.h, part.w) > 20 ? 2 : 0.3)
    if (!segment) continue
    rings.push(segment)
  }
  const marks = packSketchRings(rings).map((d): SketchMark => ({ d, fill, stroke: 'none', width: 0 }))
  if (marks.length > maxSketchMarks) throw complex()
  return marks
}

function collectParts(mask: Uint8Array, width: number, height: number) {
  const s = width + 2, seen = new Uint8Array(mask.length)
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
  return parts
}

export function traceImage({ width, height, data }: Pick<ImageData, 'width' | 'height' | 'data'>, cutout = false): Trace {
  if (width * height > 2400000 || data.length !== width * height * 4) throw complex()
  const s = width + 2
  const palette = imageSketchPalette(data, width, cutout)
  function layer(label: number) {
    const mask = new Uint8Array(s * (height + 2))
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
      mask[(y + 1) * s + x + 1] = Number(palette.labels[y * width + x] === label)
    return mask
  }
  const mask = layer(1)
  const parts = collectParts(mask, width, height).flatMap(part => separateFrames(part, s))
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
  const scratch = new Uint8Array(mask.length)
  let bytes = 0
  for (const p of [...large, ...lines]) {
    const marks = outlines(p, s, scratch, imageInkColor(p.pixels, data, s), cutout)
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
        if (!shapes.includes(q) || q === p) return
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
  // Colors inside a shape become its fill. Coalesce the rest into editable tiles, which
  // keeps antialias fragments from becoming hundreds of separate Canvas nodes.
  const hosts = shapes.filter(p => regions[traced.indexOf(p)]?.kind !== 'Frame').sort((a, b) => a.w * a.h - b.w * b.h)
  const fills = new Map<Part, { color: number; part: Part }[]>()
  const tiles: { color: number; part: Part }[] = []
  for (let color = 1; color < palette.colors.length; color++) {
    const buckets = new Map<string, Part>()
    for (const part of collectParts(layer(color + 1), width, height)) {
      if (part.pixels.length < 24 || part.w < 3 || part.h < 3) continue
      const host = hosts.find(p => contains(p, part))
      const key = host ? 'shape:' + hosts.indexOf(host) : Math.floor((part.x + part.w / 2) / 400) + ':' + Math.floor((part.y + part.h / 2) / 400)
      const previous = buckets.get(key)
      if (previous && previous.pixels.length + part.pixels.length <= 80000) {
        const x = Math.min(previous.x, part.x), y = Math.min(previous.y, part.y)
        previous.w = Math.max(right(previous), right(part)) - x
        previous.h = Math.max(bottom(previous), bottom(part)) - y
        previous.x = x; previous.y = y
        previous.pixels.push(...part.pixels)
        continue
      }
      const bucket = { ...part, pixels: [...part.pixels] }
      buckets.set(previous ? key + ':' + buckets.size : key, bucket)
      if (host) fills.set(host, [...fills.get(host) ?? [], { color, part: bucket }])
      else tiles.push({ color, part: bucket })
    }
  }
  const addColor = (box: Box, marks: SketchMark[]) => {
    for (let i = 0; i < marks.length; i += maxSketchMarks) {
      const chunk = marks.slice(i, i + maxSketchMarks)
      bytes += JSON.stringify(chunk).length + 480
      if (bytes > 432000 || regions.length >= 380) throw complex()
      regions.push({ x: box.x, y: box.y, w: box.w, h: box.h, marks: chunk, kind: 'Color', label: 'Color ' + (regions.length + 1) })
    }
  }
  // The subject's own silhouette sits under its colors, so dropped fragments never leave holes.
  if (cutout) {
    const body = new Uint8Array(mask.length)
    for (let i = 0; i < palette.labels.length; i++) if (palette.labels[i]) body[(Math.floor(i / width) + 1) * s + i % width + 1] = 1
    for (const part of collectParts(body, width, height)) {
      if (part.pixels.length < 24 || part.w < 3 || part.h < 3) continue
      addColor(part, outlines(part, s, scratch, averageColor(part.pixels, data, s), cutout))
    }
  }
  for (const { color, part } of tiles) addColor(part, outlines(part, s, scratch, palette.colors[color], cutout))
  for (const [{ x, y, w, h }, layers] of fills) {
    // Paint broad fills first so smaller accents stay visible.
    layers.sort((a, b) => b.part.pixels.length - a.part.pixels.length)
    addColor({ x, y, w, h }, layers.flatMap(({ color, part }) => outlines({ ...part, x, y, w, h }, s, scratch, palette.colors[color], cutout)))
  }
  if (!regions.length) throw new Error('No distinct strokes found. Try a higher contrast diagram.')
  return { width, height, background: palette.background, regions, arrows }
}
