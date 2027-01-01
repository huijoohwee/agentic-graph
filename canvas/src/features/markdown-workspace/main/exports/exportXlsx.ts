import { saveBlobWithPicker, downloadBlob } from '@/lib/graph/save'
import type { UiToastInput } from '@/hooks/store/types'

/** Save every table of a document as an Excel file, one sheet each, named by the heading above it. */
export async function exportTablesXlsx(args: { exportBaseName: string; text: string; pushUiToast: (toast: UiToastInput) => void }): Promise<void> {
  try {
    const { buildWorkbookFromMarkdown } = await import('grph-shared/office/markdownOfficeArtifacts')
    const workbook = buildWorkbookFromMarkdown(args.text)
    const blob = new Blob([workbook.bytes], { type: workbook.mimeType }), name = `${args.exportBaseName}.xlsx`
    const saved = await saveBlobWithPicker(blob, name, { description: 'Excel workbook', accept: { [workbook.mimeType]: ['.xlsx'] } })
    // An empty name means that the person closed the save dialog.
    if (!saved && saved !== '') downloadBlob(blob, name)
  } catch (error) {
    args.pushUiToast({ id: 'export-xlsx-failed', kind: 'error', message: error instanceof Error ? error.message : 'The Excel file could not be written.' })
  }
}
