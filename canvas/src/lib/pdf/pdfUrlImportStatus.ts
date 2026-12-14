export type PdfUrlImportStage = 'fetching' | 'writing'

export type PdfUrlImportStatus = Readonly<{
  id: number
  stage: PdfUrlImportStage
  targetPath: string | null
}>

export const PDF_URL_IMPORT_PROGRESS_MESSAGE = 'Fetching PDF and converting pages…'

export function isPdfUrlImportCandidate(value: string): boolean {
  const candidate = String(value || '').trim()
  if (!candidate) return false
  try {
    return /\.pdf$/i.test(new URL(candidate).pathname)
  } catch {
    return /\.pdf$/i.test(candidate.split(/[?#]/, 1)[0] || '')
  }
}

let nextImportId = 0
let currentStatus: PdfUrlImportStatus | null = null
const activeImports = new Map<number, PdfUrlImportStatus>()
const listeners = new Set<() => void>()

function publish(status: PdfUrlImportStatus | null): void {
  currentStatus = status
  for (const listener of listeners) listener()
}

export function beginPdfUrlImport(): number {
  const id = ++nextImportId
  const status = { id, stage: 'fetching' as const, targetPath: null }
  activeImports.set(id, status)
  publish(status)
  return id
}

export function updatePdfUrlImport(id: number, stage: PdfUrlImportStage, targetPath?: string): void {
  if (!activeImports.has(id)) return
  const status = { id, stage, targetPath: targetPath?.trim() || null }
  activeImports.set(id, status)
  if (currentStatus?.id === id) publish(status)
}

export function endPdfUrlImport(id: number): void {
  if (!activeImports.delete(id) || currentStatus?.id !== id) return
  publish([...activeImports.values()].at(-1) || null)
}

export function getPdfUrlImportStatusSnapshot(): PdfUrlImportStatus | null {
  return currentStatus
}

export function subscribePdfUrlImportStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function formatPdfUrlImportProgress(status: PdfUrlImportStatus): string {
  if (status.stage === 'fetching') return PDF_URL_IMPORT_PROGRESS_MESSAGE
  const target = status.targetPath?.replace(/^\/+/, '')
  return target ? `Writing Source Files: ${target}` : 'Writing Source Files…'
}

export function formatPdfUrlImportHeaderLabel(status: PdfUrlImportStatus): string {
  if (status.stage === 'fetching') return 'PDF import'
  const target = status.targetPath?.replace(/^\/+/, '')
  return target ? `Writing ${target}` : 'Writing Source Files'
}
