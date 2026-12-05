import { exportPngSnapshot } from '@/lib/graph/file'
import { captureVisibleCanvasPngBlobFromDom, readCanvasViewportSizeFromDom } from '@/lib/graph/svgSnapshot'
import type { UiToastInput } from '@/hooks/store/types'
import { writeAgenticOsCompanionOutputBlob } from '@/features/chat/chatHistoryWorkspace.output'

const rasterizeFullBoundsSvgToPngBlob = async (svgMarkup: string): Promise<Blob | null> => {
  const trimmed = String(svgMarkup || '').trim()
  if (!trimmed || typeof document === 'undefined' || typeof Image === 'undefined') return null
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(trimmed, 'image/svg+xml')
    const root = doc.documentElement
    const vbParts = String(root?.getAttribute('viewBox') || '').trim().split(/[ ,]+/).map(Number)
    const fallback = readCanvasViewportSizeFromDom()
    const rawW = Number(root?.getAttribute('width')) || (vbParts.length === 4 ? vbParts[2] : fallback.w)
    const rawH = Number(root?.getAttribute('height')) || (vbParts.length === 4 ? vbParts[3] : fallback.h)
    const width = Math.max(1, Math.min(8192, Math.ceil(Number.isFinite(rawW) && rawW > 0 ? rawW : fallback.w)))
    const height = Math.max(1, Math.min(8192, Math.ceil(Number.isFinite(rawH) && rawH > 0 ? rawH : fallback.h)))
    const svgBlob = new Blob([trimmed], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(svgBlob)
    try {
      const img = new Image()
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error('svg rasterize failed'))
        img.src = url
      })
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(img, 0, 0, width, height)
      return await new Promise<Blob | null>(resolve => canvas.toBlob(blob => resolve(blob), 'image/png'))
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    return null
  }
}

export async function exportCanvasPng(args: {
  exportBaseName: string
  activeDocumentPath?: string | null
  pushUiToast: (toast: UiToastInput) => void
  getStore: () => {
    captureCanvasPngSnapshot: (mode?: '2d' | '3d', pixelRatio?: number) => Promise<Blob | null>
    captureCanvasSvgSnapshot?: (mode?: '2d' | '3d') => Promise<string | null>
    renderMediaAsNodes?: unknown
  }
}): Promise<void> {
  try {
    const suggested = `${args.exportBaseName}.png`
    const store = args.getStore()
    // Prefer full-bounds canvas snapshot (unclipped diagram bbox) before viewport DOM fallback.
    let rawPng = await store.captureCanvasPngSnapshot(undefined, 2)
    if (!rawPng && typeof store.captureCanvasSvgSnapshot === 'function') {
      const fullSvg = await store.captureCanvasSvgSnapshot()
      if (fullSvg) {
        rawPng = await rasterizeFullBoundsSvgToPngBlob(fullSvg)
      }
    }
    if (!rawPng) {
      rawPng = await captureVisibleCanvasPngBlobFromDom()
    }
    if (!rawPng) {
      args.pushUiToast({ id: 'export-png-missing-canvas', kind: 'warning', message: 'No canvas PNG snapshot available.' })
      return
    }
    const pngBlob = String(rawPng.type || '').trim() === 'image/png'
      ? rawPng
      : new Blob([await rawPng.arrayBuffer()], { type: 'image/png' })
    await exportPngSnapshot(pngBlob, suggested)
    await writeAgenticOsCompanionOutputBlob({
      workspacePath: args.activeDocumentPath,
      extension: 'png',
      blob: pngBlob,
    })
  } catch {
    void 0
  }
}
