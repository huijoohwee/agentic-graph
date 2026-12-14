import { PDF_WORKSPACE_ASSET_SUBFOLDER_NAME } from './pdfWorkspacePathUtils'

const PDF_WORKSPACE_ASSET_PREFIX = '/__pdf_workspace/assets/'
const PDF_ASSET_FALLBACK_PREFIX = '/__pdf_assets/'

export function buildPdfWorkspaceAssetFolderName(_documentName: string): string {
  return PDF_WORKSPACE_ASSET_SUBFOLDER_NAME
}

export function parsePdfWorkspaceAssetRelPath(rawUrl: string): string {
  const raw = String(rawUrl || '').trim()
  if (!raw) return ''
  try {
    const parsed = new URL(raw, 'http://localhost')
    const pathname = parsed.pathname
    if (pathname.startsWith(PDF_WORKSPACE_ASSET_PREFIX)) {
      const parts = pathname.slice(PDF_WORKSPACE_ASSET_PREFIX.length).split('/').filter(Boolean)
      return parts.length >= 2 ? parts.slice(1).map(decodeURIComponent).join('/') : ''
    }
    if (pathname.startsWith(PDF_ASSET_FALLBACK_PREFIX)) {
      const parts = pathname.slice(PDF_ASSET_FALLBACK_PREFIX.length).split('/').filter(Boolean)
      return parts.length >= 2 ? parts.slice(1).map(decodeURIComponent).join('/') : ''
    }
  } catch {
    return ''
  }
  return ''
}

export function extractPdfWorkspaceAssetLinks(text: string): Array<{ relPath: string; url: string }> {
  const out: Array<{ relPath: string; url: string }> = []
  const seen = new Set<string>()
  const re = /\((\/__pdf_workspace\/assets\/[^)\s]+|\/__pdf_assets\/[^)\s]+)\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(String(text || ''))) != null) {
    const url = String(match[1] || '').trim()
    const relPath = parsePdfWorkspaceAssetRelPath(url)
    if (!url || !relPath || seen.has(relPath)) continue
    seen.add(relPath)
    out.push({ relPath, url })
  }
  return out
}
