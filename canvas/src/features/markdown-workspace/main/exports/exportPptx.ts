import { saveBlobWithPicker, downloadBlob } from '@/lib/graph/save'
import { resolveHref } from '@/features/markdown/ui/markdownPreviewLinks'
import type { UiToastInput } from '@/hooks/store/types'
import type { SlideAssets } from 'grph-shared/presentation/index'

/** Read the deck's local pictures and videos from this app's own origin. Remote files are never fetched. */
export async function loadDeckAssetsFromApp(args: {
  sources: readonly string[]
  activeDocumentPath: string
  maxBytes: number
  origin?: string
  fetchImpl?: typeof fetch
}): Promise<SlideAssets> {
  if (args.sources.length === 0) return {}
  const origin = args.origin ?? window.location.origin
  const load = args.fetchImpl ?? fetch
  const loaded = await Promise.all(args.sources.map(async source => {
    try {
      const url = new URL(resolveHref(source, args.activeDocumentPath), origin)
      if (url.origin !== new URL(origin).origin) return null
      const response = await load(url.toString(), { credentials: 'same-origin' })
      if (!response.ok || Number(response.headers.get('content-length') || 0) > args.maxBytes) return null
      const bytes = new Uint8Array(await response.arrayBuffer())
      return bytes.length > 0 && bytes.length <= args.maxBytes ? [source, bytes] as const : null
    } catch {
      return null
    }
  }))
  return Object.fromEntries(loaded.filter(entry => entry !== null))
}

export async function exportDeckPptx(args: {
  exportBaseName: string
  activeDocumentPath: string
  text: string
  pushUiToast: (toast: UiToastInput) => void
}): Promise<void> {
  try {
    const { ASSET_LIMITS, buildPresentationArtifactFromMarkdown, listSlideAssetSources } = await import('grph-shared/presentation/index')
    const assets = await loadDeckAssetsFromApp({ sources: listSlideAssetSources(args.text), activeDocumentPath: args.activeDocumentPath, maxBytes: ASSET_LIMITS.bytesPerFile })
    const deck = buildPresentationArtifactFromMarkdown({ markdown: args.text, assets })
    const blob = new Blob([deck.bytes], { type: deck.mimeType })
    const name = `${args.exportBaseName}.pptx`
    const saved = await saveBlobWithPicker(blob, name, { description: 'PowerPoint', accept: { [deck.mimeType]: ['.pptx'] } })
    if (saved === '') return
    if (!saved) downloadBlob(blob, name)
    if (deck.findings.length === 0) return
    const [first, ...rest] = deck.findings
    args.pushUiToast({
      id: 'export-pptx-findings',
      kind: 'warning',
      message: `Exported ${deck.slides.length} slides. Check slide ${first.slideIndex + 1}: ${first.message}${rest.length > 0 ? ` (${rest.length} more)` : ''}`,
    })
  } catch (error) {
    args.pushUiToast({ id: 'export-pptx-failed', kind: 'error', message: `PowerPoint export failed: ${error instanceof Error ? error.message : 'unknown error'}` })
  }
}
