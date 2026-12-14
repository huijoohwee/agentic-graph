export function derivePdfTitleFromUrl(urlParam: string): string {
  try {
    const url = new URL(urlParam)
    const parts = url.pathname.split('/').filter(Boolean)
    const last = parts[parts.length - 1] || ''
    return last || 'document.pdf'
  } catch {
    return 'document.pdf'
  }
}

export function deriveMarkdownNameFromPdfFilename(name: string): string {
  const raw = String(name || '').trim()
  if (!raw) return 'document.md'
  const base = raw.replace(/(?:\.pdf|(?:\.md)+)$/iu, '') || 'document'
  return base + '.md'
}

export function isPdfMagicBytes(bytes: Buffer | null | undefined): boolean {
  if (!bytes || bytes.length < 5) return false
  return bytes.subarray(0, 5).toString('latin1') === '%PDF-'
}

export function describeNonPdfResponse(args: {
  status?: number
  contentType?: string | null
  source: 'body' | 'url'
}): string {
  const contentType = String(args.contentType || '').trim().toLowerCase()
  const contentTypeLabel = contentType ? ' (' + contentType + ')' : ''
  if (args.source === 'body') return 'Invalid PDF input' + contentTypeLabel
  if (typeof args.status === 'number' && (args.status < 200 || args.status >= 300)) {
    return 'Upstream fetch failed (' + args.status + '); received a non-PDF response' + contentTypeLabel
  }
  return 'Upstream URL did not return a PDF' + contentTypeLabel
}
