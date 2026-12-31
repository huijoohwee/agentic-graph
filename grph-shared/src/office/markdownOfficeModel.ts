import { createFenceTracker } from '../markdown/markdownLines.js'

export const MARKDOWN_SPREADSHEET_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' as const

export const MARKDOWN_PRESENTATION_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.presentation' as const

export type MarkdownPipeTableAlignment = 'left' | 'center' | 'right' | null

export type ParsedMarkdownPipeTable = {
  columns: string[]
  rows: string[][]
  alignments: MarkdownPipeTableAlignment[]
}

export type ParseMarkdownPipeTableOptions = {
  maxColumns?: number
  maxRows?: number
  maxCellCharacters?: number
  maxTotalCells?: number
}

const PIPE_TABLE_LIMITS = Object.freeze({
  maxColumns: 64,
  maxRows: 1_000,
  maxCellCharacters: 16_384,
  maxTotalCells: 50_000,
})

const readLimit = (value: number | undefined, maximum: number): number => {
  if (!Number.isFinite(value)) return maximum
  return Math.min(maximum, Math.max(1, Math.floor(value as number)))
}

const splitMarkdownPipeRow = (line: string): string[] | null => {
  const trimmed = line.trim()
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null
  const cells: string[] = []
  let cell = ''
  let escaped = false
  for (const character of trimmed.slice(1, -1)) {
    if (escaped) {
      cell += character
      escaped = false
      continue
    }
    if (character === '\\') {
      cell += character
      escaped = true
      continue
    }
    if (character === '|') {
      cells.push(cell.trim())
      cell = ''
      continue
    }
    cell += character
  }
  cells.push(cell.trim())
  return cells
}

const unescapeMarkdownPipeCell = (value: string): string => value.replace(/\\([\\|])/g, '$1')

const parseAlignment = (value: string): MarkdownPipeTableAlignment => {
  const normalized = value.replace(/\s+/g, '')
  if (normalized.startsWith(':') && normalized.endsWith(':')) return 'center'
  if (normalized.startsWith(':')) return 'left'
  if (normalized.endsWith(':')) return 'right'
  return null
}

/** Parse the first non-fenced GFM pipe table within hard resource limits. */
export const parseBoundedMarkdownPipeTable = (
  value: unknown,
  options: ParseMarkdownPipeTableOptions = {},
): ParsedMarkdownPipeTable | null => {
  const limits = {
    maxColumns: readLimit(options.maxColumns, PIPE_TABLE_LIMITS.maxColumns),
    maxRows: readLimit(options.maxRows, PIPE_TABLE_LIMITS.maxRows),
    maxCellCharacters: readLimit(options.maxCellCharacters, PIPE_TABLE_LIMITS.maxCellCharacters),
    maxTotalCells: readLimit(options.maxTotalCells, PIPE_TABLE_LIMITS.maxTotalCells),
  }
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n')
  const inFence = createFenceTracker()

  for (let index = 0; index < lines.length - 1; index += 1) {
    const line = lines[index] || ''
    if (inFence(line)) continue

    const header = splitMarkdownPipeRow(line)
    if (!header || header.length < 1 || header.length > limits.maxColumns) continue
    const delimiter = splitMarkdownPipeRow(lines[index + 1] || '')
    if (
      !delimiter
      || delimiter.length !== header.length
      || !delimiter.every(cell => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')))
    ) continue

    const columns = header.map(unescapeMarkdownPipeCell)
    if (columns.some(cell => cell.length > limits.maxCellCharacters)) return null
    const rows: string[][] = []
    let totalCells = columns.length

    for (let rowIndex = index + 2; rowIndex < lines.length; rowIndex += 1) {
      const rowLine = lines[rowIndex] || ''
      const rawRow = splitMarkdownPipeRow(rowLine)
      if (!rawRow) break
      if (rawRow.length !== columns.length) return null
      if (rows.length >= limits.maxRows || totalCells + rawRow.length > limits.maxTotalCells) return null
      const row = rawRow.map(unescapeMarkdownPipeCell)
      if (row.some(cell => cell.length > limits.maxCellCharacters)) return null
      rows.push(row)
      totalCells += row.length
    }

    return { columns, rows, alignments: delimiter.map(parseAlignment) }
  }
  return null
}

export const escapeOfficeXml = (value: unknown): string => {
  const validXml = Array.from(String(value ?? ''), character => {
    const codePoint = character.codePointAt(0) || 0
    const valid = codePoint === 0x09
      || codePoint === 0x0a
      || codePoint === 0x0d
      || (codePoint >= 0x20 && codePoint <= 0xd7ff)
      || (codePoint >= 0xe000 && codePoint <= 0xfffd)
      || (codePoint >= 0x10000 && codePoint <= 0x10ffff)
    return valid ? character : '\ufffd'
  }).join('')
  return validXml
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export const FIXED_OFFICE_TIMESTAMP = '2000-01-01T00:00:00Z'
export const FIXED_ZIP_DATE = new Date(2000, 0, 1, 0, 0, 0)
