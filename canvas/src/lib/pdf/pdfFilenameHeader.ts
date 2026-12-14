function normalizeHeaderText(value: unknown): string {
  return String(value || '').replace(/[\r\n]+/gu, ' ').trim()
}

export function encodePdfImportFilenameHeader(value: unknown): string {
  const normalized = normalizeHeaderText(value)
  if (!normalized) return ''
  try {
    return /^[\u0009\u0020-\u007e\u00a0-\u00ff]*$/u.test(normalized)
      ? normalized
      : encodeURIComponent(normalized)
  } catch {
    return encodeURIComponent(normalized)
  }
}

export function decodePdfImportFilenameHeader(value: unknown): string {
  const normalized = normalizeHeaderText(value)
  if (!normalized) return ''
  if (!normalized.includes('%')) return normalized
  try {
    return normalizeHeaderText(decodeURIComponent(normalized))
  } catch {
    return normalized
  }
}
