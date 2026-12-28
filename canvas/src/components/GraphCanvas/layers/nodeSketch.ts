import type { Selection } from 'd3'
import type { GraphNode } from '@/lib/graph/types'
import { getVisualOpacity } from '@/components/GraphCanvas/helpers'
import { readNodeSketch, type Sketch, type SketchMark } from '@/lib/graph/canvasSketch'

// Announce a moved figure without importing the author. Read-only pages share this renderer and must not load the
// editing and workspace modules. The mounted editor supplies the save.
export type DrawnMove = { id: string; x: number; y: number }
let saveDrawnMove: ((move: DrawnMove) => void) | null = null
export function onDrawnMove(save: (move: DrawnMove) => void) {
  saveDrawnMove = save
  return () => { if (saveDrawnMove === save) saveDrawnMove = null }
}
export const announceDrawnMove = (move: DrawnMove) => saveDrawnMove?.(move)

// Round caps extend each dash by the line width, so a dot is a zero-length dash.
const dashes = ({ dash, width }: SketchMark) => dash === 'dashed' ? width * 2 + ' ' + width * 2.5 : dash === 'dotted' ? '0 ' + width * 2 : null

export function drawNodeSketch(svg: Selection<SVGSVGElement, GraphNode, null, undefined>, node: GraphNode, sketch: Sketch) {
  svg.attr('viewBox', '0 0 120 100').attr('preserveAspectRatio', 'none').attr('data-kg-node-shape', 'sketch')
    .attr('opacity', getVisualOpacity(node))
  svg.append('title').text(node.label || node.id)
  svg.append('rect').attr('width', 120).attr('height', 100).attr('fill', 'transparent').attr('stroke', 'none')
  svg.selectAll('path').data(sketch.marks).enter().append('path').attr('d', mark => mark.d)
    .attr('fill', mark => mark.fill).attr('stroke', mark => mark.stroke).attr('stroke-width', mark => mark.width)
    .attr('stroke-dasharray', dashes).attr('stroke-linejoin', 'round').attr('stroke-linecap', 'round')
    .attr('vector-effect', sketch.caption ? null : 'non-scaling-stroke')
  if (sketch.caption) svg.append('text').attr('x', 60).attr('y', 96).attr('text-anchor', 'middle')
    .attr('font-size', 9).attr('font-weight', 600).attr('stroke', 'none').attr('fill', 'var(--kg-canvas-label-fill)')
    .text(node.label || node.id)
}

// Simulation seeding can move even a single stroke. Restore explicitly drawn
// coordinates before fitting the viewport, and hold them during later ticks.
export function captureSketchPositions(nodes: GraphNode[]) {
  const positions: { node: GraphNode; x: number; y: number }[] = []
  for (const node of nodes) {
    if (node.properties?.['visual:sketch'] && Number.isFinite(node.x) && Number.isFinite(node.y) && readNodeSketch(node))
      positions.push({ node, x: node.x!, y: node.y! })
  }
  if (!positions.length) return null
  return () => {
    for (const { node, x, y } of positions) Object.assign(node, { x, y, fx: x, fy: y, vx: 0, vy: 0 })
  }
}
