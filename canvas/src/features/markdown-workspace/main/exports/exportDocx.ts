import { saveBlobWithPicker, downloadBlob } from '@/lib/graph/save'
import type { UiToastInput } from '@/hooks/store/types'
import { loadDeckAssetsFromApp } from './exportPptx'

/** Save Markdown as a Word file with its pictures, comments and tracked changes. Nothing leaves the browser. */
export async function exportDocumentDocx(args: {
  exportBaseName: string
  activeDocumentPath: string
  text: string
  pushUiToast: (toast: UiToastInput) => void
}): Promise<void> {
  try {
    const { ASSET_LIMITS, buildDocumentFromMarkdown, listSlideAssetSources } = await import('grph-shared/document/index')
    const assets = await loadDeckAssetsFromApp({ sources: listSlideAssetSources(args.text), activeDocumentPath: args.activeDocumentPath, maxBytes: ASSET_LIMITS.bytesPerFile })
    const built = buildDocumentFromMarkdown({ markdown: args.text, assets })
    const blob = new Blob([built.bytes], { type: built.mimeType }), name = `${args.exportBaseName}.docx`
    const saved = await saveBlobWithPicker(blob, name, { description: 'Word document', accept: { [built.mimeType]: ['.docx'] } })
    if (saved === '') return
    if (!saved) downloadBlob(blob, name)
    const [first, ...rest] = built.findings
    if (first) args.pushUiToast({ id: 'export-docx-findings', kind: 'warning', message: `${first}${rest.length > 0 ? ` (${rest.length} more)` : ''}` })
  } catch (error) {
    args.pushUiToast({ id: 'export-docx-failed', kind: 'error', message: `Word export failed: ${error instanceof Error ? error.message : 'unknown error'}` })
  }
}
