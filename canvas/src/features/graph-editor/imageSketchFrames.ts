// Separate rectangles from the strokes that touch or cross them. A connector drawn up to
// a border joins every shape it meets into one connected component.
export type Box = { x: number; y: number; w: number; h: number }
export type Part = Box & { pixels: number[] }
type Line = { at: number; lo: number; hi: number; half: number }
type Rect = { left: Line; right: Line; top: Line; bottom: Line }

const WINDOW = 5, MIN_RUN = 12, MAX_LINES = 240

// Find straight runs through a sliding window, which tolerates hand-drawn wobble.
function straightLines(grid: Uint8Array, w: number, h: number, vertical: boolean): Line[] {
  const length = vertical ? h : w, depth = vertical ? w : h
  const at = (i: number, j: number) => grid[vertical ? i * w + j : j * w + i]
  const count = new Uint8Array(length)
  type Open = Line & { first: number; last: number; weight: number }
  let open: Open[] = []
  const lines: Line[] = []
  const close = (line: Open) => {
    const drawn = line.last - line.first + 2 - WINDOW
    lines.push({ at: line.at, lo: line.lo, hi: line.hi, half: Math.max(3, Math.ceil(drawn / 2) + 2) })
  }
  for (let j = 0; j < depth + WINDOW; j++) {
    for (let i = 0; i < length; i++) {
      if (j < depth) count[i] += at(i, j)
      if (j >= WINDOW) count[i] -= at(i, j - WINDOW)
    }
    for (let i = 0; i < length; i++) {
      if (!count[i]) continue
      const lo = i
      let hi = i, weight = 0
      for (; i < length && i - hi <= 2; i++) if (count[i]) { hi = i; weight += count[i] }
      if (hi - lo < MIN_RUN) continue
      const line = open.find(o => o.last === j - 1 && Math.min(hi, o.hi) - Math.max(lo, o.lo) > .6 * Math.max(hi - lo, o.hi - o.lo))
      if (!line) { open.push({ at: j - 2, lo, hi, half: 0, first: j, last: j, weight }); continue }
      line.last = j
      if (weight > line.weight) Object.assign(line, { at: j - 2, lo, hi, weight })
    }
    for (const line of open) if (line.last < j) close(line)
    open = open.filter(line => line.last === j)
  }
  open.forEach(close)
  // A long border can drift by a few pixels and leave the window. Join its pieces.
  const merged: Line[] = []
  for (const line of lines.sort((a, b) => a.lo - b.lo || b.hi - a.hi)) {
    const host = merged.find(m => Math.abs(m.at - line.at) <= 8 && line.lo - m.hi <= 12)
    if (!host) { merged.push(line); continue }
    const near = Math.min(host.at - host.half, line.at - line.half), far = Math.max(host.at + host.half, line.at + line.half)
    if (far - near > 24) { merged.push(line); continue }
    host.at = Math.round((near + far) / 2)
    host.half = Math.ceil((far - near) / 2)
    host.hi = Math.max(host.hi, line.hi)
  }
  return merged
}

function rectangles(grid: Uint8Array, w: number, h: number): Rect[] {
  const rows = straightLines(grid, w, h, false), columns = straightLines(grid, w, h, true)
  if (rows.length > MAX_LINES || columns.length > MAX_LINES) return []
  const found: Rect[] = []
  for (const top of rows) for (const bottom of rows) {
    const height = bottom.at - top.at
    if (height < 18) continue
    const radius = Math.min(40, height * .5)
    if (Math.abs(top.lo - bottom.lo) > radius || Math.abs(top.hi - bottom.hi) > radius) continue
    // Rounded corners shorten each run. Both ends must still meet the same border.
    const spans = (c: Line) => c.lo >= top.at - 5 && c.lo - top.at <= radius && c.hi <= bottom.at + 5 && bottom.at - c.hi <= radius
    const meets = (gap: number) => gap >= -5 && gap <= radius
    const left = columns.find(c => spans(c) && meets(top.lo - c.at) && meets(bottom.lo - c.at))
    const right = columns.find(c => spans(c) && meets(c.at - top.hi) && meets(c.at - bottom.hi))
    if (left && right && right.at - left.at >= 32) found.push({ left, right, top, bottom })
  }
  const sides = ['left', 'right', 'top', 'bottom'] as const
  // Neighboring outlines can offer two parallel borders. Keep the one its corners meet.
  const slack = ({ left, right, top, bottom }: Rect) => [left.lo - top.at, right.lo - top.at, bottom.at - left.hi, bottom.at - right.hi,
    top.lo - left.at, bottom.lo - left.at, right.at - top.hi, right.at - bottom.hi].reduce((sum, gap) => sum + Math.abs(gap), 0)
  const fits = found.filter(r => !found.some(o => sides.filter(side => o[side] === r[side]).length === 3 && slack(o) < slack(r)))
  const area = (r: Rect) => (r.right.at - r.left.at) * (r.bottom.at - r.top.at)
  const kept: Rect[] = []
  for (const r of fits.sort((a, b) => area(b) - area(a))) {
    // Grid cells share borders with their outline. Keep the outline, and keep aligned neighbors.
    const overlaps = (o: Rect, vertical: boolean) => vertical
      ? Math.min(o.bottom.at, r.bottom.at) - Math.max(o.top.at, r.top.at) > 6
      : Math.min(o.right.at, r.right.at) - Math.max(o.left.at, r.left.at) > 6
    const shared = (o: Rect) => sides.filter(side => Math.abs(o[side].at - r[side].at) <= 6 && overlaps(o, side === 'left' || side === 'right')).length
    if (!kept.some(o => shared(o) > 1)) kept.push(r)
  }
  return kept
}

function measure(pixels: number[], stride: number): Part {
  let x = Infinity, y = Infinity, right = 0, bottom = 0
  for (const p of pixels) {
    const px = p % stride - 1, py = Math.floor(p / stride) - 1
    x = Math.min(x, px); y = Math.min(y, py); right = Math.max(right, px); bottom = Math.max(bottom, py)
  }
  return { x, y, w: right - x + 1, h: bottom - y + 1, pixels }
}

export function separateFrames(part: Part, stride: number): Part[] {
  const { x, y, w, h, pixels } = part
  if (w < 40 || h < 22 || pixels.length > w * h * .5) return [part]
  const grid = new Uint8Array(w * h)
  const cell = (p: number) => (Math.floor(p / stride) - 1 - y) * w + p % stride - 1 - x
  for (const p of pixels) grid[cell(p)] = 1
  const rects = rectangles(grid, w, h)
  if (!rects.length) return [part]

  // Label border pixels, leaving everything else to be regrouped.
  const owner = new Int16Array(w * h).fill(-1)
  const near = (line: Line, value: number) => Math.abs(value - line.at) <= line.half
  const borderOf = (px: number, py: number) => rects.findIndex(({ left, right, top, bottom }) => {
    if (px < left.at - left.half || px > right.at + right.half || py < top.at - top.half || py > bottom.at + bottom.half) return false
    if (near(top, py) || near(bottom, py) || near(left, px) || near(right, px)) return true
    const cornerX = px < top.lo || px < bottom.lo || px > top.hi || px > bottom.hi
    const cornerY = py < left.lo || py < right.lo || py > left.hi || py > right.hi
    return cornerX && cornerY
  })
  for (const p of pixels) {
    const c = cell(p)
    owner[c] = borderOf(c % w, Math.floor(c / w))
  }

  const group = new Int32Array(w * h).fill(-1)
  const strokes: number[][] = []
  for (const p of pixels) {
    if (owner[cell(p)] >= 0 || group[cell(p)] >= 0) continue
    const stroke = [p]
    group[cell(p)] = strokes.length
    for (let i = 0; i < stroke.length; i++) {
      const q = stroke[i], cx = q % stride - 1 - x, cy = Math.floor(q / stride) - 1 - y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy, n = ny * w + nx
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || !grid[n] || owner[n] >= 0 || group[n] >= 0) continue
        group[n] = strokes.length
        stroke.push(q + dy * stride + dx)
      }
    }
    strokes.push(stroke)
  }

  // Rejoin a stroke that continues on the far side of a border.
  const root = strokes.map((_, i) => i)
  const find = (i: number): number => root[i] === i ? i : root[i] = find(root[i])
  const bridges: { stroke: number; cells: number[] }[] = []
  const cross = (line: Line, lo: number, hi: number, vertical: boolean) => {
    const before = line.at - line.half - 1, after = line.at + line.half + 1
    if (before < 0 || after >= (vertical ? w : h)) return
    const index = (i: number, j: number) => vertical ? i * w + j : j * w + i
    for (let i = Math.max(0, lo); i <= Math.min(hi, (vertical ? h : w) - 1); i++) {
      const a = group[index(i, before)]
      if (a < 0) continue
      for (let k = Math.max(0, i - 2); k <= Math.min((vertical ? h : w) - 1, i + 2); k++) {
        const b = group[index(k, after)]
        if (b < 0) continue
        root[find(b)] = find(a)
        const cells = []
        for (let j = before + 1; j < after; j++) if (grid[index(i, j)]) cells.push(index(i, j))
        bridges.push({ stroke: a, cells })
        break
      }
    }
  }
  for (const { left, right, top, bottom } of rects) {
    cross(top, left.at, right.at, false); cross(bottom, left.at, right.at, false)
    cross(left, top.at, bottom.at, true); cross(right, top.at, bottom.at, true)
  }

  const toPixel = (c: number) => (Math.floor(c / w) + y + 1) * stride + c % w + x + 1
  const joined = new Map<number, Set<number>>()
  strokes.forEach((stroke, i) => {
    const target = joined.get(find(i)) ?? new Set<number>()
    for (const p of stroke) target.add(p)
    joined.set(find(i), target)
  })
  for (const { stroke, cells } of bridges) for (const c of cells) joined.get(find(stroke))!.add(toPixel(c))

  const borders: number[][] = rects.map(() => [])
  for (const p of pixels) if (owner[cell(p)] >= 0) borders[owner[cell(p)]].push(p)
  const separate: Part[] = []
  for (const stroke of joined.values()) {
    const s = measure([...stroke], stride)
    // Ragged border pixels stay with the border they grew from.
    const host = rects.findIndex(({ left, right, top, bottom }) => {
      const outsideX = Math.max(left.at - (s.x - x), s.x - x + s.w - right.at), outsideY = Math.max(top.at - (s.y - y), s.y - y + s.h - bottom.at)
      const inside = outsideX < -14 && outsideY < -14
      return Math.max(s.w, s.h) < 24 && Math.min(s.w, s.h) < 9 && !inside && outsideX < 12 && outsideY < 12
    })
    if (host >= 0) borders[host].push(...s.pixels)
    else separate.push(s)
  }
  const frames = borders.map(border => measure(border, stride))
  // Table rules and chart axes stay with their outline unless a stroke leaves it.
  const leaves = separate.some(s => frames.every(f => s.x < f.x || s.y < f.y || s.x + s.w > f.x + f.w || s.y + s.h > f.y + f.h))
  return frames.length > 1 || leaves ? [...frames, ...separate] : [part]
}
