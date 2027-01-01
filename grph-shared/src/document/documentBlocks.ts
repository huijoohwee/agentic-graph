import { type InlineChange } from '../markdown/inlineRuns.js'
import { OFFICE_REL, XML_HEADER } from '../office/officePackage.js'
import { OFFICE_THEME_COLORS } from '../office/officeTheme.js'
import { bookmarkName, changeAttributes, fieldXml, hexColor, paragraphXml, pictureXml, runsXml, startList, styleId, twips, type DocumentContent, type ParagraphFormat, type WriteContext } from './documentContent.js'
import { baseSettingsXml, TABLE_EDGES } from './documentDefaults.js'
import { addPart, bodyOf, editBody, editPart, ensureRolePart, failDocument, freePartName, hasPart, readPart, relate, relationshipsOf, rolePart, type WordDocument } from './documentPackage.js'
import { attribute, descendants, elements, first, isElement, parseFragment, putOrdered, removeNamed, setAttribute, type XmlElement } from '../office/xmlTree.js'

/** One paragraph, table or other block of the body, in reading order. */
export type DocumentBlock = { kind: 'paragraph' | 'table' | 'other'; element: XmlElement }
export type Placement = { /** Add after this block instead of at the end. */ after?: DocumentBlock }
export type TableCell = DocumentContent | {
  content: DocumentContent
  /** Columns and rows this cell covers. */
  columns?: number; rows?: number
  align?: ParagraphFormat['align']; verticalAlign?: 'top' | 'center' | 'bottom'; shading?: string
}
export type TableInput = {
  rows: ReadonlyArray<readonly TableCell[]>
  /** Rows at the top that repeat on each page. */
  headerRows?: number
  align?: ReadonlyArray<ParagraphFormat['align'] | null>
  /** Column widths in points. Equal columns when left out. */
  widths?: readonly number[]
  /** Smallest height of each row in points. */
  rowHeight?: number
  borderColor?: string
  /** The tracked change that added or removed a whole row. */
  changes?: ReadonlyArray<InlineChange | undefined>
}
export type PageSetup = {
  size?: keyof typeof PAGE_SIZES; orientation?: 'portrait' | 'landscape'
  /** A named set, or points for each side. */
  margins?: keyof typeof MARGINS | { top?: number; right?: number; bottom?: number; left?: number }
  columns?: number
}
export type PageEdge = 'default' | 'first' | 'even'

export const PAGE_SIZES = { Letter: [612, 792], A4: [595.3, 841.9], Legal: [612, 1008], A5: [419.55, 595.3], A3: [841.9, 1190.55] } as const
export const MARGINS = { normal: [72, 72], narrow: [36, 36], moderate: [72, 54], wide: [72, 144] } as const
export const SECTION_ORDER = ['w:headerReference', 'w:footerReference', 'w:footnotePr', 'w:endnotePr', 'w:type', 'w:pgSz', 'w:pgMar', 'w:paperSrc', 'w:pgBorders', 'w:lnNumType', 'w:pgNumType', 'w:cols', 'w:formProt', 'w:vAlign', 'w:noEndnote', 'w:titlePg', 'w:textDirection', 'w:bidi', 'w:rtlGutter', 'w:docGrid', 'w:printerSettings', 'w:sectPrChange']
export const PARAGRAPH_ORDER = ['w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:framePr', 'w:widowControl', 'w:numPr', 'w:suppressLineNumbers', 'w:pBdr', 'w:shd', 'w:tabs', 'w:suppressAutoHyphens', 'w:spacing', 'w:ind', 'w:contextualSpacing', 'w:mirrorIndents', 'w:jc', 'w:textDirection', 'w:textAlignment', 'w:outlineLvl', 'w:divId', 'w:cnfStyle', 'w:rPr', 'w:sectPr', 'w:pPrChange']

const blockOf = (element: XmlElement): DocumentBlock => ({ kind: element.name === 'w:p' ? 'paragraph' : element.name === 'w:tbl' ? 'table' : 'other', element })
/** Blocks of the body. Content controls are opened, so their paragraphs are listed too. */
export const listBlocks = (doc: WordDocument): DocumentBlock[] => {
  const walk = (parent: XmlElement): DocumentBlock[] => elements(parent).flatMap(element =>
    element.name === 'w:sdt' ? walk(first(element, 'w:sdtContent') ?? element) : element.name === 'w:sectPr' || element.name.startsWith('w:bookmark') ? [] : [blockOf(element)])
  return walk(bodyOf(doc))
}
const parentOf = (root: XmlElement, child: XmlElement): XmlElement | undefined => {
  if (root.children.includes(child)) return root
  for (const element of elements(root)) { const found = parentOf(element, child); if (found) return found }
  return undefined
}
/** Put finished XML into the body and return its blocks. */
export const insertXml = (doc: WordDocument, xml: string, { after }: Placement = {}): DocumentBlock[] => {
  const body = editBody(doc), added = parseFragment(xml)
  const parent = after ? parentOf(body, after.element) ?? failDocument('that block is no longer in the document.') : body
  const last = parent.children.findIndex(node => isElement(node) && node.name === 'w:sectPr')
  parent.children.splice(after ? parent.children.indexOf(after.element) + 1 : last < 0 ? parent.children.length : last, 0, ...added)
  return added.map(blockOf)
}
export const removeBlock = (doc: WordDocument, block: DocumentBlock): void => {
  const parent = parentOf(editBody(doc), block.element)
  if (parent) parent.children.splice(parent.children.indexOf(block.element), 1)
}
/** Text width between the margins of the last section, in points. */
export const textWidth = (doc: WordDocument): number => {
  const section = first(bodyOf(doc), 'w:sectPr'), size = first(section, 'w:pgSz'), margins = first(section, 'w:pgMar'), read = (element: XmlElement | undefined, name: string, fallback: number) => Number(attribute(element, name) ?? fallback) / 20
  return Math.max(72, read(size, 'w:w', 12_240) - read(margins, 'w:left', 1_440) - read(margins, 'w:right', 1_440))
}
export const bodyContext = (doc: WordDocument, extra: Partial<WriteContext> = {}): WriteContext => ({ doc, part: doc.main, width: textWidth(doc), ...extra })

export const addParagraph = (doc: WordDocument, content: DocumentContent, format: ParagraphFormat & Placement = {}): DocumentBlock => insertXml(doc, paragraphXml(bodyContext(doc), content, format), format)[0]!
export const addHeading = (doc: WordDocument, level: 1 | 2 | 3 | 4 | 5 | 6, content: DocumentContent, format: ParagraphFormat & Placement = {}): DocumentBlock => addParagraph(doc, content, { ...format, style: `heading ${level}` })
/** Add one list. An item is text, or text with a level from 0 to 8. */
export const addList = (doc: WordDocument, items: ReadonlyArray<DocumentContent | { content: DocumentContent; level: number }>, options: { ordered?: boolean; start?: number } & Placement = {}): DocumentBlock[] => {
  const id = startList(doc, Boolean(options.ordered), options.start)
  return insertXml(doc, items.map(item => {
    const { content, level } = typeof item === 'object' && 'content' in item ? item : { content: item, level: 0 }
    return paragraphXml(bodyContext(doc), content, { style: 'List Paragraph', list: { id, level } })
  }).join(''), options)
}
export const addPageBreak = (doc: WordDocument, place: Placement = {}): DocumentBlock => insertXml(doc, '<w:p><w:r><w:br w:type="page"/></w:r></w:p>', place)[0]!
export const addPicture = (doc: WordDocument, bytes: Uint8Array, options: { alt?: string; width?: number; align?: ParagraphFormat['align'] } & Placement = {}): DocumentBlock => {
  const drawing = pictureXml(bodyContext(doc), bytes, options) ?? failDocument('only PNG, JPEG and GIF pictures can be added.')
  return insertXml(doc, `<w:p>${options.align ? `<w:pPr><w:jc w:val="${options.align === 'justify' ? 'both' : options.align}"/></w:pPr>` : ''}<w:r>${drawing}</w:r></w:p>`, options)[0]!
}

const isCell = (cell: TableCell): cell is Exclude<TableCell, DocumentContent> => typeof cell === 'object' && !Array.isArray(cell)
export const tableXml = (context: WriteContext, input: TableInput): string => {
  const { doc } = context, rows = input.rows.map(row => row.map(cell => isCell(cell) ? cell : { content: cell } as Exclude<TableCell, DocumentContent>))
  const headers = input.headerRows ?? 0, covered: Array<Array<{ columns: number; cell: (typeof rows)[number][number] } | undefined>> = rows.map(() => [])
  // Lay the cells out first, so cells that cover several rows leave their place in the rows below.
  const placed = rows.map((row, rowIndex) => {
    const line: Array<{ cell: (typeof row)[number]; columns: number; start: boolean }> = []
    let column = 0
    const fill = (): void => { for (let held = covered[rowIndex]![column]; held; held = covered[rowIndex]![column]) { line.push({ ...held, start: false }); column += held.columns } }
    for (const cell of row) {
      fill()
      const columns = Math.max(1, cell.columns ?? 1), down = Math.min(cell.rows ?? 1, rows.length - rowIndex)
      for (let below = 1; below < down; below += 1) covered[rowIndex + below]![column] = { columns, cell }
      line.push({ cell, columns, start: true })
      column += columns
    }
    fill()
    return { line, width: column }
  })
  const count = Math.max(1, ...placed.map(row => row.width)), total = input.widths?.reduce((sum, width) => sum + width, 0) ?? context.width ?? 468
  const widths = Array.from({ length: count }, (_, index) => twips(input.widths?.[index] ?? total / count)), headerFill = OFFICE_THEME_COLORS.accent1.hex
  const body = placed.map(({ line, width }, rowIndex) => {
    const header = rowIndex < headers, change = input.changes?.[rowIndex], properties = [input.rowHeight && `<w:trHeight w:val="${twips(input.rowHeight)}" w:hRule="atLeast"/>`, header && '<w:tblHeader/>'].filter(Boolean).join('')
      + (change ? `<w:${change.kind === 'insert' ? 'ins' : 'del'}${changeAttributes(doc, change)}/>` : '')
    let column = 0
    const cells = [...line, ...(width < count ? [{ cell: { content: '' } as (typeof line)[number]['cell'], columns: count - width, start: true }] : [])].map(({ cell, columns, start }) => {
      const at = column
      column += columns
      const shading = cell.shading ? hexColor(cell.shading) : header ? headerFill : '', alignment = cell.align ?? input.align?.[at] ?? undefined
      const merged = !start ? '<w:vMerge/>' : (cell.rows ?? 1) > 1 ? '<w:vMerge w:val="restart"/>' : ''
      const content = !start ? '' : header ? (typeof cell.content === 'string' ? [{ text: cell.content }] : cell.content).map(run => ({ ...run, bold: true, color: run.color ?? (cell.shading ? undefined : 'FFFFFF') })) : cell.content
      return `<w:tc><w:tcPr><w:tcW w:w="${widths.slice(at, at + columns).reduce((sum, value) => sum + value, 0)}" w:type="dxa"/>${columns > 1 ? `<w:gridSpan w:val="${columns}"/>` : ''}${merged}${shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${shading}"/>` : ''}${cell.verticalAlign ? `<w:vAlign w:val="${cell.verticalAlign}"/>` : ''}</w:tcPr>${paragraphXml(context, content, { align: alignment ?? undefined })}</w:tc>`
    }).join('')
    return `<w:tr>${properties ? `<w:trPr>${properties}</w:trPr>` : ''}${cells}</w:tr>`
  }).join('')
  const borderColor = input.borderColor ? hexColor(input.borderColor) : OFFICE_THEME_COLORS.dk2.hex, borders = `<w:tblBorders>${TABLE_EDGES.map(edge => `<w:${edge} w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/>`).join('')}</w:tblBorders>`
  return `<w:tbl><w:tblPr><w:tblStyle w:val="${styleId(doc, 'Table Grid')}"/><w:tblW w:w="${widths.reduce((sum, width) => sum + width, 0)}" w:type="dxa"/>${borders}<w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="${headers ? 1 : 0}" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${body}</w:tbl>`
}
export const addTable = (doc: WordDocument, input: TableInput, place: Placement = {}): DocumentBlock =>
  insertXml(doc, tableXml(bodyContext(doc), input), place)[0]!
export const tableRows = (block: DocumentBlock): XmlElement[][] => elements(block.element, 'w:tr').map(row => elements(row, 'w:tc'))
/** Replace the text of one cell. Its width, borders and shading stay. */
export const setTableCell = (doc: WordDocument, block: DocumentBlock, row: number, column: number, content: DocumentContent): void => {
  editBody(doc)
  const cell = tableRows(block)[row]?.[column] ?? failDocument(`the table has no cell at row ${row + 1}, column ${column + 1}.`), format = first(cell, 'w:p', 'w:pPr')
  const paragraph = parseFragment(paragraphXml(bodyContext(doc), content))[0]!
  if (format) paragraph.children.unshift(format)
  cell.children = [...cell.children.filter(node => isElement(node) && node.name === 'w:tcPr'), paragraph]
}
/** Turn a table into ordinary paragraphs, one for each cell paragraph. */
export const unwrapTable = (doc: WordDocument, block: DocumentBlock): void => {
  const parent = parentOf(editBody(doc), block.element) ?? failDocument('that table is no longer in the document.')
  parent.children.splice(parent.children.indexOf(block.element), 1, ...tableRows(block).flat().flatMap(cell => elements(cell, 'w:p')))
}

const sectionOf = (doc: WordDocument): XmlElement => {
  const body = editBody(doc)
  return first(body, 'w:sectPr') ?? (body.children.push(...parseFragment('<w:sectPr/>')), first(body, 'w:sectPr')!)
}
/** Set the page of the last section, which is the whole document until `addSection` splits it. */
export const setPage = (doc: WordDocument, page: PageSetup): void => {
  const section = sectionOf(doc), old = first(section, 'w:pgSz'), points = (name: string, fallback: number): number => Number(attribute(old, name) ?? fallback) / 20
  let [width, height]: readonly [number, number] = page.size ? PAGE_SIZES[page.size] : [points('w:w', 12_240), points('w:h', 15_840)]
  const landscape = page.orientation ? page.orientation === 'landscape' : attribute(old, 'w:orient') === 'landscape'
  if (landscape !== width > height) [width, height] = [height, width]
  putOrdered(section, parseFragment(`<w:pgSz w:w="${twips(width)}" w:h="${twips(height)}"${landscape ? ' w:orient="landscape"' : ''}/>`)[0]!, SECTION_ORDER)
  if (page.margins) {
    const named = typeof page.margins === 'string' ? MARGINS[page.margins] : undefined, sides = typeof page.margins === 'object' ? page.margins : {}
    const margins = first(section, 'w:pgMar') ?? putOrdered(section, parseFragment('<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>')[0]!, SECTION_ORDER)
    for (const side of ['top', 'right', 'bottom', 'left'] as const) { const value = named ? named[side === 'top' || side === 'bottom' ? 0 : 1] : sides[side]; if (value !== undefined) setAttribute(margins, `w:${side}`, String(twips(value))) }
  }
  if (page.columns) putOrdered(section, parseFragment(`<w:cols w:num="${Math.min(6, Math.max(1, Math.floor(page.columns)))}" w:space="720"/>`)[0]!, SECTION_ORDER)
}
/** End the current section here. Later content starts a new one, which takes `page`. */
export const addSection = (doc: WordDocument, page: PageSetup = {}, start: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage' = 'nextPage'): void => {
  const section = sectionOf(doc), ended = structuredClone(section)
  insertXml(doc, '<w:p><w:pPr/></w:p>').at(-1)!.element.children.forEach(node => { if (isElement(node)) node.children.push(ended) })
  putOrdered(section, parseFragment(`<w:type w:val="${start}"/>`)[0]!, SECTION_ORDER)
  setPage(doc, page)
}

const PAGE_MARKS: Record<string, [string, string]> = { page: ['PAGE', '1'], pages: ['NUMPAGES', '1'], date: ['DATE \\@ "d MMMM yyyy"', ''], title: ['TITLE', ''] }
/** Set a header or footer. `{page}`, `{pages}`, `{date}` and `{title}` become live fields; a tab moves to the centre, then the right. */
export const setPageEdge = (doc: WordDocument, edge: 'header' | 'footer', content: DocumentContent, options: { on?: PageEdge; align?: ParagraphFormat['align'] } = {}): void => {
  const on = options.on ?? 'default', section = sectionOf(doc), name = `w:${edge}Reference`, known = elements(section, name).find(entry => (attribute(entry, 'w:type') ?? 'default') === on)
  const path = relationshipsOf(doc, doc.main).find(entry => entry.id === attribute(known, 'r:id') && hasPart(doc, entry.target))?.target
    ?? addPart(doc, freePartName(doc, `word/${edge}`, 'xml'), `${XML_HEADER}<w:${edge === 'header' ? 'hdr' : 'ftr'} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE_REL}"/>`, edge)
  const context: WriteContext = { doc, part: path, width: textWidth(doc) }, runs = typeof content === 'string' ? [{ text: content }] : content
  const inner = runs.map(run => run.text.split(/(\{(?:page|pages|date|title)\})/).map(piece => {
    const field = PAGE_MARKS[piece.slice(1, -1)]
    return field && piece.startsWith('{') ? fieldXml(field[0], field[1]) : piece || ('object' in run && run.object) ? runsXml(context, [{ ...run, text: piece }]) : ''
  }).join('')).join('')
  const paragraph = paragraphXml(context, '', { style: edge, align: options.align })
  editPart(doc, path).children = parseFragment(paragraph.replace('</w:p>', () => `${inner}</w:p>`))
  if (!known) {
    const reference = parseFragment(`<${name} w:type="${on}" xmlns:r="${OFFICE_REL}" r:id="${relate(doc, doc.main, edge, path)}"/>`)[0]!
    section.children.splice(elements(section, 'w:headerReference').length * (edge === 'footer' ? 1 : 0), 0, reference)
  }
  if (on === 'first') putOrdered(section, parseFragment('<w:titlePg/>')[0]!, SECTION_ORDER)
  if (on === 'even') {
    const settings = editPart(doc, ensureRolePart(doc, 'settings', baseSettingsXml))
    if (!first(settings, 'w:evenAndOddHeaders')) putOrdered(settings, parseFragment('<w:evenAndOddHeaders/>')[0]!, ['w:writeProtection', 'w:view', 'w:zoom', 'w:removePersonalInformation', 'w:mirrorMargins', 'w:trackRevisions', 'w:documentProtection', 'w:defaultTabStop', 'w:evenAndOddHeaders', 'w:drawingGridHorizontalSpacing', 'w:characterSpacingControl', 'w:footnotePr', 'w:endnotePr', 'w:compat', 'w:rsids'])
  }
}
/** Text of the headers or footers the last section shows, by page kind. */
export const pageEdgeParts = (doc: WordDocument, edge: 'header' | 'footer'): Array<{ on: PageEdge; path: string }> => elements(first(bodyOf(doc), 'w:sectPr'), `w:${edge}Reference`).flatMap(entry => {
  const path = relationshipsOf(doc, doc.main).find(relation => relation.id === attribute(entry, 'r:id'))?.target
  return path && hasPart(doc, path) ? [{ on: (attribute(entry, 'w:type') ?? 'default') as PageEdge, path }] : []
})

/** A table of contents from the headings. Word can refresh it; the entries are already filled in. */
export const contentsXml = (doc: WordDocument, headings: ReadonlyArray<{ level: number; text: string; bookmark: string }>, depth = 3): string => {
  const shown = headings.filter(heading => heading.level <= depth), field = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
  if (shown.length === 0) return ''
  return shown.map((heading, index) => {
    const paragraph = paragraphXml({ doc, part: doc.main }, [{ text: heading.text, href: `#${heading.bookmark}` }], { style: `toc ${Math.min(3, heading.level)}` })
      .replace(new RegExp(`<w:rPr><w:rStyle w:val="${styleId(doc, 'Hyperlink')}"/></w:rPr>`), '')
    const opened = index > 0 ? paragraph : paragraph.replace('</w:pPr>', () => `</w:pPr>${field('begin')}<w:r><w:instrText xml:space="preserve"> TOC \\o "1-${depth}" \\h \\z \\n \\u </w:instrText></w:r>${field('separate')}`)
    return index === shown.length - 1 ? opened.replace(/<\/w:p>$/, () => `${field('end')}</w:p>`) : opened
  }).join('')
}
export { bookmarkName }

/** Styles in the file, by the names Word shows. */
export const listStyles = (doc: WordDocument): Array<{ id: string; name: string; kind: string; basedOn?: string }> => {
  const path = rolePart(doc, 'styles')
  return elements(path ? readPart(doc, path) : undefined, 'w:style').map(entry => ({ id: attribute(entry, 'w:styleId') ?? '', name: attribute(first(entry, 'w:name'), 'w:val') ?? '', kind: attribute(entry, 'w:type') ?? '',
    ...(first(entry, 'w:basedOn') ? { basedOn: attribute(first(entry, 'w:basedOn'), 'w:val') } : {}) }))
}
/** Use the whole style table of another document, such as a company template. */
export const copyStyles = (from: WordDocument, to: WordDocument): void => {
  const source = rolePart(from, 'styles') ?? failDocument('the template has no styles.'), target = ensureRolePart(to, 'styles', '<w:styles/>')
  editPart(to, target)
  to.trees.set(target, structuredClone((readPart(from, source), from.trees.get(source)!)))
}
export const removeStyle = (doc: WordDocument, id: string): void => {
  const path = rolePart(doc, 'styles')
  if (!path) return
  const styles = editPart(doc, path)
  styles.children = styles.children.filter(node => !isElement(node) || attribute(node, 'w:styleId') !== id)
  for (const use of descendants(editPart(doc, doc.main), 'w:pPr', 'w:rPr', 'w:tblPr')) for (const name of ['w:pStyle', 'w:rStyle', 'w:tblStyle']) if (attribute(first(use, name), 'w:val') === id) removeNamed(use, name)
}
