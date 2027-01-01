import {
  escapeOfficeXml,
  FIXED_OFFICE_TIMESTAMP,
  MARKDOWN_SPREADSHEET_MIME_TYPE,
  parseBoundedMarkdownPipeTable,
  type ParsedMarkdownPipeTable,
} from './markdownOfficeModel.js'
import { zipOfficePackage } from './officePackage.js'
import { OFFICE_FONT, OFFICE_THEME_COLORS } from './officeTheme.js'

export type MarkdownSpreadsheetArtifactInput = {
  markdown: string
  sheetName?: string
}

export type MarkdownSpreadsheetArtifact = {
  bytes: Uint8Array<ArrayBuffer>
  mimeType: typeof MARKDOWN_SPREADSHEET_MIME_TYPE
  sheetName: string
  table: ParsedMarkdownPipeTable
}

type WorkbookCell =
  | { kind: 'text'; value: string }
  | { kind: 'number'; value: number; numberFormat: string }

type CurrencyDefinition = {
  aliases: readonly string[]
  label: string
}

const DEFAULT_SHEET_NAME = 'Financial Model'
const MAX_COLUMN_WIDTH = 48
const MAX_FORMAT_DECIMAL_PLACES = 4
const CURRENCIES: readonly CurrencyDefinition[] = [
  { aliases: ['HK$', 'HKD'], label: 'HK$' },
  { aliases: ['US$', 'USD'], label: '$' },
  { aliases: ['S$', 'SGD'], label: 'S$' },
  { aliases: ['A$', 'AUD'], label: 'A$' },
  { aliases: ['C$', 'CAD'], label: 'C$' },
  { aliases: ['RM', 'MYR'], label: 'RM' },
  { aliases: ['EUR', '€'], label: '€' },
  { aliases: ['GBP', '£'], label: '£' },
  { aliases: ['JPY', '¥'], label: '¥' },
  { aliases: ['CNY', 'RMB'], label: 'CNY ' },
  { aliases: ['$'], label: '$' },
]

/** A name Excel accepts for a worksheet. */
export const sanitizeSheetName = (value: unknown): string => {
  const cleaned = String(value ?? '')
    .replace(/[\\/*?:\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
    .slice(0, 31)
    .trim()
  return cleaned || DEFAULT_SHEET_NAME
}

export const toColumnName = (zeroBasedIndex: number): string => {
  let value = zeroBasedIndex + 1
  let output = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    output = String.fromCharCode(65 + remainder) + output
    value = Math.floor((value - 1) / 26)
  }
  return output
}

const unwrapAccountingNegative = (raw: string): { value: string; negative: boolean } => {
  const trimmed = raw.trim()
  return trimmed.startsWith('(') && trimmed.endsWith(')')
    ? { value: trimmed.slice(1, -1).trim(), negative: true }
    : { value: trimmed, negative: false }
}

const parseNumberLiteral = (raw: string): { value: number; decimalPlaces: number } | null => {
  const normalized = raw.trim()
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+)|\d+)(?:\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized.replace(/,/g, ''))
  if (!Number.isFinite(value)) return null
  return {
    value,
    decimalPlaces: Math.min(MAX_FORMAT_DECIMAL_PLACES, normalized.split('.')[1]?.length || 0),
  }
}

const applyAccountingSign = (value: number, negative: boolean): number =>
  negative && value !== 0 ? -Math.abs(value) : value

const buildNumberFormat = (decimalPlaces: number, prefix = ''): string => {
  const decimals = decimalPlaces > 0 ? `.${'0'.repeat(decimalPlaces)}` : ''
  const positive = `${prefix}#,##0${decimals}`
  return `${positive};[Red](${positive});-`
}

const readCurrencyCell = (raw: string): WorkbookCell | null => {
  const accounting = unwrapAccountingNegative(raw)
  const upperValue = accounting.value.toUpperCase()
  for (const currency of CURRENCIES) {
    for (const alias of currency.aliases) {
      const upperAlias = alias.toUpperCase()
      const startsWithAlias = upperValue.startsWith(upperAlias)
      const endsWithAlias = upperValue.endsWith(upperAlias)
      if (!startsWithAlias && !endsWithAlias) continue
      const amountText = startsWithAlias
        ? accounting.value.slice(alias.length).trim()
        : accounting.value.slice(0, accounting.value.length - alias.length).trim()
      const numeric = parseNumberLiteral(amountText)
      if (!numeric) continue
      return {
        kind: 'number',
        value: applyAccountingSign(numeric.value, accounting.negative),
        numberFormat: buildNumberFormat(numeric.decimalPlaces, `"${currency.label}"`),
      }
    }
  }
  return null
}

const readPercentCell = (raw: string): WorkbookCell | null => {
  const accounting = unwrapAccountingNegative(raw)
  if (!accounting.value.endsWith('%')) return null
  const numeric = parseNumberLiteral(accounting.value.slice(0, -1))
  return numeric ? {
    kind: 'number',
    value: applyAccountingSign(numeric.value / 100, accounting.negative),
    numberFormat: '0.0%;[Red](0.0%);-',
  } : null
}

const readNumberCell = (raw: string): WorkbookCell | null => {
  const accounting = unwrapAccountingNegative(raw)
  const numeric = parseNumberLiteral(accounting.value)
  return numeric ? {
    kind: 'number',
    value: applyAccountingSign(numeric.value, accounting.negative),
    numberFormat: buildNumberFormat(numeric.decimalPlaces),
  } : null
}

const toWorkbookCell = (raw: string): WorkbookCell =>
  readCurrencyCell(raw)
  || readPercentCell(raw)
  || readNumberCell(raw)
  || { kind: 'text', value: raw }

const buildStylesXml = (formats: readonly string[]): string => {
  const formatIds = new Map(formats.map((format, index) => [format, 164 + index]))
  const numFmts = formats.length > 0
    ? `<numFmts count="${formats.length}">${formats.map(format =>
      `<numFmt numFmtId="${formatIds.get(format)}" formatCode="${escapeOfficeXml(format)}"/>`,
    ).join('')}</numFmts>`
    : ''
  const numericStyles = formats.map(format =>
    `<xf numFmtId="${formatIds.get(format)}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>`,
  ).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts}<fonts count="2"><font><sz val="11"/><color theme="1"/><name val="${OFFICE_FONT}"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="${OFFICE_FONT}"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF${OFFICE_THEME_COLORS.accent1.hex}"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF${OFFICE_THEME_COLORS.dk2.hex}"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${3 + formats.length}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>${numericStyles}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`
}

const inlineCell = (reference: string, value: string, styleId: number): string =>
  `<c r="${reference}" s="${styleId}" t="inlineStr"><is><t xml:space="preserve">${escapeOfficeXml(value)}</t></is></c>`

const numberCell = (reference: string, value: number, styleId: number): string =>
  `<c r="${reference}" s="${styleId}" t="n"><v>${Object.is(value, -0) ? '0' : String(value)}</v></c>`

const buildWorksheetXml = (
  table: ParsedMarkdownPipeTable,
  rows: readonly (readonly WorkbookCell[])[],
  styleIds: ReadonlyMap<string, number>,
): string => {
  const range = `A1:${toColumnName(table.columns.length - 1)}${table.rows.length + 1}`
  const widths = table.columns.map((column, index) => {
    const values = [column, ...table.rows.map(row => row[index] || '')]
    return Math.min(MAX_COLUMN_WIDTH, Math.max(10, Math.max(...values.map(value => [...value].length)) + 2))
  })
  const columnXml = widths.map((width, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
  ).join('')
  const headerXml = table.columns.map((column, index) => inlineCell(`${toColumnName(index)}1`, column, 1)).join('')
  const rowsXml = rows.map((row, rowIndex) => {
    const excelRow = rowIndex + 2
    const cells = row.map((cell, columnIndex) => {
      const reference = `${toColumnName(columnIndex)}${excelRow}`
      if (cell.kind === 'text') return inlineCell(reference, cell.value, 2)
      const styleId = styleIds.get(cell.numberFormat)
      if (styleId == null) throw new Error(`Missing XLSX number style for ${cell.numberFormat}`)
      return numberCell(reference, cell.value, styleId)
    }).join('')
    return `<row r="${excelRow}" spans="1:${table.columns.length}">${cells}</row>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${range}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${columnXml}</cols><sheetData><row r="1" spans="1:${table.columns.length}" ht="24" customHeight="1">${headerXml}</row>${rowsXml}</sheetData><autoFilter ref="${range}"/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`
}

/** One worksheet. Listed text columns keep labels such as `2026` as text. */
export type WorkbookSheet = { name: string; table: ParsedMarkdownPipeTable; textColumns?: readonly number[] }

/** Build workbook bytes with one worksheet for each table. The first name is also the title. */
export const buildWorkbookFromSheets = (sheets: readonly WorkbookSheet[]): Uint8Array<ArrayBuffer> => {
  const sheetName = sheets[0]!.name, each = (write: (sheet: WorkbookSheet, number: number) => string): string => sheets.map((sheet, index) => write(sheet, index + 1)).join('')
  const sheetRows = sheets.map(({ table, textColumns }) => table.rows.map(row => row.map((cell, index): WorkbookCell =>
    textColumns?.includes(index) ? { kind: 'text', value: cell } : toWorkbookCell(cell))))
  const formats = [...new Set(sheetRows.flat(2).flatMap(cell => cell.kind === 'number' ? [cell.numberFormat] : []))]
  const styleIds = new Map(formats.map((format, index) => [format, 3 + index]))
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${each((_, number) => `<Override PartName="/xl/worksheets/sheet${number}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    'docProps/app.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>agentic-graph</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>${sheets.length}</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="${sheets.length}" baseType="lpstr">${each(({ name }) => `<vt:lpstr>${escapeOfficeXml(name)}</vt:lpstr>`)}</vt:vector></TitlesOfParts><Company></Company><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>1.0</AppVersion></Properties>`,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeOfficeXml(sheetName)}</dc:title><dc:creator>agentic-graph</dc:creator><cp:lastModifiedBy>agentic-graph</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${FIXED_OFFICE_TIMESTAMP}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${FIXED_OFFICE_TIMESTAMP}</dcterms:modified></cp:coreProperties>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr defaultThemeVersion="164011"/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets>${each(({ name }, number) => `<sheet name="${escapeOfficeXml(name)}" sheetId="${number}" state="visible" r:id="rId${number}"/>`)}</sheets><calcPr calcId="0"/></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${each((_, number) => `<Relationship Id="rId${number}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${number}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': buildStylesXml(formats),
    ...Object.fromEntries(sheets.map(({ table }, index) => [`xl/worksheets/sheet${index + 1}.xml`, buildWorksheetXml(table, sheetRows[index]!, styleIds)])),
  }
  return zipOfficePackage(parts)
}

/** Build workbook bytes from one table. */
export const buildWorkbookBytes = (table: ParsedMarkdownPipeTable, sheetName: string, options: Pick<WorkbookSheet, 'textColumns'> = {}): Uint8Array<ArrayBuffer> =>
  buildWorkbookFromSheets([{ name: sheetName, table, ...options }])

/** Build a deterministic, formula-safe XLSX while keeping Markdown authoritative. */
export const buildSpreadsheetArtifactFromMarkdown = (
  input: MarkdownSpreadsheetArtifactInput,
): MarkdownSpreadsheetArtifact => {
  const table = parseBoundedMarkdownPipeTable(input.markdown)
  if (!table) throw new Error('Spreadsheet Markdown must contain one bounded pipe table.')
  const sheetName = sanitizeSheetName(input.sheetName)
  return { bytes: buildWorkbookBytes(table, sheetName), mimeType: MARKDOWN_SPREADSHEET_MIME_TYPE, sheetName, table }
}
