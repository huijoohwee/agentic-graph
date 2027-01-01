import { inlineText, type DocumentRun } from '../markdown/inlineRuns.js'
import { interpolateVariables } from '../markdown/markdownLines.js'
import { headingAnchorId } from '../markdown/slugify.js'
import { extractInlineAssets } from '../presentation/slideAssets.js'
import { bodyContext, contentsXml, insertXml, listBlocks, MARGINS, PAGE_SIZES, removeBlock, setPage, setPageEdge, tableXml } from './documentBlocks.js'
import { paragraphXml, startList, storeComment, type DocumentAssets, type WriteContext } from './documentContent.js'
import { createDocument, DOCUMENT_MIME_TYPE, openDocument, saveDocument, setDocumentProperties } from './documentPackage.js'
import { blockText, parseMarkdownDocument, type MarkdownBlock } from './markdownBlocks.js'

export type MarkdownDocumentInput = {
  markdown: string
  title?: string
  author?: string
  variables?: Record<string, string | number>
  /** Comments that the Markdown does not carry itself. They belong to the first paragraph. */
  comments?: ReadonlyArray<{ id?: string; author: string; text: string; date?: string; resolved?: boolean; replies?: ReadonlyArray<{ author: string; text: string; date?: string }> }>
  /** Bytes of the pictures the Markdown names, by the address it uses. */
  assets?: DocumentAssets
  /** A .docx or .dotx whose styles, page, headers and footers the new document takes. Its text is replaced. */
  template?: Uint8Array
  /** Write tracked changes and comments. Otherwise the final text is written. */
  review?: boolean
}
export type DocumentArtifact = {
  bytes: Uint8Array<ArrayBuffer>
  mimeType: typeof DOCUMENT_MIME_TYPE
  title: string
  paragraphCount: number; headingCount: number; tableCount: number; commentCount: number; changeCount: number
  /** What the file could not take, in plain words. */
  findings: string[]
}

const pick = <T extends object>(options: T, value: string | undefined): keyof T | undefined => Object.keys(options).find(key => key.toLowerCase() === value?.trim().toLowerCase()) as keyof T | undefined
const CHECKBOX = (checked: boolean): string => `<w:sdt><w:sdtPr><w14:checkbox xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w14:checked w14:val="${checked ? 1 : 0}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/></w:rPr><w:t>${checked ? '☒' : '☐'}</w:t></w:r></w:sdtContent></w:sdt><w:r><w:t xml:space="preserve"> </w:t></w:r>`
/** The text a reader gets once every change is accepted. */
const finalRuns = (runs: readonly DocumentRun[]): DocumentRun[] => runs.filter(run => run.change?.kind !== 'delete' && run.object?.kind !== 'comment').map(({ change: _, ...run }) => run)
const finalBlock = (block: MarkdownBlock): MarkdownBlock[] => {
  if (block.kind === 'table') {
    const rows = block.rows.map(row => row.map(cell => ({ ...cell, runs: finalRuns(cell.runs) }))), kept = rows.filter((row, index) => row.some(cell => cell.runs.length > 0) || block.rows[index]!.every(cell => cell.runs.length === 0))
    return kept.length > 0 ? [{ ...block, rows: kept }] : []
  }
  if (!('runs' in block)) return [block]
  const runs = finalRuns(block.runs)
  return runs.length > 0 || block.runs.length === 0 ? [{ ...block, runs }] : []
}

const BODY_SIZE = 11, CELL_PADDING = 12
/** Give each column room for its longest word, then share what is left by length. Very wide tables get smaller type. */
const fitColumns = (rows: ReadonlyArray<ReadonlyArray<{ runs: readonly DocumentRun[]; columns?: number }>>, total: number): { widths?: number[]; size?: number } => {
  const count = rows[0]?.length ?? 0
  if (count < 2 || rows.some(row => row.length !== count || row.some(cell => (cell.columns ?? 1) > 1))) return {}
  const measure = (text: string): number => [...text].reduce((sum, character) => sum + (/[\u1100-\uffdc]/.test(character) ? 1 : /[ilj.,:;|' ]/.test(character) ? 0.3 : /[A-Z0-9mwMW@%]/.test(character) ? 0.74 : 0.57), 0) * BODY_SIZE
  const columns = Array.from({ length: count }, (_, column) => {
    const texts = rows.map((row, index) => ({ text: inlineText(row[column]!.runs), bold: index === 0 ? 1.1 : 1 }))
    return { least: Math.max(...texts.flatMap(({ text, bold }) => text.split(/\s+/).map(word => Math.min(measure(word) * bold, total / 3)))) + CELL_PADDING, full: Math.min(total, Math.max(...texts.map(({ text, bold }) => measure(text) * bold)) + CELL_PADDING) }
  })
  const least = columns.reduce((sum, column) => sum + column.least, 0), spare = total - least, wish = columns.reduce((sum, column) => sum + Math.max(1, column.full - column.least), 0)
  if (spare < 0) {
    // Only the words shrink with the type. The cell padding stays.
    const scale = (total - count * CELL_PADDING) / (least - count * CELL_PADDING)
    return { widths: columns.map(column => (column.least - CELL_PADDING) * scale + CELL_PADDING), size: Math.max(6, Math.floor(BODY_SIZE * scale * 2) / 2) }
  }
  return { widths: columns.map(column => column.least + spare * Math.max(1, column.full - column.least) / wish) }
}

/** Build a Word file from Markdown. The same input always gives the same bytes. */
export const buildDocumentFromMarkdown = (input: MarkdownDocumentInput): DocumentArtifact => {
  const inline = extractInlineAssets(interpolateVariables(String(input.markdown ?? ''), input.variables)), parsed = parseMarkdownDocument(inline.markdown), review = input.review ?? true
  const blocks = review ? parsed.blocks : parsed.blocks.flatMap(finalBlock), findings: string[] = [], missing = new Set<string>()
  if (blocks.length === 0) throw new Error('Document Markdown must contain one or more bounded blocks.')
  const title = (input.title || parsed.title || blocks.map(blockText).find(text => text.trim()) || 'Document').trim().slice(0, 240) || 'Document'
  const doc = input.template ? openDocument(input.template) : createDocument()
  setDocumentProperties(doc, { title, ...(input.author ? { author: input.author } : {}) })
  if (input.template) for (const block of listBlocks(doc)) removeBlock(doc, block)

  const { settings } = parsed, size = pick(PAGE_SIZES, settings.size), margins = pick(MARGINS, settings.margins), orientation = pick({ portrait: 1, landscape: 1 }, settings.orientation), columns = Number.parseInt(settings.columns ?? '', 10)
  for (const [name, value, known] of [['size', settings.size, size], ['margins', settings.margins, margins], ['orientation', settings.orientation, orientation]] as const) if (value && !known) findings.push(`The page ${name} "${value}" is not known, so it was left as it is.`)
  if (size || margins || orientation || columns > 0) setPage(doc, { ...(size ? { size } : {}), ...(margins ? { margins } : {}), ...(orientation ? { orientation } : {}), ...(columns > 0 ? { columns } : {}) })

  const context: WriteContext = bodyContext(doc, { assets: { ...input.assets, ...inline.assets }, notes: parsed.notes, comments: new Map(), openComments: new Set(), missing: source => missing.add(source) })
  const marks = (id: string): number => blocks.reduce((count, block) => count + [...('runs' in block ? [block.runs] : block.kind === 'table' ? block.rows.flat().map(cell => cell.runs) : [])].flat().filter(run => run.object?.kind === 'comment' && run.object.id === id).length, 0)
  const anchored = review ? parsed.comments : [], loose: number[] = []
  for (const comment of anchored) {
    const found = marks(comment.id), id = storeComment(doc, comment)
    if (found === 2) context.comments!.set(comment.id, id)
    else loose.push(id)
  }
  if (review) for (const comment of input.comments ?? []) {
    const parent = storeComment(doc, comment)
    loose.push(parent, ...(comment.replies ?? []).map(reply => storeComment(doc, { ...reply, replyTo: parent })))
  }

  const seen = new Map<string, number>(), headings = blocks.flatMap(block => {
    if (block.kind !== 'heading') return []
    const text = blockText(block), slug = headingAnchorId(text), count = seen.get(slug) ?? 0
    seen.set(slug, count + 1)
    return [{ block, level: block.level, text, bookmark: count ? `${slug}-${count}` : slug }]
  })
  // The list each level is in. A level starts again under every new parent item.
  const levels: Array<{ id: number; key: string }> = []
  let paragraphs = 0, tables = 0
  const xml = blocks.map((block, index): string => {
    if (block.kind === 'pageBreak') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    if (block.kind === 'rule') return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>'
    if (block.kind === 'contents') return contentsXml(doc, headings)
    if (block.kind === 'table') {
      tables += 1
      const changes = block.rows.map(row => { const change = row.flatMap(cell => cell.runs)[0]?.change; return change && row.every(cell => cell.runs.every(run => run.change?.kind === change.kind)) ? change : undefined })
      const { widths, size } = fitColumns(block.rows, context.width!)
      const table = tableXml(context, { headerRows: block.header, align: block.align, changes, widths, rows: block.rows.map(row => row.map(({ runs, ...cell }) => ({ content: size ? runs.map(run => ({ size, ...run })) : runs, ...cell }))) })
      // Word joins two tables that touch, and needs a paragraph after a table that ends the document.
      return blocks[index + 1]?.kind === 'table' || index === blocks.length - 1 ? `${table}<w:p><w:pPr><w:spacing w:after="0"/></w:pPr></w:p>` : table
    }
    paragraphs += 1
    if (block.kind === 'code') return paragraphXml(context, [{ text: block.text }], { style: 'Code Block' })
    if (block.kind === 'heading') return paragraphXml(context, block.runs, { style: `heading ${block.level}`, bookmark: headings.find(heading => heading.block === block)!.bookmark })
    if (block.kind === 'quote') return paragraphXml(context, block.runs, { style: 'Quote' })
    if (block.kind === 'paragraph') return paragraphXml(context, block.runs, { align: block.align })
    if (block.kind !== 'item') return ''
    const key = `${block.list}:${block.ordered}`
    levels.length = Math.min(levels.length, block.level + 1)
    if (levels[block.level]?.key !== key) levels[block.level] = { key, id: startList(doc, block.ordered, block.start, block.level) }
    const item = paragraphXml(context, block.runs, { style: 'List Paragraph', list: { id: levels[block.level]!.id, level: block.level } })
    return block.task === null ? item : item.replace('</w:pPr>', () => `</w:pPr>${CHECKBOX(block.task!)}`)
  })
  if (loose.length > 0) {
    const at = xml.findIndex(text => text.startsWith('<w:p>') && /<w:r>/.test(text) && !/w:type="page"/.test(text)), target = at < 0 ? xml.push('<w:p></w:p>') - 1 : at
    const start = loose.map(id => `<w:commentRangeStart w:id="${id}"/>`).join(''), end = loose.map(id => `<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`).join('')
    xml[target] = xml[target]!.replace(/^<w:p>(<w:pPr>[\s\S]*?<\/w:pPr>(?!<\/))?/, (_, format: string | undefined) => `<w:p>${format ?? ''}${start}`).replace(/<\/w:p>$/, () => `${end}</w:p>`)
  }
  insertXml(doc, xml.join(''))
  for (const [edge, text, on] of [['header', settings.header, 'default'], ['footer', settings.footer, 'default'], ['header', settings.firstHeader, 'first'], ['footer', settings.firstFooter, 'first']] as const)
    if (text !== undefined) setPageEdge(doc, edge, text, { on, align: edge === 'footer' ? 'center' : undefined })
  for (const source of missing) findings.push(`The picture "${source.startsWith('asset:') ? 'embedded in the text' : source}" was left out: the file was not available, or it is not a PNG, JPEG or GIF.`)
  const changes = blocks.flatMap(block => 'runs' in block ? block.runs : block.kind === 'table' ? block.rows.flat().flatMap(cell => cell.runs) : []).map(run => run.change).filter(Boolean)
  return { bytes: saveDocument(doc), mimeType: DOCUMENT_MIME_TYPE, title, paragraphCount: paragraphs, headingCount: headings.length, tableCount: tables,
    commentCount: anchored.length + (review ? input.comments?.length ?? 0 : 0), changeCount: new Set(changes).size, findings }
}
