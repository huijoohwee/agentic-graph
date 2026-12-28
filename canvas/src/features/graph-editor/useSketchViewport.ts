import React from 'react'

export type ViewBox = readonly [x: number, y: number, w: number, h: number]
const MAX_ZOOM = 24

// Zoom and pan a drawing inside a scrollable dialog. Plain scrolling still moves the dialog
// until the drawing is zoomed in.
export function useSketchViewport(ref: React.RefObject<SVGSVGElement | null>, width: number, height: number, base: ViewBox) {
  const [manual, setManual] = React.useState<ViewBox | null>(null)
  const box = manual ?? base
  const live = React.useRef(box)
  live.current = box
  const zoomed = box[2] < width - 1 || box[3] < height - 1
  const dragged = React.useRef(false)

  const move = React.useCallback((x: number, y: number, w: number, h: number) => {
    const next = [Math.max(0, Math.min(width - w, x)), Math.max(0, Math.min(height - h, y)), w, h].map(Math.round)
    live.current = next as unknown as ViewBox
    setManual(live.current)
  }, [width, height])
  const zoomBy = React.useCallback((factor: number, at?: DOMPoint) => {
    const [x, y, w, h] = live.current
    const cx = at?.x ?? x + w / 2, cy = at?.y ?? y + h / 2
    const scale = Math.max(1 / MAX_ZOOM, Math.min(1, Math.max(w / width, h / height) / factor))
    const nw = width * scale, nh = height * scale
    move(cx - (cx - x) * nw / w, cy - (cy - y) * nh / h, nw, nh)
  }, [width, height, move])

  React.useEffect(() => {
    const svg = ref.current
    if (!svg) return
    const point = (event: MouseEvent) => {
      const matrix = svg.getScreenCTM()
      return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : undefined
    }
    const wheel = (event: WheelEvent) => {
      const [x, y, w, h] = live.current
      const pinch = event.ctrlKey || event.metaKey
      if (!pinch && w >= width - 1 && h >= height - 1) return
      event.preventDefault()
      if (pinch) return zoomBy(Math.exp(-event.deltaY / 200), point(event))
      const unit = 1 / (svg.getScreenCTM()?.a || 1)
      move(x + event.deltaX * unit, y + event.deltaY * unit, w, h)
    }
    let drag: { id: number; x: number; y: number; box: ViewBox; unit: number } | null = null
    const down = (event: PointerEvent) => {
      dragged.current = false
      const [, , w, h] = live.current
      if (!event.isPrimary || event.button !== 0 || (w >= width - 1 && h >= height - 1)) return
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, box: live.current, unit: 1 / (svg.getScreenCTM()?.a || 1) }
    }
    const pan = (event: PointerEvent) => {
      if (drag?.id !== event.pointerId) return
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (!dragged.current && Math.hypot(dx, dy) < 4) return
      if (!dragged.current) svg.setPointerCapture(event.pointerId)
      dragged.current = true
      const [x, y, w, h] = drag.box
      move(x - dx * drag.unit, y - dy * drag.unit, w, h)
    }
    const up = () => { drag = null }
    svg.addEventListener('wheel', wheel, { passive: false })
    svg.addEventListener('pointerdown', down)
    svg.addEventListener('pointermove', pan)
    svg.addEventListener('pointerup', up)
    svg.addEventListener('pointercancel', up)
    return () => {
      svg.removeEventListener('wheel', wheel)
      svg.removeEventListener('pointerdown', down)
      svg.removeEventListener('pointermove', pan)
      svg.removeEventListener('pointerup', up)
      svg.removeEventListener('pointercancel', up)
    }
  }, [ref, width, height, move, zoomBy])

  return { box, zoomed, zoomBy, reset: () => setManual(null), wasDragged: () => dragged.current }
}
