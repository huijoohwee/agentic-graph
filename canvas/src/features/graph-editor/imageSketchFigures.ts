import { maxPathLength, maxSketchMarks, packSketchRings, type SketchMark } from '@/lib/graph/canvasSketch'
import { sameInk } from './canvasSketchFigures'
import type { Box } from './imageSketchFrames'
import type { Region, Trace } from './imageSketchTrace'

const isShape = (r: Region) => r.kind === 'Box' || r.kind === 'Oval' || r.kind === 'Diamond'
const isContent = (r: Region) => r.kind === 'Ink' || r.kind === 'Line' || r.kind === 'Color'
export const inside = (outer: Box, inner: Box, slack = 0) => inner.x >= outer.x - slack && inner.y >= outer.y - slack &&
  inner.x + inner.w <= outer.x + outer.w + slack && inner.y + inner.h <= outer.y + outer.h + slack

// Assign ink, rules and fills to the smallest shape around them, so a step moves as one figure.
// `fixed` regions keep their own identity because a connector ends on them.
export function shapeContents({ regions }: Trace, included: ReadonlySet<number>, fixed: ReadonlySet<number>) {
  const shapes = [...included].filter(i => isShape(regions[i])).sort((a, b) => regions[a].w * regions[a].h - regions[b].w * regions[b].h)
  const contents = new Map<number, number[]>()
  for (const i of included) {
    if (fixed.has(i) || !isContent(regions[i])) continue
    const host = shapes.find(j => inside(regions[j], regions[i], 2))
    if (host !== undefined) contents.set(host, [...contents.get(host) ?? [], i])
  }
  for (const [host, members] of contents) if (!figureMarks(regions, host, members)) contents.delete(host)
  return contents
}

// Move a traced region's rings into the coordinate space of its shape.
function place(region: Region, to: Box): SketchMark[] {
  const scale = (value: string, start: number, size: number, origin: number, extent: number, range: number) =>
    Number(((start - origin) * range / extent + Number(value) * size / extent).toFixed(1))
  const layers: { fill: string; rings: string[] }[] = []
  for (const { d, fill } of region.marks) {
    if (layers.at(-1)?.fill !== fill) layers.push({ fill, rings: [] })
    layers.at(-1)!.rings.push(...d.match(/M[^Z]+Z/g)!.map(ring => ring.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) =>
      scale(x, region.x, region.w, to.x, to.w, 120) + ' ' + scale(y, region.y, region.h, to.y, to.h, 100))))
  }
  return layers.flatMap(({ fill, rings }) => packSketchRings(rings).map(d => ({ d, fill, stroke: 'none', width: 0 })))
}

// Paint fills, then the outline, then the ink. Return null when the result exceeds a sketch's limits.
export function figureMarks(regions: Region[], host: number, members: number[]): SketchMark[] | null {
  const fills = members.filter(i => regions[i].kind === 'Color'), ink = members.filter(i => regions[i].kind !== 'Color')
  const placed = (ids: number[]) => ids.flatMap(i => place(regions[i], regions[host]))
  const marks = [...placed(fills), ...regions[host].marks, ...placed(ink)]
  return marks.length <= maxSketchMarks && marks.every(mark => mark.d.length <= maxPathLength) ? marks : null
}

export function figureLabel(regions: Region[], labels: ReadonlyMap<number, string>, host: number, members: number[] = []) {
  const named = (i: number) => labels.get(i)?.trim() || ''
  const text = members.filter(named).sort((a, b) => regions[a].y - regions[b].y || regions[a].x - regions[b].x).map(named).join(' ')
  return named(host) || text.slice(0, 100) || regions[host].label
}

// Find repeated decoration, such as a watermark, by its kind and drawn color.
export function similarRegions({ regions }: Trace, selected: number) {
  const { kind, marks } = regions[selected]
  return regions.flatMap((r, i) => r.kind === kind && sameInk(r.marks[0].fill, marks[0].fill, 24) ? [i] : [])
}
