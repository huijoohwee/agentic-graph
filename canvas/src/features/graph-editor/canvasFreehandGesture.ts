import { pointer, zoomTransform } from 'd3'
import { isSpacePanHeld } from '@/lib/canvas/space-pan'
import { maxStrokePoints, type SketchPoint } from '@/lib/graph/canvasSketch'
import { markGraphCanvasUserInteracted } from '@/components/GraphCanvas/userInteractionFlag'
import { useGraphStore } from '@/hooks/useGraphStore'
import { authorCanvasTool, isSketchFigure, type ToolIntent } from './authorCanvasTool'
import { isShapeKind, shapeOutline, useSketchTools, type SketchStyle, type SketchToolId } from './canvasSketchFigures'

const SVG = 'http://www.w3.org/2000/svg'
const defaults = { text: [160, 40], note: [180, 140], shape: [160, 110] } as const
type Active = {
  id: number; tool: SketchToolId; style: SketchStyle; points: SketchPoint[]; start: SketchPoint; end: SketchPoint
  revision: number; document: string | null; preview: SVGElement; erased: Map<string, SVGElement>; transform: ReturnType<typeof zoomTransform>
}

// Draw with the shared sketch tool: ink a stroke, drag out a shape, place text or a note, or erase figures.
export function bindCanvasFreehand(svg: SVGSVGElement, report: (text: string) => void) {
  let active: Active | null = null
  const clear = () => {
    if (!active) return
    const { preview, id, erased } = active
    active = null
    preview.remove()
    for (const figure of erased.values()) figure.style.opacity = ''
    if (svg.hasPointerCapture(id)) svg.releasePointerCapture(id)
  }
  const frame = ({ start, end, tool, transform }: Active) => {
    const width = Math.abs(end[0] - start[0]), height = Math.abs(end[1] - start[1])
    // A click or a tiny drag places a default size.
    if (Math.max(width, height) * transform.k >= 8) {
      return { x: (start[0] + end[0]) / 2, y: (start[1] + end[1]) / 2, width: Math.max(16, width), height: Math.max(16, height) }
    }
    const [w, h] = tool === 'text' || tool === 'note' ? defaults[tool] : defaults.shape
    return { x: start[0], y: start[1], width: w, height: h }
  }
  const erase = (event: PointerEvent, { erased }: Active) => {
    for (const hit of document.elementsFromPoint(event.clientX, event.clientY)) {
      const figure = hit.closest<SVGElement>('[data-kg-node-shape="sketch"][data-node-id]')
      const id = figure?.getAttribute('data-node-id')
      if (!figure || !id || erased.has(id)) continue
      const node = useGraphStore.getState().graphData?.nodes.find(n => n.id === id)
      if (!node || !isSketchFigure(node)) continue
      figure.style.opacity = '0.25'
      erased.set(id, figure)
      break
    }
  }
  const sample = (event: PointerEvent) => {
    if (!active) return
    const { transform, preview, points, tool } = active
    const p = transform.invert(pointer(event, svg)) as SketchPoint
    active.end = p
    if (tool === 'eraser') return erase(event, active)
    if (tool !== 'pen') {
      const { x, y, width, height } = frame(active)
      const [left, top] = transform.apply([x - width / 2, y - height / 2])
      preview.setAttribute('transform', `translate(${left} ${top}) scale(${width * transform.k / 120} ${height * transform.k / 100})`)
      return
    }
    const last = points.at(-1)
    if (last && Math.hypot(last[0] - p[0], last[1] - p[1]) * transform.k < 2) return
    if (points.length === maxStrokePoints) active.points = points.filter((_, i) => i % 2 === 0)
    active.points.push(p)
    preview.setAttribute('points', active.points.map(v => transform.apply(v).join(',')).join(' '))
  }
  const down = (event: PointerEvent) => {
    const { tool, style } = useSketchTools.getState()
    if (!tool || !event.isPrimary || event.button !== 0 || isSpacePanHeld() || active) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const state = useGraphStore.getState()
    if (state.canvasAuthoringTurn) return
    markGraphCanvasUserInteracted(svg)
    const preview = document.createElementNS(SVG, tool === 'pen' ? 'polyline' : 'path')
    const attributes = { fill: 'none', stroke: style.color, 'stroke-width': String(style.width), 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      'stroke-opacity': String(style.opacity), 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' }
    for (const [name, value] of Object.entries(attributes)) preview.setAttribute(name, value)
    if (tool !== 'pen' && tool !== 'eraser') preview.setAttribute('d', shapeOutline(isShapeKind(tool) ? tool : 'rectangle'))
    svg.append(preview)
    const transform = zoomTransform(svg), start = transform.invert(pointer(event, svg)) as SketchPoint
    active = { id: event.pointerId, tool, style, points: [], start, end: start, erased: new Map(), revision: state.graphDataRevision,
      document: state.markdownDocumentName, preview, transform }
    svg.setPointerCapture(event.pointerId)
    sample(event)
  }
  const move = (event: PointerEvent) => {
    if (active?.id !== event.pointerId) return
    event.stopImmediatePropagation()
    sample(event)
  }
  // The browser sends a click after the drag, often once the tool has switched back to Select.
  // Without this the canvas reads it as a background click and drops the new selection.
  const consumeClick = () => {
    const swallow = (event: Event) => event.stopImmediatePropagation()
    svg.addEventListener('click', swallow, { capture: true, once: true })
    window.addEventListener('pointerdown', () => svg.removeEventListener('click', swallow, true), { capture: true, once: true })
  }
  const up = (event: PointerEvent) => {
    if (!active || active.id !== event.pointerId) return
    event.stopImmediatePropagation()
    consumeClick()
    sample(event)
    const { points, tool, style, document, revision, erased } = active, box = frame(active)
    clear()
    const state = useGraphStore.getState()
    if (state.markdownDocumentName !== document || state.graphDataRevision !== revision) return report('Canvas changed. Draw it again.')
    if (tool === 'pen' ? points.length < 2 : tool === 'eraser' && !erased.size) return
    const intent: ToolIntent = tool === 'eraser' ? { tool: 'erase', ids: [...erased.keys()] }
      : tool === 'pen' ? { tool: 'stroke', points, opacity: style.opacity,
        pen: { stroke: style.color, width: style.width, ...(style.line === 'solid' ? {} : { dash: style.line }) } }
        : { tool, frame: box, style }
    void authorCanvasTool(intent).then(id => {
      report(tool === 'pen' ? 'Added freehand stroke.' : tool === 'eraser' ? 'Erased ' + erased.size + (erased.size === 1 ? ' figure.' : ' figures.') : 'Added ' + tool + '.')
      if (tool === 'pen' || tool === 'eraser' || typeof id !== 'string') return
      // Return to selection so a new shape can be named, moved or restyled at once.
      useSketchTools.getState().setTool(null)
      const current = useGraphStore.getState()
      current.setGraphEditorToolId('select')
      current.setSelectionSource('canvas')
      current.selectNode(id)
    }).catch(e => report(String(e.message ?? e)))
  }
  const cancel = (event: PointerEvent) => { if (active?.id === event.pointerId) clear() }
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') clear() }
  const { touchAction, cursor } = svg.style
  svg.style.touchAction = 'none'
  svg.style.cursor = 'crosshair'
  svg.dataset.kgFreehandReady = 'true'
  svg.addEventListener('pointerdown', down, true)
  svg.addEventListener('pointermove', move, true)
  svg.addEventListener('pointerup', up, true)
  svg.addEventListener('pointercancel', cancel)
  svg.addEventListener('lostpointercapture', cancel)
  window.addEventListener('keydown', escape)
  return () => {
    clear()
    svg.style.touchAction = touchAction
    svg.style.cursor = cursor
    delete svg.dataset.kgFreehandReady
    svg.removeEventListener('pointerdown', down, true)
    svg.removeEventListener('pointermove', move, true)
    svg.removeEventListener('pointerup', up, true)
    svg.removeEventListener('pointercancel', cancel)
    svg.removeEventListener('lostpointercapture', cancel)
    window.removeEventListener('keydown', escape)
  }
}
