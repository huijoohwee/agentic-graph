import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import { inlineText, parseInlineRuns, type InlineRun } from '../markdown/inlineRuns.js'
import { interpolateVariables, readFencedBlock, splitFrontmatter, splitLines } from '../markdown/markdownLines.js'
import {
  escapeOfficeXml,
  FIXED_OFFICE_TIMESTAMP,
  FIXED_ZIP_DATE,
  parseBoundedMarkdownPipeTable,
  type MarkdownPipeTableAlignment,
  type ParsedMarkdownPipeTable,
} from './markdownOfficeModel.js'
import { OFFICE_CODE_FONT, OFFICE_FONT, OFFICE_THEME_COLORS } from './officeTheme.js'

export const MARKDOWN_DOCUMENT_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const

export type MarkdownDocumentComment = { id: string; author: string; text: string }

export type MarkdownDocumentArtifactInput = {
  markdown: string
  title?: string
  variables?: Record<string, string | number>
  comments?: Array<MarkdownDocumentComment>
}

export type MarkdownDocumentArtifact = {
  bytes: Uint8Array<ArrayBuffer>
  mimeType: typeof MARKDOWN_DOCUMENT_MIME_TYPE
  title: string
  paragraphCount: number
  tableCount: number
  headingCount: number
}

export type ExtractedDocumentPreview = {
  title: string
  paragraphs: string[]
  tables: string[][][]
}

type DocumentBlock =
  | { kind: 'heading'; level: number; runs: InlineRun[]; plainText: string }
  | { kind: 'paragraph' | 'blockquote'; runs: InlineRun[]; plainText: string }
  | { kind: 'bullet' | 'numbered'; level: number; runs: InlineRun[]; plainText: string }
  | { kind: 'code'; text: string }
  | { kind: 'table'; table: ParsedMarkdownPipeTable }

const WORD_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const MAX_MARKDOWN_CHARACTERS = 512_000
const MAX_COMMENTS = 256
const MAX_DOCX_ARCHIVE_BYTES = 16 * 1024 * 1024
const MAX_DOCX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024
const MAX_DOCX_ENTRIES = 128

const isPipeLine = (line: string): boolean => line.trim().startsWith('|') && line.trim().endsWith('|')

const parseDocumentBlocks = (markdown: string): DocumentBlock[] => {
  if (markdown.length > MAX_MARKDOWN_CHARACTERS) {
    throw new Error('Document Markdown exceeds maximum bounded character limit.')
  }
  const source = splitLines(markdown)
  const lines = source.slice(splitFrontmatter(source).bodyStart)
  const blocks: DocumentBlock[] = []
  let paragraphLines: string[] = []
  let quoteLines: string[] = []

  const flushProse = (kind: 'paragraph' | 'blockquote', bucket: string[]): void => {
    if (bucket.length === 0) return
    const joined = bucket.join(' ').trim()
    bucket.length = 0
    if (!joined) return
    const runs = parseInlineRuns(joined)
    blocks.push({ kind, runs, plainText: inlineText(runs) })
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] || ''
    const fence = readFencedBlock(lines, index)
    if (fence) {
      flushProse('paragraph', paragraphLines)
      flushProse('blockquote', quoteLines)
      if (fence.code.length > 0) blocks.push({ kind: 'code', text: fence.code.join('\n') })
      index = fence.end
      continue
    }
    if (!line.trim()) {
      flushProse('paragraph', paragraphLines)
      flushProse('blockquote', quoteLines)
      continue
    }
    if (isPipeLine(line) && isPipeLine(lines[index + 1] || '')) {
      let endIndex = index + 2
      while (endIndex < lines.length && isPipeLine(lines[endIndex] || '')) endIndex += 1
      const parsedTable = parseBoundedMarkdownPipeTable(lines.slice(index, endIndex).join('\n'))
      if (parsedTable) {
        flushProse('paragraph', paragraphLines)
        flushProse('blockquote', quoteLines)
        blocks.push({ kind: 'table', table: parsedTable })
        index = endIndex - 1
        continue
      }
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushProse('paragraph', paragraphLines)
      flushProse('blockquote', quoteLines)
      continue
    }
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (headingMatch) {
      flushProse('paragraph', paragraphLines)
      flushProse('blockquote', quoteLines)
      const level = Math.min(6, Math.max(1, (headingMatch[1] || '#').length))
      const runs = parseInlineRuns((headingMatch[2] || '').trim())
      blocks.push({ kind: 'heading', level, runs, plainText: inlineText(runs) })
      continue
    }
    const quoteMatch = line.match(/^\s*>\s?(.*)$/)
    if (quoteMatch) {
      flushProse('paragraph', paragraphLines)
      const content = (quoteMatch[1] || '').trim()
      if (content) quoteLines.push(content)
      else flushProse('blockquote', quoteLines)
      continue
    }
    flushProse('blockquote', quoteLines)
    const listMatch = line.match(/^(\s*)([-+*]|\d+[.)])\s+(.+)$/)
    if (listMatch) {
      flushProse('paragraph', paragraphLines)
      const level = Math.min(8, Math.floor((listMatch[1] || '').length / 2))
      const kind = /^\d/.test(listMatch[2] || '') ? 'numbered' : 'bullet'
      const runs = parseInlineRuns((listMatch[3] || '').trim())
      blocks.push({ kind, level, runs, plainText: inlineText(runs) })
      continue
    }
    paragraphLines.push(line.trim())
  }

  flushProse('paragraph', paragraphLines)
  flushProse('blockquote', quoteLines)
  return blocks
}

const renderRunXml = (run: InlineRun): string => {
  const tags: string[] = []
  if (run.bold) tags.push('<w:b/>')
  if (run.italic) tags.push('<w:i/>')
  if (run.strike) tags.push('<w:strike/>')
  if (run.script) tags.push(`<w:vertAlign w:val="${run.script === 'sub' ? 'subscript' : 'superscript'}"/>`)
  if (run.code) tags.push(`<w:rFonts w:ascii="${OFFICE_CODE_FONT}" w:hAnsi="${OFFICE_CODE_FONT}"/><w:shd w:val="clear" w:color="auto" w:fill="${OFFICE_THEME_COLORS.lt2.hex}"/>`)
  const rPr = tags.length > 0 ? `<w:rPr>${tags.join('')}</w:rPr>` : ''
  return `<w:r>${rPr}<w:t xml:space="preserve">${escapeOfficeXml(run.text)}</w:t></w:r>`
}

const wrapParagraphXml = (pPrInner: string, runsXml: string, commentIds: readonly number[] = []): string => {
  const pPr = pPrInner ? `<w:pPr>${pPrInner}</w:pPr>` : ''
  const starts = commentIds.map(id => `<w:commentRangeStart w:id="${id}"/>`).join('')
  const ends = commentIds.map(id => `<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`).join('')
  return `<w:p>${pPr}${starts}${runsXml}${ends}</w:p>`
}

const alignmentXml = (alignment: MarkdownPipeTableAlignment): string =>
  `<w:jc w:val="${alignment === 'center' || alignment === 'right' ? alignment : 'left'}"/>`

const renderTableXml = (table: ParsedMarkdownPipeTable): string => {
  const colWidth = Math.max(1200, Math.floor(9360 / Math.max(1, table.columns.length)))
  const gridCols = table.columns.map(() => `<w:gridCol w:w="${colWidth}"/>`).join('')
  const renderCell = (text: string, colIdx: number, header: boolean): string => {
    const runs = parseInlineRuns(text, {}, header ? { bold: true } : {}).map(renderRunXml).join('')
    const shd = header ? `<w:shd w:val="clear" w:color="auto" w:fill="${OFFICE_THEME_COLORS.accent1.hex}"/>` : ''
    return `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/>${shd}</w:tcPr><w:p><w:pPr>${alignmentXml(table.alignments[colIdx] ?? null)}</w:pPr>${runs}</w:p></w:tc>`
  }
  const headerRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${table.columns.map((c, i) => renderCell(c, i, true)).join('')}</w:tr>`
  const bodyRows = table.rows.map(row => `<w:tr>${table.columns.map((_, i) => renderCell(row[i] ?? '', i, false)).join('')}</w:tr>`).join('')
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="${OFFICE_THEME_COLORS.dk2.hex}"/><w:left w:val="single" w:sz="4" w:space="0" w:color="${OFFICE_THEME_COLORS.dk2.hex}"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="${OFFICE_THEME_COLORS.dk2.hex}"/><w:right w:val="single" w:sz="4" w:space="0" w:color="${OFFICE_THEME_COLORS.dk2.hex}"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="${OFFICE_THEME_COLORS.dk2.hex}"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="${OFFICE_THEME_COLORS.dk2.hex}"/></w:tblBorders></w:tblPr><w:tblGrid>${gridCols}</w:tblGrid>${headerRow}${bodyRows}</w:tbl>`
}

const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${OFFICE_FONT}" w:hAnsi="${OFFICE_FONT}"/><w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="200" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:pPr><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:pPr><w:outlineLvl w:val="4"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading6"><w:name w:val="heading 6"/><w:pPr><w:outlineLvl w:val="5"/></w:pPr><w:rPr><w:b/><w:i/><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:rPr><w:rFonts w:ascii="${OFFICE_CODE_FONT}" w:hAnsi="${OFFICE_CODE_FONT}"/><w:sz w:val="20"/></w:rPr></w:style></w:styles>`

const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${[0, 1].map(abstractId => {
  const bullet = abstractId === 0
  const levels = Array.from({ length: 9 }, (_, lvl) => `<w:lvl w:ilvl="${lvl}"><w:start w:val="1"/><w:numFmt w:val="${bullet ? 'bullet' : 'decimal'}"/><w:lvlText w:val="${bullet ? '•' : `%${lvl + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(lvl + 1) * 720}" w:hanging="360"/></w:pPr></w:lvl>`).join('')
  return `<w:abstractNum w:abstractNumId="${abstractId}">${levels}</w:abstractNum>`
}).join('')}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`

const buildCommentsXml = (comments: readonly MarkdownDocumentComment[]): string => {
  const items = comments.map((comment, index) => {
    const author = String(comment.author || 'Reviewer').trim() || 'Reviewer'
    const initials = author.split(/\s+/).map(part => part[0] || '').join('').slice(0, 4).toUpperCase() || 'R'
    return `<w:comment w:id="${index}" w:author="${escapeOfficeXml(author)}" w:date="${FIXED_OFFICE_TIMESTAMP}" w:initials="${escapeOfficeXml(initials)}"><w:p><w:r><w:t xml:space="preserve">${escapeOfficeXml(comment.text)}</w:t></w:r></w:p></w:comment>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments ${WORD_NS}>${items}</w:comments>`
}

/** Build a deterministic Store-ZIP OOXML DOCX from bounded Markdown. */
export const buildDocumentArtifactFromMarkdown = (
  input: MarkdownDocumentArtifactInput,
): MarkdownDocumentArtifact => {
  const blocks = parseDocumentBlocks(interpolateVariables(String(input.markdown ?? ''), input.variables))
  if (blocks.length === 0) throw new Error('Document Markdown must contain one or more bounded blocks.')
  const comments = (input.comments ?? []).slice(0, MAX_COMMENTS)
  const commentIds = comments.map((_, idx) => idx)

  let paragraphCount = 0
  let tableCount = 0
  let headingCount = 0
  let anchoredComments = false
  let inferredTitle = ''

  const bodyParts = blocks.map(block => {
    if (block.kind === 'table') {
      tableCount += 1
      return renderTableXml(block.table)
    }
    const attachIds = !anchoredComments && commentIds.length > 0 ? commentIds : []
    anchoredComments = anchoredComments || attachIds.length > 0
    paragraphCount += 1
    if (block.kind === 'code') {
      return wrapParagraphXml('<w:pStyle w:val="CodeBlock"/>', renderRunXml({ text: block.text, code: true }), attachIds)
    }
    if (!inferredTitle && block.plainText) inferredTitle = block.plainText
    const runsXml = block.runs.map(renderRunXml).join('')
    if (block.kind === 'heading') {
      headingCount += 1
      return wrapParagraphXml(`<w:pStyle w:val="Heading${block.level}"/>`, runsXml, attachIds)
    }
    if (block.kind === 'bullet' || block.kind === 'numbered') {
      const numId = block.kind === 'bullet' ? 1 : 2
      return wrapParagraphXml(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${block.level}"/><w:numId w:val="${numId}"/></w:numPr>`, runsXml, attachIds)
    }
    if (block.kind === 'blockquote') return wrapParagraphXml('<w:pStyle w:val="Quote"/>', runsXml, attachIds)
    return wrapParagraphXml('', runsXml, attachIds)
  })

  if (!anchoredComments && commentIds.length > 0) {
    paragraphCount += 1
    bodyParts.push(wrapParagraphXml('', '', commentIds))
  }

  const title = String(input.title || inferredTitle || 'Document').trim().slice(0, 240) || 'Document'
  const hasComments = comments.length > 0
  const commentsOverride = hasComments ? '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>' : ''
  const commentsRel = hasComments ? '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>' : ''

  const xmlParts: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>${commentsOverride}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    'docProps/app.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>agentic-graph</Application><AppVersion>1.0</AppVersion></Properties>',
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeOfficeXml(title)}</dc:title><dc:creator>agentic-graph</dc:creator><cp:lastModifiedBy>agentic-graph</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${FIXED_OFFICE_TIMESTAMP}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${FIXED_OFFICE_TIMESTAMP}</dcterms:modified></cp:coreProperties>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${commentsRel}</Relationships>`,
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${WORD_NS}><w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/numbering.xml': numberingXml,
    'word/styles.xml': stylesXml,
  }
  if (hasComments) xmlParts['word/comments.xml'] = buildCommentsXml(comments)

  const ordered = Object.keys(xmlParts).sort().map(path => [path, strToU8(xmlParts[path] || '')] as const)
  const bytes = Uint8Array.from(zipSync(Object.fromEntries(ordered), { level: 0, mtime: FIXED_ZIP_DATE }))
  return { bytes, mimeType: MARKDOWN_DOCUMENT_MIME_TYPE, title, paragraphCount, tableCount, headingCount }
}

const unescapeOfficeXml = (value: string): string =>
  value.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-fA-F]+);/g, (entity, token: string) => {
    if (token === 'lt') return '<'
    if (token === 'gt') return '>'
    if (token === 'quot') return '"'
    if (token === 'apos') return "'"
    if (token === 'amp') return '&'
    const cp = token.startsWith('#x') ? Number.parseInt(token.slice(2), 16) : Number.parseInt(token.slice(1), 10)
    return Number.isFinite(cp) ? String.fromCodePoint(cp) : entity
  })

const extractParagraphText = (xml: string): string =>
  Array.from(xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g), m => unescapeOfficeXml(m[1] || '')).join('')

/** Extract bounded title, top-level paragraphs, and tables from DOCX bytes. */
export const extractDocumentPreviewFromDocxBytes = (bytes: Uint8Array): ExtractedDocumentPreview => {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4 || bytes.byteLength > MAX_DOCX_ARCHIVE_BYTES) {
    throw new Error('Invalid or oversized DOCX byte archive.')
  }
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('DOCX byte archive must begin with PK ZIP signature.')
  let entryCount = 0
  let totalBytes = 0
  const files = unzipSync(bytes, {
    filter: file => {
      entryCount += 1
      totalBytes += file.originalSize || 0
      if (entryCount > MAX_DOCX_ENTRIES || totalBytes > MAX_DOCX_UNCOMPRESSED_BYTES) {
        throw new Error('DOCX archive exceeds bounded extraction limits.')
      }
      return file.name === 'word/document.xml' || file.name === 'docProps/core.xml'
    },
  })
  const documentBytes = files['word/document.xml']
  if (!documentBytes) throw new Error('DOCX archive is missing word/document.xml.')
  const coreXml = files['docProps/core.xml'] ? strFromU8(files['docProps/core.xml']) : ''
  const title = unescapeOfficeXml(coreXml.match(/<dc:title(?:\s[^>]*)?>([\s\S]*?)<\/dc:title>/)?.[1] || '').trim()
  const documentXml = strFromU8(documentBytes)
  const bodyXml = documentXml.match(/<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/)?.[1] ?? documentXml

  const paragraphs: string[] = []
  const tables: string[][][] = []
  let tableDepth = 0
  let blockStart = -1
  let blockTag: 'w:tbl' | 'w:p' | null = null

  for (const match of bodyXml.matchAll(/<(\/?)(w:tbl|w:p)(?=[\s/>])([^>]*?)(\/?)>/g)) {
    const isClosing = match[1] === '/'
    const tag = match[2] as 'w:tbl' | 'w:p'
    const isSelfClosing = match[4] === '/'
    const offset = match.index ?? 0
    const endOffset = offset + match[0].length

    if (tag === 'w:tbl') {
      if (!isClosing && !isSelfClosing) {
        if (tableDepth === 0 && blockTag === null) {
          blockTag = 'w:tbl'
          blockStart = offset
        }
        tableDepth += 1
      } else if (isClosing && tableDepth > 0) {
        tableDepth -= 1
        if (tableDepth === 0 && blockTag === 'w:tbl' && blockStart >= 0) {
          const tableXml = bodyXml.slice(blockStart, endOffset)
          const rows = Array.from(tableXml.matchAll(/<w:tr(?=[\s>])[\s\S]*?<\/w:tr>/g), tr =>
            Array.from(tr[0].matchAll(/<w:tc(?=[\s>])[\s\S]*?<\/w:tc>/g), tc =>
              Array.from(tc[0].matchAll(/<w:p(?=[\s/>])[\s\S]*?<\/w:p>/g), p => extractParagraphText(p[0])).join('\n'),
            ),
          )
          tables.push(rows)
          blockTag = null
          blockStart = -1
        }
      }
    } else if (tableDepth === 0) {
      if (!isClosing && isSelfClosing && blockTag === null) paragraphs.push('')
      else if (!isClosing && !isSelfClosing && blockTag === null) {
        blockTag = 'w:p'
        blockStart = offset
      } else if (isClosing && blockTag === 'w:p' && blockStart >= 0) {
        paragraphs.push(extractParagraphText(bodyXml.slice(blockStart, endOffset)))
        blockTag = null
        blockStart = -1
      }
    }
  }
  return { title, paragraphs, tables }
}
