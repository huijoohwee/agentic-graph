import { type DocumentRun, type InlineObject } from '../markdown/inlineRuns.js'
import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import { OFFICE_REL } from '../office/officePackage.js'
import { OFFICE_CODE_FONT, OFFICE_THEME_COLORS } from '../office/officeTheme.js'
import { inspectAsset, type SlideAssets } from '../presentation/slideAssets.js'
import { abstractListXml, baseCommentsXml, baseNotesXml, baseNumberingXml, baseStylesXml, DEFAULT_STYLES } from './documentDefaults.js'
import { addPart, editPart, ensureRolePart, freePartName, readPart, relate, takeId, type WordDocument } from './documentPackage.js'
import { attribute, elements, first, parseFragment, type XmlElement } from '../office/xmlTree.js'

/** Plain text, or styled runs. */
export type DocumentContent = string | readonly DocumentRun[]
export type DocumentAssets = SlideAssets
export type ParagraphFormat = {
  /** Style name as Word shows it, such as `heading 1` or `Quote`. */
  style?: string
  align?: 'left' | 'center' | 'right' | 'justify'
  /** Distances in points. */
  spaceBefore?: number; spaceAfter?: number; lineSpacing?: number; indentLeft?: number; indentRight?: number; firstLine?: number
  shading?: string; border?: { color?: string; edges?: ReadonlyArray<'top' | 'left' | 'bottom' | 'right'> }
  keepWithNext?: boolean; pageBreakBefore?: boolean
  list?: { id: number; level: number }
  bookmark?: string
}
export type DocumentCommentInput = { author?: string; text: string; date?: string; resolved?: boolean; replyTo?: number }
/** What a paragraph needs while it is written: the part it goes to, pictures, and note and comment texts. */
export type WriteContext = {
  doc: WordDocument
  part: string
  assets?: DocumentAssets
  notes?: ReadonlyMap<string, readonly DocumentRun[]>
  comments?: Map<string, number>
  openComments?: Set<string>
  /** Widest picture in points. */
  width?: number
  missing?: (source: string) => void
}

const EMU_PER_POINT = 12_700
export const twips = (points: number): number => Math.round(points * 20)
export const hexColor = (value: string): string => {
  const hex = /^#?([\da-f]{6})$/i.exec(value)?.[1]
  if (!hex) throw new Error(`Word document: "${value}" is not a #RRGGBB color.`)
  return hex.toUpperCase()
}

/** The id of a style by its Word name, added from the defaults when the file lacks it. */
export const styleId = (doc: WordDocument, name: string): string => {
  const path = ensureRolePart(doc, 'styles', baseStylesXml), wanted = name.toLowerCase().replace(/\s+/g, '')
  const find = (): string | undefined => elements(readPart(doc, path), 'w:style').find(entry =>
    attribute(first(entry, 'w:name'), 'w:val')?.toLowerCase().replace(/\s+/g, '') === wanted || attribute(entry, 'w:styleId')?.toLowerCase() === wanted)?.attributes.find(([key]) => key === 'w:styleId')?.[1]
  const existing = find()
  if (existing) return existing
  const fallback = [...DEFAULT_STYLES].find(([id, xml]) => id.toLowerCase() === wanted || /<w:name w:val="([^"]+)"/.exec(xml)?.[1]?.toLowerCase().replace(/\s+/g, '') === wanted)?.[1]
  if (!fallback) throw new Error(`Word document: there is no style named "${name}".`)
  editPart(doc, path).children.push(...parseFragment(fallback.replace(' w:default="1"', '')))
  return find()!
}

/** Start a list. Each ordered list has numbering of its own, so it counts from `start` in every reader. */
export const startList = (doc: WordDocument, ordered: boolean, start = 1, level = 0): number => {
  const numbering = editPart(doc, ensureRolePart(doc, 'numbering', baseNumberingXml)), number = (element: XmlElement | undefined, name: string): number => Number(attribute(element, name) ?? 0)
  const abstracts = elements(numbering, 'w:abstractNum'), insertBefore = (names: readonly string[], xml: string): void => {
    const at = numbering.children.findIndex(node => node.kind === 'element' && names.includes(node.name))
    numbering.children.splice(at < 0 ? numbering.children.length : at, 0, ...parseFragment(xml))
  }
  const bullets = ordered ? undefined : abstracts.find(entry => attribute(first(entry, 'w:nsid'), 'w:val') === (0x5a000000 + number(entry, 'w:abstractNumId')).toString(16).toUpperCase() && attribute(first(entry, 'w:lvl', 'w:numFmt'), 'w:val') === 'bullet')
  const abstractId = bullets ? number(bullets, 'w:abstractNumId') : Math.max(-1, ...abstracts.map(entry => number(entry, 'w:abstractNumId'))) + 1
  if (!bullets) insertBefore(['w:num', 'w:numIdMacAtCleanup'], abstractListXml(abstractId, ordered, start, Math.min(8, level)))
  const id = Math.max(0, ...elements(numbering, 'w:num').map(entry => number(entry, 'w:numId'))) + 1
  insertBefore(['w:numIdMacAtCleanup'], `<w:num w:numId="${id}"><w:abstractNumId w:val="${abstractId}"/></w:num>`)
  return id
}

export const changeAttributes = (doc: WordDocument, change: { author?: string; date?: string }): string =>
  ` w:id="${takeId(doc)}" w:author="${escapeOfficeXml(change.author || 'Reviewer')}"${change.date ? ` w:date="${escapeOfficeXml(change.date)}"` : ''}`

const runProperties = (run: DocumentRun, linked: string): string => [
  linked && `<w:rStyle w:val="${linked}"/>`,
  (run.code || run.font) && `<w:rFonts${['ascii', 'hAnsi', 'cs'].map(slot => ` w:${slot}="${escapeOfficeXml(run.font ?? OFFICE_CODE_FONT)}"`).join('')}/>`,
  run.bold && '<w:b/>', run.italic && '<w:i/>', run.strike && '<w:strike/>',
  run.color && `<w:color w:val="${hexColor(run.color)}"/>`,
  run.size && `<w:sz w:val="${Math.round(run.size * 2)}"/><w:szCs w:val="${Math.round(run.size * 2)}"/>`,
  run.underline && '<w:u w:val="single"/>',
  (run.highlight || run.code) && `<w:shd w:val="clear" w:color="auto" w:fill="${run.highlight ? hexColor(run.highlight) : OFFICE_THEME_COLORS.lt2.hex}"/>`,
  run.script && `<w:vertAlign w:val="${run.script === 'sub' ? 'subscript' : 'superscript'}"/>`,
].filter(Boolean).join('')

const textXml = (text: string, deleted: boolean): string => text.split(/([\n\t])/).filter(Boolean).map(piece =>
  piece === '\n' ? '<w:br/>' : piece === '\t' ? '<w:tab/>' : `<w:${deleted ? 'delText' : 't'} xml:space="preserve">${escapeOfficeXml(piece)}</w:${deleted ? 'delText' : 't'}>`).join('')

/** Store a picture and return the XML that shows it, or null when the file type cannot be used. */
export const pictureXml = (context: WriteContext, bytes: Uint8Array, options: { alt?: string; width?: number } = {}): string | null => {
  const asset = inspectAsset(bytes)
  if (!asset || asset.kind !== 'image') return null
  const path = addPart(context.doc, freePartName(context.doc, 'word/media/image', asset.extension), bytes), id = relate(context.doc, context.part, 'image', path)
  const limit = context.width ?? 468, width = Math.min(limit, options.width ?? asset.width * 0.75), height = width * asset.height / asset.width
  const size = `cx="${Math.round(width * EMU_PER_POINT)}" cy="${Math.round(height * EMU_PER_POINT)}"`, number = takeId(context.doc), alt = escapeOfficeXml(options.alt ?? '')
  return `<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:docPr id="${number}" name="Picture ${number}" descr="${alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${number}" name="${path.split('/').pop()}" descr="${alt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="${OFFICE_REL}" r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
}

export const bookmarkName = (value: string): string => `_${value.normalize('NFKC').replace(/[^\p{L}\p{N}_]+/gu, '_')}`.slice(0, 40)
export const fieldXml = (code: string, shown: string, properties = ''): string => `<w:fldSimple w:instr=" ${escapeOfficeXml(code)} "><w:r>${properties}<w:t xml:space="preserve">${escapeOfficeXml(shown)}</w:t></w:r></w:fldSimple>`

/** Add a footnote or endnote and return the XML of its mark. */
export const noteXml = (context: WriteContext, content: DocumentContent, kind: 'footnote' | 'endnote' = 'footnote'): string => {
  const path = ensureRolePart(context.doc, `${kind}s`, baseNotesXml(kind)), root = editPart(context.doc, path), mark = styleId(context.doc, 'footnote reference')
  const id = Math.max(0, ...elements(root, `w:${kind}`).map(entry => Number(attribute(entry, 'w:id') ?? 0))) + 1
  const body = paragraphXml({ ...context, part: path, notes: undefined }, content, { style: 'footnote text' })
  const at = body.indexOf('</w:pPr>') + '</w:pPr>'.length
  root.children.push(...parseFragment(`<w:${kind} w:id="${id}">${body.slice(0, at)}<w:r><w:rPr><w:rStyle w:val="${mark}"/></w:rPr><w:${kind}Ref/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>${body.slice(at)}</w:${kind}>`))
  return `<w:r><w:rPr><w:rStyle w:val="${mark}"/></w:rPr><w:${kind}Reference w:id="${id}"/></w:r>`
}

const PARA_ID = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"', EXTENDED = 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended'
/** Write a comment's text. The caller marks the words it belongs to. */
export const storeComment = (doc: WordDocument, comment: DocumentCommentInput): number => {
  const path = ensureRolePart(doc, 'comments', baseCommentsXml), root = editPart(doc, path), author = comment.author?.trim() || 'Reviewer', id = takeId(doc)
  const initials = author.split(/\s+/).map(part => part[0] ?? '').join('').slice(0, 4).toUpperCase(), key = (0x10000000 + id).toString(16).toUpperCase()
  const paragraph = paragraphXml({ doc, part: path }, comment.text, { style: 'annotation text' }).replace('<w:p>', `<w:p ${PARA_ID} w14:paraId="${key}">`)
  root.children.push(...parseFragment(`<w:comment w:id="${id}" w:author="${escapeOfficeXml(author)}"${comment.date ? ` w:date="${escapeOfficeXml(comment.date)}"` : ''} w:initials="${escapeOfficeXml(initials)}">${paragraph}</w:comment>`))
  if (!comment.resolved && comment.replyTo === undefined) return id
  const parent = elements(root, 'w:comment').find(entry => Number(attribute(entry, 'w:id')) === comment.replyTo), parentKey = parent && paragraphKey(parent)
  const extended = ensureExtended(doc)
  if (parentKey && !extended.children.some(node => node.kind === 'element' && attribute(node, 'w15:paraId') === parentKey)) extended.children.push(...parseFragment(`<w15:commentEx w15:paraId="${parentKey}" w15:done="0"/>`))
  extended.children.push(...parseFragment(`<w15:commentEx w15:paraId="${key}"${parentKey ? ` w15:paraIdParent="${parentKey}"` : ''} w15:done="${comment.resolved ? 1 : 0}"/>`))
  return id
}
export const paragraphKey = (comment: XmlElement): string | undefined => attribute(elements(comment, 'w:p').at(-1), 'w14:paraId')
export const ensureExtended = (doc: WordDocument): XmlElement => {
  const path = 'word/commentsExtended.xml'
  if (!readPart(doc, path)) {
    addPart(doc, path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"/>`, 'commentsExtended')
    relate(doc, doc.main, EXTENDED, path)
  }
  return editPart(doc, path)
}

const objectXml = (context: WriteContext, object: InlineObject): string => {
  const { doc } = context
  if (object.kind === 'break') return `<w:r><w:br w:type="${object.type}"/></w:r>`
  if (object.kind === 'field') return fieldXml(object.code, object.code.startsWith('MERGEFIELD ') ? `«${object.code.slice(11).trim()}»` : '1')
  if (object.kind === 'bookmark') { const id = takeId(doc); return `<w:bookmarkStart w:id="${id}" w:name="${escapeOfficeXml(bookmarkName(object.name))}"/><w:bookmarkEnd w:id="${id}"/>` }
  if (object.kind === 'note') { const note = context.notes?.get(object.id); return note ? noteXml(context, note) : `<w:r><w:t>${escapeOfficeXml(`[^${object.id}]`)}</w:t></w:r>` }
  if (object.kind === 'comment') {
    const id = context.comments?.get(object.id)
    if (id === undefined) return ''
    const open = context.openComments ??= new Set()
    if (!open.delete(object.id)) { open.add(object.id); return `<w:commentRangeStart w:id="${id}"/>` }
    return `<w:commentRangeEnd w:id="${id}"/><w:r><w:rPr><w:rStyle w:val="${styleId(doc, 'annotation reference')}"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`
  }
  const bytes = Object.hasOwn(context.assets ?? {}, object.source) ? context.assets![object.source]! : undefined
  const drawing = bytes && pictureXml(context, bytes, { alt: object.alt, width: object.width })
  if (drawing) return `<w:r>${drawing}</w:r>`
  context.missing?.(object.source)
  return object.alt ? `<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">${escapeOfficeXml(`[${object.alt}]`)}</w:t></w:r>` : ''
}

/** Runs, links and tracked changes of one paragraph. */
export const runsXml = (context: WriteContext, content: DocumentContent): string => {
  const runs = typeof content === 'string' ? [{ text: content } as DocumentRun] : content, { doc, part } = context
  return runs.map(run => {
    const deleted = run.change?.kind === 'delete'
    let inner: string
    if (run.object) inner = objectXml(context, run.object)
    else {
      if (!run.text) return ''
      const properties = runProperties(run, run.href ? styleId(doc, 'Hyperlink') : '')
      inner = `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}${textXml(run.text, deleted)}</w:r>`
    }
    // Comment marks and bookmarks sit beside a change, never inside it.
    if (run.change && !(run.object && ['comment', 'bookmark'].includes(run.object.kind))) inner = `<w:${deleted ? 'del' : 'ins'}${changeAttributes(doc, run.change)}>${inner}</w:${deleted ? 'del' : 'ins'}>`
    if (!run.href || run.object) return inner
    return run.href.startsWith('#') ? `<w:hyperlink w:anchor="${escapeOfficeXml(bookmarkName(run.href.slice(1)))}" w:history="1">${inner}</w:hyperlink>`
      : `<w:hyperlink xmlns:r="${OFFICE_REL}" r:id="${relate(doc, part, 'hyperlink', run.href, true)}" w:history="1">${inner}</w:hyperlink>`
  }).join('')
}

export const paragraphProperties = (doc: WordDocument, format: ParagraphFormat, change?: DocumentRun['change']): string => {
  const border = format.border && (format.border.edges ?? ['top', 'left', 'bottom', 'right'] as const), color = format.border?.color ? hexColor(format.border.color) : OFFICE_THEME_COLORS.dk2.hex
  const spacing = [format.spaceBefore !== undefined && ` w:before="${twips(format.spaceBefore)}"`, format.spaceAfter !== undefined && ` w:after="${twips(format.spaceAfter)}"`,
    format.lineSpacing !== undefined && ` w:line="${Math.round(format.lineSpacing * 240)}" w:lineRule="auto"`].filter(Boolean).join('')
  const indent = [format.indentLeft !== undefined && ` w:left="${twips(format.indentLeft)}"`, format.indentRight !== undefined && ` w:right="${twips(format.indentRight)}"`,
    format.firstLine !== undefined && (format.firstLine < 0 ? ` w:hanging="${twips(-format.firstLine)}"` : ` w:firstLine="${twips(format.firstLine)}"`)].filter(Boolean).join('')
  return [
    format.style && `<w:pStyle w:val="${styleId(doc, format.style)}"/>`, format.keepWithNext && '<w:keepNext/>', format.pageBreakBefore && '<w:pageBreakBefore/>',
    format.list && `<w:numPr><w:ilvl w:val="${Math.min(8, format.list.level)}"/><w:numId w:val="${format.list.id}"/></w:numPr>`,
    border && `<w:pBdr>${(['top', 'left', 'bottom', 'right'] as const).filter(edge => border.includes(edge)).map(edge => `<w:${edge} w:val="single" w:sz="6" w:space="1" w:color="${color}"/>`).join('')}</w:pBdr>`,
    format.shading && `<w:shd w:val="clear" w:color="auto" w:fill="${hexColor(format.shading)}"/>`,
    spacing && `<w:spacing${spacing}/>`, indent && `<w:ind${indent}/>`, format.align && `<w:jc w:val="${format.align === 'justify' ? 'both' : format.align}"/>`,
    change && `<w:rPr><w:${change.kind === 'delete' ? 'del' : 'ins'}${changeAttributes(doc, change)}/></w:rPr>`,
  ].filter(Boolean).join('')
}

export const paragraphXml = (context: WriteContext, content: DocumentContent, format: ParagraphFormat = {}): string => {
  const { doc } = context
  // A paragraph that is one tracked change is added or removed as a whole, its line included.
  const written = typeof content === 'string' ? [] : content.filter(run => !run.object || !['comment', 'bookmark'].includes(run.object.kind)), change = written[0]?.change
  const whole = change && written.every(run => run.change?.kind === change.kind) ? change : undefined
  const properties = paragraphProperties(doc, format, whole), runs = runsXml(context, content)
  const mark = format.bookmark ? takeId(doc) : 0
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ''}${mark ? `<w:bookmarkStart w:id="${mark}" w:name="${escapeOfficeXml(bookmarkName(format.bookmark!))}"/>` : ''}${runs}${mark ? `<w:bookmarkEnd w:id="${mark}"/>` : ''}</w:p>`
}
