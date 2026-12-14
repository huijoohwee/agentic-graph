import React from 'react'
import { FileText } from 'lucide-react'
import { getMarkdownWorkspaceActionBridge } from '@/features/markdown-explorer/workspaceActionBridge'
import { runLaunchImportLocalFiles } from './launchImportDispatch'
import { UI_TOAST_TTL_MS } from '@/lib/ui/toastTiming'
import { useGraphStore } from '@/hooks/useGraphStore'
import { WorkspaceLaunchRowValue } from './WorkspaceLaunchRowValue'

const PDF_IMPORT_ACCEPT = '.pdf,application/pdf'

export function openLaunchFilePicker(element: HTMLInputElement | null): boolean {
  if (!element) return false
  try {
    const picker = element as HTMLInputElement & { showPicker?: () => void }
    if (typeof picker.showPicker === 'function') {
      picker.showPicker()
      return true
    }
  } catch {
    void 0
  }
  try {
    element.click()
    return true
  } catch {
    return false
  }
}

type PdfImportMenuItemProps = {
  inputRef: React.RefObject<HTMLInputElement | null>
  menuIconClass: string
  menuItemClass: string
  importLocalFilesFallback: (files: FileList | ReadonlyArray<File> | null) => Promise<unknown>
  onClose: () => void
  openFilePicker: (element: HTMLInputElement | null) => boolean
  pushUiToast: ReturnType<typeof useGraphStore.getState>['pushUiToast']
}

export function requestPdfImportFilePicker(
  input: HTMLInputElement | null,
  openFilePicker: (element: HTMLInputElement | null) => boolean,
) {
  if (!openFilePicker(input)) throw new Error('The browser file chooser is unavailable.')
  return { status: 'requested-user-input' as const, message: 'Choose a PDF file in the browser picker.' }
}

export function PdfImportMenuItem(args: PdfImportMenuItemProps) {
  return (
    <li className="list-none">
      <input
        ref={args.inputRef}
        type="file"
        className="sr-only"
        accept={PDF_IMPORT_ACCEPT}
        onChange={event => {
          void runLaunchImportLocalFiles({
            files: event.target.files,
            bridge: getMarkdownWorkspaceActionBridge(),
            fallback: args.importLocalFilesFallback,
          }).catch(error => args.pushUiToast({
            id: 'launch:import:pdf',
            kind: 'error',
            message: 'PDF import failed: ' + String((error as Error).message || error),
            ttlMs: UI_TOAST_TTL_MS.warningExtended,
            dismissible: true,
          }))
          args.onClose()
          try {
            event.currentTarget.value = ''
          } catch {
            void 0
          }
        }}
      />
      <button
        type="button"
        className={args.menuItemClass}
        aria-label="Import PDF"
        onClick={() => args.openFilePicker(args.inputRef.current)}
      >
        <FileText className={args.menuIconClass} />
        <span className="truncate">Import PDF</span>
        <WorkspaceLaunchRowValue label="Import PDF" value="Choose PDF" optionId="importPdf:choose" />
      </button>
    </li>
  )
}
