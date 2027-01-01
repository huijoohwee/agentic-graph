import { escapeMarkdown, inlineText, parseInlineRuns } from '../markdown/inlineRuns.js'
import { createFenceTracker } from '../markdown/markdownLines.js'
import { MARKDOWN_SPREADSHEET_MIME_TYPE, parseBoundedMarkdownPipeTable, type ParsedMarkdownPipeTable } from './markdownOfficeModel.js'
import { buildWorkbookFromSheets, sanitizeSheetName, toColumnName, type WorkbookSheet } from './markdownSpreadsheetArtifact.js'
import { openOfficeFile, readPart, relatedPart, relationshipsOf, type OfficeFile } from './officeParts.js'
import { attribute, elements, first, textOf, type XmlElement } from './xmlTree.js'

/** What one worksheet may put into a document. A longer one says how much it left out. */
export const WORKBOOK_LIMITS = Object.freeze({ rows: 1_000, columns: 64, sheets: 50 })
const STRICT = 'http://purl.oclc.org/ooxml/spreadsheetml/main'
const SAFE_LINK = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i

const BUILT_IN_FORMATS: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'yyyy-mm-dd', 15: 'yyyy-mm-dd', 16: 'yyyy-mm-dd', 17: 'yyyy-mm-dd', 18: 'h:mm', 19: 'h:mm', 20: 'h:mm', 21: 'h:mm', 22: 'yyyy-mm-dd h:mm',
  37: '#,##0;(#,##0)', 38: '#,##0;(#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;(#,##0.00)', 41: '#,##0;(#,##0)', 42: '"$"#,##0;("$"#,##0)', 43: '#,##0.00;(#,##0.00)', 44: '"$"#,##0.00;("$"#,##0.00)',
}
/** The words a number format puts around the digits, without colours, conditions and padding. */
const literalOf = (section: string): string => section.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]/g, '').replace(/[_*]./g, '').replace(/"([^"]*)"|\\(.)/g, (_, words?: string, letter?: string) => words ?? letter ?? '')
const pad = (value: number, length = 2): string => String(value).padStart(length, '0')

const dateText = (serial: number, pattern: string, epoch1904: boolean): string => {
  // Day 60 is a leap day that 1900 never had, so earlier days are one off.
  const days = serial + (epoch1904 ? 1_462 : serial < 60 ? 1 : 0), date = new Date(Date.UTC(1899, 11, 30) + Math.round(days * 86_400) * 1_000)
  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`, time = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  return !/[yd]|mmm/i.test(pattern) ? time : /h/i.test(pattern) ? `${day} ${time}` : day
}
/** A number as its cell shows it. Formats that only Excel can draw fall back to the plain number. */
export const formatWorkbookNumber = (value: number, format: string, epoch1904 = false): string => {
  const plain = String(Number(value.toPrecision(15))), sections = format.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/), codes = (section: string): string => section.replace(/\[[^\]]*\]|"[^"]*"|\\./g, '')
  if (!format || /^general$/i.test(format.trim())) return plain
  if (/[ymdhs]/i.test(codes(sections[0]!)) && !/[#0?]/.test(codes(sections[0]!).replace(/\.0+/g, ''))) return value < 0 ? plain : dateText(value, codes(sections[0]!), epoch1904)
  const zero = value === 0 && sections[2] !== undefined ? sections[2] : undefined, section = zero ?? (value < 0 && sections[1] !== undefined ? sections[1] : sections[0]!)
  const literal = literalOf(section), digits = /[#0?](?:[#0?,.]*[#0?])?/.exec(literal)
  if (!digits) return literal.trim() || plain
  if (/[E/]/i.test(codes(section))) return plain
  const scaled = Math.abs(value) * (literal.includes('%') ? 100 : 1), decimals = digits[0].split('.')[1]?.replace(/[^#0?]/g, '').length ?? 0
  const number = scaled.toFixed(Math.min(decimals, 15)), [whole = '', fraction] = number.split('.'), grouped = digits[0].includes(',') ? whole.replace(/\B(?=(?:\d{3})+$)/g, ',') : whole
  const text = `${literal.slice(0, digits.index)}${grouped}${fraction ? `.${fraction}` : ''}${literal.slice(digits.index + digits[0].length)}`.trim()
  // A format without a part for negative numbers shows a minus sign.
  return value < 0 && sections[1] === undefined && Number(number) !== 0 ? `-${text}` : text
}

type Styles = { formats: string[] }
const readStyles = (file: OfficeFile): Styles => {
  const part = relatedPart(file, file.main, 'styles'), root = part ? readPart(file, part) : undefined
  const own = new Map(elements(first(root, 'numFmts'), 'numFmt').map(entry => [Number(attribute(entry, 'numFmtId')), attribute(entry, 'formatCode') ?? '']))
  return { formats: elements(first(root, 'cellXfs'), 'xf').map(entry => { const id = Number(attribute(entry, 'numFmtId') ?? 0); return own.get(id) ?? BUILT_IN_FORMATS[id] ?? '' }) }
}
/** Words in a cell, without the reading aid that Japanese text may carry. */
const wordsIn = (entry: XmlElement | undefined): string => elements(entry).flatMap(child => child.name === 't' ? [textOf(child)] : child.name === 'r' ? elements(child, 't').map(textOf) : []).join('')
const columnAt = (reference: string): number => [...(/^[A-Z]+/.exec(reference)?.[0] ?? '')].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1

type Cell = { text: string; number: boolean }
type Drops = (what: string, count?: number) => void
const cellMarkdown = (text: string): string => escapeMarkdown(text.trim()).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')

const readSheet = (file: OfficeFile, part: string, context: { shared: string[]; styles: Styles; epoch1904: boolean; drop: Drops; name: string }): Cell[][] => {
  const root = readPart(file, part), links = new Map(relationshipsOf(file, part).map(entry => [entry.id, entry])), rows = new Map<number, Map<number, Cell>>()
  const addresses = new Map(elements(first(root, 'hyperlinks'), 'hyperlink').flatMap(entry => { const target = links.get(attribute(entry, 'r:id') ?? '')?.target ?? ''; return SAFE_LINK.test(target) ? [[attribute(entry, 'ref') ?? '', target] as const] : [] }))
  let cut = 0, formulas = 0, rowNumber = 0
  for (const row of elements(first(root, 'sheetData'), 'row')) {
    rowNumber = Number(attribute(row, 'r') ?? rowNumber + 1)
    let column = -1
    for (const entry of elements(row, 'c')) {
      const reference = attribute(entry, 'r') ?? '', type = attribute(entry, 't') ?? 'n', value = textOf(first(entry, 'v'))
      column = reference ? columnAt(reference) : column + 1
      if (first(entry, 'f')) formulas += 1
      const number = type === 'n' && value !== '' && Number.isFinite(Number(value))
      const shown = type === 's' ? context.shared[Number(value)] ?? '' : type === 'inlineStr' ? wordsIn(first(entry, 'is')) : type === 'b' ? value === '1' ? 'TRUE' : 'FALSE'
        : number ? formatWorkbookNumber(Number(value), context.styles.formats[Number(attribute(entry, 's') ?? 0)] ?? '', context.epoch1904) : value
      if (!shown.trim()) continue
      if (rows.size >= WORKBOOK_LIMITS.rows && !rows.has(rowNumber) || column >= WORKBOOK_LIMITS.columns) { cut += 1; continue }
      const words = cellMarkdown(shown), address = addresses.get(reference)
      if (!rows.has(rowNumber)) rows.set(rowNumber, new Map())
      rows.get(rowNumber)!.set(column, { text: address ? `[${words}](${address.replace(/[()|]/g, encodeURIComponent)})` : words, number })
    }
  }
  if (cut) context.drop(`cells of “${context.name}” past row ${WORKBOOK_LIMITS.rows} or column ${toColumnName(WORKBOOK_LIMITS.columns - 1)}`, cut)
  if (formulas) context.drop('formulas, whose results are kept', formulas)
  const merged = elements(first(root, 'mergeCells'), 'mergeCell').length
  if (merged) context.drop('merged cells', merged)
  for (const { type } of links.values()) { const kind = /\/(drawing|pivotTable|comments)$/.exec(type)?.[1]; if (kind) context.drop({ drawing: 'sheets with charts or pictures', pivotTable: 'pivot tables', comments: 'sheets with comments' }[kind]!) }
  // An empty row stays an empty row, because it parts one table from the next.
  const numbers = [...rows.keys()], width = Math.max(0, ...[...rows.values()].map(row => Math.max(...row.keys()) + 1))
  return numbers.length === 0 ? [] : Array.from({ length: Math.max(...numbers) - Math.min(...numbers) + 1 }, (_, at) => rows.get(Math.min(...numbers) + at)).map(row => row ? Array.from({ length: width }, (_, column) => row.get(column) ?? { text: '', number: false }) : [])
}

const tableMarkdown = (rows: readonly Cell[][]): string[] => {
  const used = rows[0]!.map((_, column) => column).filter(column => rows.some(row => row[column]!.text)), [head, ...body] = rows.map(row => used.map(column => row[column]!))
  const right = used.map((_, at) => body.some(row => row[at]!.number) && body.every(row => row[at]!.number || !row[at]!.text))
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`
  return [line(head!.map(cell => cell.text)), line(right.map(number => number ? '---:' : '---')), ...body.map(row => line(row.map(cell => cell.text)))]
}
/** A sheet as text and tables. A line with one cell above a table is its title, not its header. */
const sheetMarkdown = (rows: readonly Cell[][]): string[] => {
  const blocks: string[] = [], group: Cell[][] = []
  const flush = (): void => {
    while (group.length > 0 && group[0]!.filter(cell => cell.text).length === 1 && (group.length === 1 || group.some(row => row.filter(cell => cell.text).length > 1))) blocks.push(group.shift()!.find(cell => cell.text)!.text)
    if (group.length > 0) blocks.push(tableMarkdown(group.splice(0)).join('\n'))
  }
  for (const row of rows) if (row.length > 0) group.push(row); else flush()
  flush()
  return blocks
}

export type WorkbookMarkdown = { markdown: string; /** What stayed in the Excel file, in plain words. */ dropped: string[] }
/** Read an Excel file as Markdown: a heading for each visible sheet, with its tables below. */
export const readWorkbookAsMarkdown = (bytes: Uint8Array): WorkbookMarkdown => {
  const file = openOfficeFile(bytes, { label: 'Workbook', kind: '.xlsx', main: 'xl/workbook.xml', notThis: 'the file is not a workbook.' }), root = readPart(file, file.main)
  if (root?.attributes.some(([, value]) => value === STRICT)) throw new Error('Workbook: the file uses the Strict format. Save it as an Excel Workbook (.xlsx) first.')
  if (root?.name !== 'workbook') throw new Error('Workbook: the file is not a workbook.')
  const drops = new Map<string, number>(), drop: Drops = (what, count = 1) => { drops.set(what, (drops.get(what) ?? 0) + count) }
  const strings = relatedPart(file, file.main, 'sharedStrings'), shared = strings ? elements(readPart(file, strings), 'si').map(wordsIn) : [], styles = readStyles(file)
  const epoch1904 = /^(?:1|true)$/.test(attribute(first(root, 'workbookPr'), 'date1904') ?? ''), targets = new Map(relationshipsOf(file, file.main).map(entry => [entry.id, entry]))
  const all = elements(first(root, 'sheets'), 'sheet'), visible = all.filter(sheet => (attribute(sheet, 'state') ?? 'visible') === 'visible'), out: string[] = []
  if (all.length > visible.length) drop('hidden sheets', all.length - visible.length)
  if (visible.length > WORKBOOK_LIMITS.sheets) drop(`sheets after the first ${WORKBOOK_LIMITS.sheets}`, visible.length - WORKBOOK_LIMITS.sheets)
  for (const sheet of visible.slice(0, WORKBOOK_LIMITS.sheets)) {
    const name = attribute(sheet, 'name') ?? 'Sheet', target = targets.get(attribute(sheet, 'r:id') ?? '')
    if (!target?.type.endsWith('/worksheet')) { drop('chart sheets'); continue }
    out.push(`## ${escapeMarkdown(name)}`, ...sheetMarkdown(readSheet(file, target.target, { shared, styles, epoch1904, drop, name })))
  }
  return { markdown: `${out.join('\n\n')}\n`, dropped: [...drops].map(([what, count]) => `${count} ${count === 1 ? what.replace(/^(\w+ ?\w*)s\b/, '$1') : what}`) }
}

/** Every table of a document, named by the heading above it. */
export const listWorkbookSheets = (markdown: string): WorkbookSheet[] => {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n'), inFence = createFenceTracker(), sheets: WorkbookSheet[] = [], taken = new Set<string>()
  let heading = ''
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (inFence(line)) continue
    const title = /^ {0,3}#{1,6}\s+(.+?)\s*#*$/.exec(line)?.[1]
    if (title) heading = inlineText(parseInlineRuns(title, { html: 'strip' }))
    if (!/^\s*\|.*\|\s*$/.test(line)) continue
    let end = index
    while (end < lines.length && /^\s*\|.*\|\s*$/.test(lines[end]!)) end += 1
    const found = parseBoundedMarkdownPipeTable(lines.slice(index, end).join('\n'))
    index = end - 1
    if (!found) continue
    const plain = (cell: string): string => inlineText(parseInlineRuns(cell.replace(/<br\s*\/?>/gi, '\n'), { html: 'strip' }))
    const table: ParsedMarkdownPipeTable = { ...found, columns: found.columns.map(plain), rows: found.rows.map(row => row.map(plain)) }
    const stem = sanitizeSheetName(heading || 'Table')
    let name = stem
    // Excel compares sheet names without case.
    for (let copy = 2; taken.has(name.toLowerCase()); copy += 1) name = `${stem.slice(0, 31 - ` ${copy}`.length)} ${copy}`
    taken.add(name.toLowerCase())
    sheets.push({ name, table })
  }
  return sheets
}
/** Write every table of a document into an Excel file, one sheet each. */
export const buildWorkbookFromMarkdown = (markdown: string): { bytes: Uint8Array<ArrayBuffer>; mimeType: typeof MARKDOWN_SPREADSHEET_MIME_TYPE; sheets: string[] } => {
  const sheets = listWorkbookSheets(markdown).slice(0, WORKBOOK_LIMITS.sheets)
  if (sheets.length === 0) throw new Error('This document has no table. An Excel file needs at least one.')
  return { bytes: buildWorkbookFromSheets(sheets), mimeType: MARKDOWN_SPREADSHEET_MIME_TYPE, sheets: sheets.map(sheet => sheet.name) }
}
