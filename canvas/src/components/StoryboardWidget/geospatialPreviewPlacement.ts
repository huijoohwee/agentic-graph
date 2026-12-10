type PreviewViewport = { left: number; right: number; top: number; bottom: number }
type PreviewConnector = {
  featureId: string
  svg: SVGSVGElement
  path: SVGPathElement
  target: HTMLElement | null
  refresh: () => void
  mutationObserver: MutationObserver
  targetObserver: MutationObserver | null
  resizeObserver: ResizeObserver | null
  onResize: () => void
}

const connectors = new WeakMap<HTMLElement, PreviewConnector>()

export function readGeospatialPreviewViewport(doc: Document, width: number, height: number): PreviewViewport {
  const pane = doc.querySelector<HTMLElement>('[aria-label="Workspace left pane"]')
  const rect = pane?.getBoundingClientRect()
  const left = rect && rect.width > 0 && rect.height > 0 && rect.left <= 8 && rect.right > 0 && rect.right < width
    ? rect.right
    : 0
  return { left: Math.max(0, Math.min(width, left)), right: width, top: 0, bottom: height }
}

export function findGeospatialPreviewTarget(doc: Document, featureId: string): HTMLElement | null {
  return [...doc.querySelectorAll<HTMLElement>('[data-kg-source-feature-id], [data-kg-graph-edge]')]
    .find(node => node.dataset.kgSourceFeatureId === featureId || node.dataset.kgGraphEdge === featureId) ?? null
}

export function positionGeospatialPreviewPanel(args: {
  base: { left: number; top: number }
  size: { width: number; height: number }
  viewport: PreviewViewport
  target: DOMRect | null
}): { left: number; top: number } {
  const { base, size, viewport, target } = args
  const inset = 8, gap = 16
  const minLeft = Math.min(viewport.right - inset, viewport.left + inset)
  const maxLeft = Math.max(minLeft, viewport.right - inset - size.width)
  const maxTop = Math.max(inset, viewport.bottom - inset - size.height)
  const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high))
  const safe = { left: clamp(base.left, minLeft, maxLeft), top: clamp(base.top, inset, maxTop) }
  if (!target) return safe
  const x = target.left + target.width / 2, y = target.top + target.height / 2
  const centeredTop = clamp(y - size.height / 2, inset, maxTop)
  const centeredLeft = clamp(x - size.width / 2, minLeft, maxLeft)
  const candidates: Array<{ left: number; top: number }> = []
  const right = target.right + gap, left = target.left - gap - size.width
  if (right >= minLeft && right <= maxLeft) candidates.push({ left: right, top: centeredTop })
  if (left >= minLeft && left <= maxLeft) candidates.push({ left, top: centeredTop })
  const above = target.top - gap - size.height, below = target.bottom + gap
  if (above >= inset && above <= maxTop) candidates.push({ left: centeredLeft, top: above })
  if (below >= inset && below <= maxTop) candidates.push({ left: centeredLeft, top: below })
  candidates.sort((a, b) =>
    Math.abs(a.left - base.left) + Math.abs(a.top - base.top)
    - Math.abs(b.left - base.left) - Math.abs(b.top - base.top),
  )
  return candidates[0] ?? safe
}

export function removeGeospatialPreviewConnector(panel: HTMLElement): void {
  const state = connectors.get(panel)
  if (!state) return
  state.mutationObserver.disconnect()
  state.targetObserver?.disconnect()
  state.resizeObserver?.disconnect()
  panel.ownerDocument.defaultView?.removeEventListener('resize', state.onResize)
  state.svg.remove()
  connectors.delete(panel)
}

export function fitGeospatialPreviewPanel(panel: HTMLElement, width: number, height: number): void {
  const surface = panel.querySelector<HTMLElement>('.kg-widget-selection-surface')
  if (!surface) return
  const frame = surface.querySelector<HTMLIFrameElement>('iframe')
  const chromeHeight = frame
    ? Math.max(0, surface.getBoundingClientRect().height - frame.getBoundingClientRect().height)
    : 0
  surface.style.width = `${width}px`
  surface.style.height = `${height}px`
  if (frame) frame.style.height = `${Math.max(1, height - chromeHeight)}px`
}

export function syncGeospatialPreviewConnector(panel: HTMLElement, featureId: string, width: number, height: number): void {
  if (!featureId || panel.hidden || !panel.isConnected) {
    removeGeospatialPreviewConnector(panel)
    return
  }
  let state = connectors.get(panel)
  if (state && state.featureId !== featureId) {
    removeGeospatialPreviewConnector(panel)
    state = undefined
  }
  if (!state) {
    const doc = panel.ownerDocument
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.classList.add('agentic-map-feature-edge')
    path.style.opacity = 'var(--agentic-map-emphasis-opacity, 1)'
    path.style.stroke = 'var(--kg-accent, #2563eb)'
    path.style.strokeWidth = '3px'
    path.style.strokeLinecap = 'round'
    svg.dataset.kgMapPreviewEdge = 'true'
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    Object.assign(svg.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', overflow: 'visible', pointerEvents: 'none', zIndex: '59' })
    svg.append(path)
    doc.body.append(svg)
    const mutationObserver = new MutationObserver(() => state?.refresh())
    const next = { featureId, svg, path, target: null, refresh: () => undefined, mutationObserver,
      targetObserver: null, resizeObserver: null, onResize: () => undefined } satisfies PreviewConnector
    next.refresh = () => {
      if (!panel.isConnected) { removeGeospatialPreviewConnector(panel); return }
      const target = findGeospatialPreviewTarget(doc, featureId)
      if (next.target !== target) {
        next.targetObserver?.disconnect()
        next.resizeObserver?.disconnect()
        next.target = target
        if (target) {
          next.targetObserver = new MutationObserver(() => next.refresh())
          next.targetObserver.observe(target, { attributes: true, attributeFilter: ['style'] })
          next.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => next.refresh()) : null
          next.resizeObserver?.observe(target)
          next.resizeObserver?.observe(panel)
          if (target.parentElement) mutationObserver.observe(target.parentElement, { childList: true })
        }
      }
      const pin = next.target?.getBoundingClientRect()
      if (!pin) { svg.style.display = 'none'; return }
      const card = panel.getBoundingClientRect(), x = pin.left + pin.width / 2, y = pin.top + pin.height / 2
      const endX = Math.max(card.left, Math.min(x, card.right)), endY = Math.max(card.top, Math.min(y, card.bottom))
      if (x >= card.left && x <= card.right && y >= card.top && y <= card.bottom) { svg.style.display = 'none'; return }
      const dx = endX - x, dy = endY - y, distance = Math.hypot(dx, dy) || 1, bend = Math.min(22, distance * .22)
      const controlX = (x + endX) / 2 - dy / distance * bend, controlY = (y + endY) / 2 + dx / distance * bend
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
      path.setAttribute('d', `M ${x} ${y} Q ${controlX} ${controlY} ${endX} ${endY}`)
      svg.style.display = x < 0 || y < 0 || x > width || y > height ? 'none' : 'block'
    }
    next.onResize = () => next.refresh()
    mutationObserver.observe(doc.body, { childList: true })
    doc.defaultView?.addEventListener('resize', next.onResize, { passive: true })
    connectors.set(panel, next)
    state = next
  }
  state.refresh()
}
