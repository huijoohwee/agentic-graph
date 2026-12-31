const toLineNumber = (value: number): number => {
  if (!Number.isFinite(value)) return 1
  return Math.max(1, Math.floor(value))
}

export const toMarkdownBlockInlineEditRangeToken = (startLine: number, endLine?: number): string => {
  const start = toLineNumber(startLine)
  const endCandidate = typeof endLine === 'number' && Number.isFinite(endLine) ? toLineNumber(endLine) : start
  const end = Math.max(start, endCandidate)
  return `${start}:${end}`
}

export const toMarkdownBlockInlineSelectionToolbarScheduleKey = (rangeToken: string): string => `markdown:inlineEdit:inlineSelectionToolbar:${rangeToken}`

export const toMarkdownBlockMouseUpSyncScheduleKey = (rangeToken: string): string => `markdown:inlineEdit:mouseup-sync:${rangeToken}`
