import type { ParsedMarkdownPipeTable } from '../office/markdownOfficeModel.js'

/** Wrap text the way a slide editor would, using an average glyph width of 0.55 em. */
export const wrapText = (value: string, width: number, fontSize: number): string[] => {
  const text = String(value ?? '').trim()
  if (!text) return []
  const limit = Math.max(1, Math.floor(Math.max(fontSize, width - 16) / (fontSize * 0.55)))
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let current = ''
    for (const word of paragraph.trim().split(/\s+/)) {
      if ([...(current ? `${current} ${word}` : word)].length <= limit) {
        current = current ? `${current} ${word}` : word
        continue
      }
      if (current) lines.push(current)
      const glyphs = [...word]
      while (glyphs.length > limit) lines.push(glyphs.splice(0, limit).join(''))
      current = glyphs.join('')
    }
    lines.push(current)
  }
  return lines
}

export const lineHeightOf = (fontSize: number, heading = false): number => fontSize * (heading ? 1.25 : 1.35)
export const estimateTextHeight = (text: string, width: number, fontSize: number, heading = false): number =>
  wrapText(text, width, fontSize).length * lineHeightOf(fontSize, heading)

/** Share a table's width between columns by their longest cell, in whole pixels. */
export const tableColumnWidths = (table: ParsedMarkdownPipeTable, width: number): number[] => {
  const weights = table.columns.map((column, index) =>
    Math.min(40, Math.max(8, ...[column, ...table.rows.map(row => row[index] || '')].map(cell => [...cell].length))))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const widths = weights.map(weight => Math.floor(width * weight / total))
  widths[widths.length - 1] = (widths[widths.length - 1] || 0) + width - widths.reduce((sum, value) => sum + value, 0)
  return widths
}

/** Estimate each table row's height from its tallest wrapped cell, header first. */
export const tableRowHeights = (table: ParsedMarkdownPipeTable, width: number, fontSize: number): number[] => {
  const widths = tableColumnWidths(table, width)
  return [table.columns, ...table.rows].map(row => Math.ceil(8 + fontSize * 1.2 * Math.max(1, ...row.map((cell, index) => wrapText(cell, widths[index] || width, fontSize).length))))
}
