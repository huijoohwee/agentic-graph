import { type DocumentRun, type InlineChange } from '../markdown/inlineRuns.js'
import { headingAnchorId } from '../markdown/slugify.js'
import { listBlocks, pageEdgeParts, type DocumentBlock } from './documentBlocks.js'
import { bodyOf, documentProperties, MEDIA_TYPES, openDocument, readPart, relationshipsOf, rolePart, type WordDocument } from './documentPackage.js'
import { listComments } from './documentReview.js'
import { allParagraphs, hasElements, headingLevel, paragraphText } from './documentText.js'
import { attribute, descendants, elements, first, textOf, type XmlElement } from './xmlTree.js'

export type DocumentMarkdown = {
  markdown: string
  title: string
  /** Picture bytes by the address the Markdown uses. */
  assets: Record<string, Uint8Array>
  commentCount: number; changeCount: number
  /** What Markdown cannot hold, in plain words. The Word file still has it. */
  dropped: string[]
}
export type DocumentToMarkdownOptions = {
  /** Folder that picture addresses start with. */
  assetFolder?: string
  /** `all` keeps tracked changes and comments. `final` and `original` read one side and leave comments out. */
  view?: 'all' | 'final' | 'original'
  /** Put pictures of up to this many bytes in total at the end of the Markdown, so it needs no other file. */
  embedPictures?: number
}
type Reader = {
  doc: WordDocument; part: string; view: 'all' | 'final' | 'original'; folder: string
  assets: Record<string, Uint8Array>; names: Map<string, string>; comments: Map<string, string>
  notes: Array<{ id: string; text: string }>; changes: Map<string, InlineChange>; dropped: Map<string, number>
}

const NAMES: Array<[name: string, part: string]> = [['text box', 'w:txbxContent'], ['chart', 'c:chart'], ['equation', 'm:oMath'], ['diagram', 'dgm:relIds'], ['embedded file', 'o:OLEObject']]
const PLURALS: Record<string, string> = { 'text box': 'text boxes', chart: 'charts', equation: 'equations', diagram: 'diagrams', 'embedded file': 'embedded files', 'table inside a table': 'tables inside tables' }
const on = (element: XmlElement | undefined, name = 'w:val'): boolean => element !== undefined && !['0', 'false', 'none', 'off'].includes(attribute(element, name) ?? '1')
const isMono = (font: string | undefined): boolean => /courier|consolas|mono|menlo|monaco/i.test(font ?? '')
const note = (reader: Reader, what: string): void => { reader.dropped.set(what, (reader.dropped.get(what) ?? 0) + 1) }

const runStyle = (reader: Reader, run: XmlElement, linked: boolean): Partial<DocumentRun> => {
  const format = first(run, 'w:rPr'), styles = rolePart(reader.doc, 'styles'), id = attribute(first(format, 'w:rStyle'), 'w:val')
  const named = id && styles ? first(elements(readPart(reader.doc, styles), 'w:style').find(style => attribute(style, 'w:styleId') === id), 'w:rPr') : undefined
  const read = (name: string): XmlElement | undefined => first(format, name) ?? first(named, name)
  const color = attribute(first(format, 'w:color'), 'w:val'), script = attribute(read('w:vertAlign'), 'w:val'), shade = attribute(first(format, 'w:shd'), 'w:fill'), marked = attribute(read('w:highlight'), 'w:val')
  const code = isMono(attribute(read('w:rFonts'), 'w:ascii'))
  return { ...(on(read('w:b')) ? { bold: true } : {}), ...(on(read('w:i')) ? { italic: true } : {}), ...(on(read('w:strike')) || on(read('w:dstrike')) ? { strike: true } : {}),
    ...(on(read('w:u')) && !linked ? { underline: true } : {}), ...(code ? { code: true } : {}), ...(script === 'subscript' ? { script: 'sub' as const } : script === 'superscript' ? { script: 'super' as const } : {}),
    ...(marked && marked !== 'none' || !code && shade && /^[\da-f]{6}$/i.test(shade) && !/^f{6}$/i.test(shade) ? { highlight: 'yes' } : {}),
    ...(color && /^[\da-f]{6}$/i.test(color) && !/^0{6}$/.test(color) && !linked ? { color: `#${color.toUpperCase()}` } : {}) }
}

const pictureRun = (reader: Reader, drawing: XmlElement): DocumentRun[] => descendants(drawing, 'a:blip', 'v:imagedata').flatMap(blip => {
  const id = attribute(blip, 'r:embed') ?? attribute(blip, 'r:id') ?? attribute(blip, 'r:link'), target = relationshipsOf(reader.doc, reader.part).find(entry => entry.id === id)
  const alt = (attribute(descendants(drawing, 'wp:docPr')[0], 'descr') ?? '').replace(/[[\]\n]/g, ' ').trim(), cx = Number(attribute(descendants(drawing, 'wp:extent')[0], 'cx'))
  if (!target) return []
  if (target.external) return [{ text: '', object: { kind: 'picture', source: target.target, alt } }]
  const bytes = reader.doc.files[target.target]
  if (!bytes) return []
  const name = reader.names.get(target.target) ?? `${reader.folder}${target.target.split('/').pop()}`
  reader.names.set(target.target, name)
  reader.assets[name] = bytes
  return [{ text: '', object: { kind: 'picture', source: name, alt, ...(cx > 0 ? { width: Math.round(cx / 9_525) } : {}) } }]
})

const readRuns = (reader: Reader, paragraph: XmlElement): DocumentRun[] => {
  const runs: DocumentRun[] = [], fields: Array<{ code: string; shown: boolean }> = []
  const changeOf = (element: XmlElement): InlineChange => {
    const key = `${reader.part}#${attribute(element, 'w:id')}#${element.name}`, author = attribute(element, 'w:author'), date = attribute(element, 'w:date')
    if (!reader.changes.has(key)) reader.changes.set(key, { kind: ['w:ins', 'w:moveTo'].includes(element.name) ? 'insert' : 'delete', ...(author ? { author } : {}), ...(date ? { date } : {}) })
    return reader.changes.get(key)!
  }
  const visit = (parent: XmlElement, style: Partial<DocumentRun>): void => {
    for (const element of elements(parent)) {
      const { name } = element
      if (['w:ins', 'w:moveTo', 'w:del', 'w:moveFrom'].includes(name)) {
        const added = name === 'w:ins' || name === 'w:moveTo'
        if (reader.view === 'all') visit(element, { ...style, change: changeOf(element) })
        else if (added === (reader.view === 'final')) visit(element, style)
      } else if (name === 'w:hyperlink') {
        const anchor = attribute(element, 'w:anchor'), id = attribute(element, 'r:id'), target = relationshipsOf(reader.doc, reader.part).find(entry => entry.id === id)?.target
        const href = target ? `${target}${anchor ? `#${anchor}` : ''}` : anchor ? `#${anchorName(reader, anchor)}` : undefined
        visit(element, { ...style, ...(href && /^(?:https?:\/\/|mailto:|#)[^\s<>"]+$/i.test(href) ? { href } : {}) })
      } else if (name === 'w:sdt') {
        if (hasElements(first(element, 'w:sdtPr'), 'w14:checkbox')) runs.push({ text: on(descendants(element, 'w14:checked')[0], 'w14:val') ? '\ue001' : '\ue000' })
        else visit(first(element, 'w:sdtContent') ?? element, style)
      } else if (name === 'w:commentRangeStart' || name === 'w:commentRangeEnd') {
        const id = reader.comments.get(attribute(element, 'w:id') ?? '')
        if (id && reader.view === 'all') runs.push({ text: '', object: { kind: 'comment', id } })
      } else if (name === 'w:r') {
        const format = { ...style, ...runStyle(reader, element, Boolean(style.href)) }
        for (const node of elements(element)) {
          const field = fields.at(-1)
          if (node.name === 'w:fldChar') {
            const type = attribute(node, 'w:fldCharType')
            if (type === 'begin') fields.push({ code: '', shown: false })
            else if (type === 'separate' && field) field.shown = true
            else if (type === 'end') fields.pop()
          } else if (node.name === 'w:instrText' && field) field.code += textOf(node)
          else if (field && !field.shown) continue
          else if (node.name === 'w:t' || node.name === 'w:delText') runs.push({ ...format, text: textOf(node) })
          else if (node.name === 'w:tab') runs.push({ ...format, text: '\t' })
          else if (node.name === 'w:noBreakHyphen') runs.push({ ...format, text: '\u2011' })
          else if (node.name === 'w:br' || node.name === 'w:cr') runs.push(attribute(node, 'w:type') === 'page' ? { text: '', object: { kind: 'break', type: 'page' } } : { ...format, text: '\n' })
          else if (node.name === 'w:drawing' || node.name === 'w:pict' || node.name === 'mc:AlternateContent') {
            for (const [what, part] of NAMES) if (hasElements(node, part)) note(reader, what)
            runs.push(...pictureRun(reader, node).map(run => ({ ...run, ...(style.change ? { change: style.change } : {}) })))
          } else if (node.name === 'w:object') note(reader, 'embedded file')
          else if (node.name === 'w:footnoteReference' || node.name === 'w:endnoteReference') {
            const kind = node.name.slice(2, -9), path = rolePart(reader.doc, `${kind}s`), id = attribute(node, 'w:id'), label = `${kind === 'endnote' ? 'e' : ''}${id}`
            const source = elements(path ? readPart(reader.doc, path) : undefined, `w:${kind}`).find(entry => attribute(entry, 'w:id') === id)
            if (source && !reader.notes.some(entry => entry.id === label)) {
              reader.notes.push({ id: label, text: '' })
              reader.notes.find(entry => entry.id === label)!.text = allParagraphs(source).map(entry => writeInline(readRuns({ ...reader, part: path! }, entry)).trim()).join(' ')
            }
            runs.push({ text: '', object: { kind: 'note', id: label } })
          }
        }
      } else if (name.startsWith('m:')) note(reader, 'equation')
      else if (!name.endsWith('Pr') && !name.startsWith('w:bookmark')) visit(element, style)
    }
  }
  visit(paragraph, {})
  return runs
}
/** Links to a heading use the address the heading gets in Markdown, not Word's own bookmark name. */
const anchorName = (reader: Reader, bookmark: string): string => {
  const paragraph = allParagraphs(bodyOf(reader.doc)).find(entry => descendants(entry, 'w:bookmarkStart').some(mark => attribute(mark, 'w:name') === bookmark))
  return paragraph && headingLevel(reader.doc, paragraph) ? headingAnchorId(paragraphText(paragraph)) : bookmark.replace(/^_/, '')
}

const escapeMarkdown = (text: string): string => text.replace(/[\\`*[\]]/g, '\\$&').replace(/(^|[^\p{L}\p{N}])_|_(?=$|[^\p{L}\p{N}])/gu, match => match.replace('_', '\\_'))
  .replace(/~~/g, '\\~\\~').replace(/&(?=#?\w+;)/g, '&amp;').replace(/==/g, '=&#61;').replace(/</g, '&lt;')
const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const quoteAttribute = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const sameFormat = (a: DocumentRun, b: DocumentRun): boolean => (['bold', 'italic', 'strike', 'code', 'script', 'href', 'underline', 'highlight', 'color', 'change'] as const).every(key => a[key] === b[key])

/** Write runs as Markdown, or as HTML where Markdown is not read, such as inside an HTML table. */
export const writeInline = (runs: readonly DocumentRun[], mode: 'markdown' | 'html' = 'markdown'): string => {
  const merged: DocumentRun[] = []
  for (const run of runs) {
    const last = merged.at(-1)
    if (last && !last.object && !run.object && sameFormat(last, run)) last.text += run.text
    else if (run.text || run.object) merged.push({ ...run })
  }
  const html = mode === 'html', wrap = (text: string, run: DocumentRun): string => {
    // Markers must touch a word, so spaces at the ends stay outside them.
    const [, before = '', words = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? []
    if (!words) return text
    let out = run.code && !run.change ? html ? `<code>${escapeHtml(words)}</code>` : words.includes('`') ? `\`\` ${words} \`\`` : `\`${words}\``
      : run.color && !html && !/[`\n]/.test(words) ? `\`${run.color}:${words}\`` : (html ? escapeHtml(words) : escapeMarkdown(words)).replace(/\n/g, '<br>')
    if (run.code && run.change) out = `<code>${out}</code>`
    if (run.color && html) out = `<span style="color:${run.color}">${out}</span>`
    if (run.script) out = `<${run.script === 'sub' ? 'sub' : 'sup'}>${out}</${run.script === 'sub' ? 'sub' : 'sup'}>`
    if (run.underline) out = `<u>${out}</u>`
    if (run.highlight) out = html ? `<mark>${out}</mark>` : `==${out}==`
    if (run.strike) out = html ? `<s>${out}</s>` : `~~${out}~~`
    if (run.italic) out = html ? `<em>${out}</em>` : `*${out}*`
    if (run.bold) out = html ? `<strong>${out}</strong>` : `**${out}**`
    if (run.href) out = html ? `<a href="${quoteAttribute(run.href)}">${out}</a>` : `[${out}](${run.href.replace(/[()]/g, character => character === '(' ? '%28' : '%29')})`
    return `${before}${out}${after}`
  }
  let text = '', open: InlineChange | undefined
  const close = (): void => { if (open) text += open.kind === 'insert' ? '</ins>' : '</del>'; open = undefined }
  merged.forEach((run, index) => {
    const mark = run.object && ['comment', 'note'].includes(run.object.kind) && !run.change
    if (run.change !== open && !mark) {
      close()
      if (run.change) text += `<${run.change.kind === 'insert' ? 'ins' : 'del'}${run.change.author ? ` data-author="${quoteAttribute(run.change.author)}"` : ''}${run.change.date ? ` datetime="${quoteAttribute(run.change.date)}"` : ''}>`
      open = run.change
    } else if (mark) close()
    if (run.object?.kind === 'comment') text += `\`@comment:${run.object.id}\``
    else if (run.object?.kind === 'note') text += `[^${run.object.id}]`
    else if (run.object?.kind === 'picture') text += html ? `<img src="${quoteAttribute(run.object.source)}" alt="${quoteAttribute(run.object.alt)}">` : `![${run.object.alt}](${/[\s()]/.test(run.object.source) ? `<${run.object.source}>` : run.object.source})`
    else if (!run.object) {
      const wrapped = wrap(run.text, run), marked = /^(?:\*|~~|==|`)/.test(wrapped) && !html
      // A marker that touches a letter would not be read as formatting, so an HTML tag is used there.
      const tight = !html && (run.bold || run.italic || run.strike || run.highlight) && (/[\p{L}\p{N}]$/u.test(merged[index - 1]?.change === run.change ? text : '') && !/^\s/.test(run.text) || /^[\p{L}\p{N}]/u.test(merged[index + 1]?.text ?? '') && !/\s$/.test(run.text) && !merged[index + 1]?.object)
      text += marked && tight && !run.color && !run.code ? writeInline([{ ...run, change: undefined }], 'html') : wrapped
    }
  })
  close()
  return text
}

type ListInfo = { ordered: boolean; level: number; id: string; start: number }
const listOf = (doc: WordDocument, paragraph: XmlElement): ListInfo | null => {
  const styles = rolePart(doc, 'styles'), styleId = attribute(first(paragraph, 'w:pPr', 'w:pStyle'), 'w:val'), style = styles ? elements(readPart(doc, styles), 'w:style').find(entry => attribute(entry, 'w:styleId') === styleId) : undefined
  const own = first(paragraph, 'w:pPr', 'w:numPr'), inherited = first(style, 'w:pPr', 'w:numPr'), id = attribute(first(own, 'w:numId'), 'w:val') ?? attribute(first(inherited, 'w:numId'), 'w:val')
  const path = rolePart(doc, 'numbering'), numbering = path ? readPart(doc, path) : undefined
  if (!id || id === '0' || !numbering) return null
  const level = Number(attribute(first(own, 'w:ilvl'), 'w:val') ?? attribute(first(inherited, 'w:ilvl'), 'w:val') ?? 0), list = elements(numbering, 'w:num').find(entry => attribute(entry, 'w:numId') === id)
  const abstract = elements(numbering, 'w:abstractNum').find(entry => attribute(entry, 'w:abstractNumId') === attribute(first(list, 'w:abstractNumId'), 'w:val')), format = elements(abstract, 'w:lvl').find(entry => Number(attribute(entry, 'w:ilvl')) === level)
  const override = elements(list, 'w:lvlOverride').find(entry => Number(attribute(entry, 'w:ilvl')) === level)
  return { id, level, ordered: !['bullet', 'none', undefined].includes(attribute(first(format, 'w:numFmt'), 'w:val')), start: Number(attribute(first(override, 'w:startOverride'), 'w:val') ?? attribute(first(format, 'w:start'), 'w:val') ?? 1) }
}
const styleName = (doc: WordDocument, paragraph: XmlElement): string => {
  const path = rolePart(doc, 'styles'), id = attribute(first(paragraph, 'w:pPr', 'w:pStyle'), 'w:val')
  return attribute(first(elements(path ? readPart(doc, path) : undefined, 'w:style').find(entry => attribute(entry, 'w:styleId') === id), 'w:name'), 'w:val')?.toLowerCase() ?? id?.toLowerCase() ?? ''
}
const alignOf = (paragraph: XmlElement | undefined): 'left' | 'center' | 'right' | '' => {
  const value = attribute(first(paragraph, 'w:pPr', 'w:jc'), 'w:val')
  return value === 'center' ? 'center' : value === 'right' || value === 'end' ? 'right' : value === 'left' || value === 'start' ? 'left' : ''
}

const writeTable = (reader: Reader, table: XmlElement): string => {
  const rows = elements(table, 'w:tr').filter(row => reader.view === 'all' || !first(row, 'w:trPr', reader.view === 'final' ? 'w:del' : 'w:ins')), grid = rows.map(row => {
    let column = 0
    return elements(row, 'w:tc').map(cell => {
      const format = first(cell, 'w:tcPr'), columns = Number(attribute(first(format, 'w:gridSpan'), 'w:val') ?? 1), merge = first(format, 'w:vMerge'), paragraphs = elements(cell).filter(entry => entry.name === 'w:p' || entry.name === 'w:sdt').flatMap(entry => entry.name === 'w:p' ? [entry] : allParagraphs(entry))
      const placed = { column, columns, continued: merge !== undefined && attribute(merge, 'w:val') !== 'restart', runs: paragraphs.map(paragraph => readRuns(reader, paragraph)), align: alignOf(paragraphs[0]), nested: first(cell, 'w:tbl') !== undefined }
      if (placed.nested) { note(reader, 'table inside a table'); placed.runs.push(...elements(cell, 'w:tbl').flatMap(allParagraphs).map(paragraph => readRuns(reader, paragraph))) }
      column += columns
      return placed
    })
  })
  const width = Math.max(0, ...grid.map(row => row.reduce((sum, cell) => sum + cell.columns, 0)))
  if (width === 0) return ''
  const clean = (runs: DocumentRun[][], header: boolean): DocumentRun[] => runs.filter((entry, index) => index === 0 || entry.length > 0).flatMap((entry, index) => [...(index > 0 ? [{ text: '\n' }] : []), ...entry.map(run => header ? { ...run, bold: undefined, color: undefined } : run)])
  const headers = Math.max(1, rows.findIndex(row => !first(row, 'w:trPr', 'w:tblHeader')))
  if (headers === 1 && grid.every(row => row.length === width && row.every(cell => !cell.continued && cell.columns === 1)) && !rows.some(row => first(row, 'w:tcPr', 'w:vMerge'))) {
    const line = (cells: string[]): string => `| ${cells.join(' | ')} |`, [head, ...body] = grid.map((row, index) => row.map(cell => writeInline(clean(cell.runs, index === 0)).trim().replace(/\|/g, '\\|').replace(/\n/g, '<br>')))
    const align = Array.from({ length: width }, (_, column) => grid[1]?.[column]?.align ?? grid[0]?.[column]?.align ?? '')
    return [line(head!), line(align.map(value => value === 'center' ? ':---:' : value === 'right' ? '---:' : value === 'left' ? ':---' : '---')), ...body.map(line)].join('\n')
  }
  const down = (rowIndex: number, column: number): number => { let count = 1; while (grid[rowIndex + count]?.some(cell => cell.column === column && cell.continued)) count += 1; return count }
  return `<table>\n${grid.map((row, rowIndex) => `<tr>${row.filter(cell => !cell.continued).map(cell => {
    const tag = rowIndex < headers ? 'th' : 'td', height = down(rowIndex, cell.column)
    return `<${tag}${cell.columns > 1 ? ` colspan="${cell.columns}"` : ''}${height > 1 ? ` rowspan="${height}"` : ''}${cell.align && cell.align !== 'left' ? ` align="${cell.align}"` : ''}>${writeInline(clean(cell.runs, rowIndex < headers), 'html').trim()}</${tag}>`
  }).join('')}</tr>`).join('\n')}\n</table>`
}

const yamlText = (value: string): string => /^[\w(][^:#"'\n]*$/.test(value) && value.trim() === value ? value : `"${value.replace(/"/g, "'").replace(/\s+/g, ' ')}"`
const edgeText = (doc: WordDocument, path: string): string => allParagraphs(readPart(doc, path)).map(paragraph => {
  let text = '', code: string | null = null, skip = false
  const mark = (value: string): string => /^\s*PAGE\b/i.test(value) ? '{page}' : /^\s*NUMPAGES\b/i.test(value) ? '{pages}' : /^\s*(?:DATE|TIME)\b/i.test(value) ? '{date}' : /^\s*TITLE\b/i.test(value) ? '{title}' : ''
  const visit = (parent: XmlElement): void => { for (const element of elements(parent)) {
    if (element.name === 'w:fldSimple') { const value = mark(attribute(element, 'w:instr') ?? ''); if (value) text += value; else visit(element) }
    else if (element.name === 'w:fldChar') { const type = attribute(element, 'w:fldCharType'); if (type === 'begin') code = ''; else if (type === 'separate') { const value = mark(code ?? ''); text += value; skip = Boolean(value); code = null } else { if (code) text += mark(code); code = null; skip = false } }
    else if (element.name === 'w:instrText') { if (code !== null) code += textOf(element) }
    else if (element.name === 'w:t') { if (!skip && code === null) text += textOf(element) }
    else if (element.name === 'w:tab') text += ' '
    else if (!element.name.endsWith('Pr') && element.name !== 'w:del') visit(element)
  } }
  visit(paragraph)
  return text.trim()
}).filter(Boolean).join(' ')

const toBase64 = (bytes: Uint8Array): string => { let text = ''; for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000)); return btoa(text) }
/** Move pictures into link definitions after the text. Those that do not fit are counted in `dropped`. */
const embedPictures = (read: DocumentMarkdown, limit: number): DocumentMarkdown => {
  let { markdown } = read, used = 0, left = 0
  const definitions: string[] = []
  for (const [name, bytes] of Object.entries(read.assets)) {
    const type = MEDIA_TYPES[name.split('.').pop()?.toLowerCase() ?? '']
    if (!type || used + bytes.length > limit) { left += 1; continue }
    used += bytes.length
    const data = `data:${type};base64,${toBase64(bytes)}`
    markdown = markdown.split(`](${name})`).join(`][${name}]`).split(`src="${name}"`).join(`src="${data}"`)
    if (markdown.includes(`][${name}]`)) definitions.push(`[${name}]: ${data}`)
  }
  return { ...read, markdown: definitions.length > 0 ? `${markdown}\n${definitions.join('\n')}\n` : markdown, dropped: [...read.dropped, ...(left > 0 ? [`${left} ${left === 1 ? 'picture that is' : 'pictures that are'} too large or of another type`] : [])] }
}

/** Read a Word file as Markdown, with its comments and tracked changes. */
export const readDocumentAsMarkdown = (source: Uint8Array | WordDocument, options: DocumentToMarkdownOptions = {}): DocumentMarkdown => {
  const doc = source instanceof Uint8Array ? openDocument(source) : source, view = options.view ?? 'all', folder = options.assetFolder ? `${options.assetFolder.replace(/\/+$/, '')}/` : ''
  const comments = view === 'all' ? listComments(doc) : [], ids = new Map(comments.map((comment, index) => [String(comment.id), `c-${String(index + 1).padStart(3, '0')}`]))
  const reader: Reader = { doc, part: doc.main, view, folder, assets: {}, names: new Map(), comments: ids, notes: [], changes: new Map(), dropped: new Map() }
  const out: string[] = [], counters = new Map<string, number>()
  let previous = '', code: string[] = [], contents = false, listId = ''
  const put = (kind: string, text: string): void => { if (out.length > 0) out.push(previous === kind && kind === 'list' ? '\n' : '\n\n'); out.push(text); previous = kind }
  const flushCode = (): void => { if (code.length > 0) { const fence = '`'.repeat(Math.max(3, ...code.join('\n').match(/`{3,}/g)?.map(run => run.length + 1) ?? [])); put('code', `${fence}\n${code.join('\n')}\n${fence}`) } code = [] }

  const write = ({ kind, element }: DocumentBlock): void => {
    if (kind === 'table') { flushCode(); const table = writeTable(reader, element); if (table) put('table', table); return }
    if (kind !== 'paragraph') return
    const name = styleName(doc, element)
    if (/^toc \d/.test(name)) { flushCode(); if (!contents) put('contents', '[[toc]]'); contents = true; return }
    if (/^(?:code block|html preformatted|source code|plain text|preformatted text)$/.test(name)) { code.push(...paragraphText(element).split('\n')); return }
    flushCode()
    const runs = readRuns(reader, element), level = headingLevel(doc, element), breaks = runs.some(run => run.object?.kind === 'break')
    const text = writeInline(runs.filter(run => run.object?.kind !== 'break')).trim()
    if (breaks || first(element, 'w:pPr', 'w:pageBreakBefore')) put('break', '<!-- pagebreak -->')
    if (!text) { if (first(element, 'w:pPr', 'w:pBdr', 'w:bottom') && !breaks) put('rule', '---'); return }
    if (level || name === 'title') { put('heading', `${'#'.repeat(level || 1)} ${writeInline(runs.filter(run => run.object?.kind !== 'break').map(run => ({ ...run, bold: undefined, color: undefined }))).replace(/<br>/g, ' ').trim()}`); return }
    const list = listOf(doc, element), task = /^[\ue000\ue001]/.exec(text)?.[0]
    if (list) {
      for (const key of counters.keys()) if (Number(key.split(':')[1]) > list.level) counters.delete(key)
      const key = `${list.id}:${list.level}`, count = (counters.get(key) ?? list.start - 1) + 1
      counters.set(key, count)
      if (list.level === 0 && list.id !== listId) { if (previous === 'list') previous = 'another list'; listId = list.id }
      put('list', `${'   '.repeat(list.level)}${list.ordered ? `${count}.` : '-'} ${task ? `[${task === '\ue001' ? 'x' : ' '}] ` : ''}${text.replace(/[\ue000\ue001]\s*/g, '')}`)
      return
    }
    const body = text.replace(/[\ue000\ue001]/g, mark => mark === '\ue001' ? '☒' : '☐'), align = alignOf(element)
    if (/quote/.test(name)) put('quote', `> ${body}`)
    else if (align === 'center' || align === 'right') put('paragraph', `<p align="${align}">${writeInline(runs.filter(run => run.object?.kind !== 'break'), 'html').trim()}</p>`)
    else put('paragraph', body.replace(/^(#{1,6}\s|>|[-+]\s|\[\^[^\]]+\]:)/, '\\$1').replace(/^(\d{1,9})([.)]\s)/, '$1\\$2'))
  }
  listBlocks(doc).forEach(write)
  flushCode()
  for (const entry of reader.notes) put('note', `[^${entry.id}]: ${entry.text.replace(/\n/g, ' ')}`)
  if (comments.length > 0) put('appendix', ['<!-- appendix -->', ...comments.map(comment => {
    const clean = (value: string): string => value.replace(/\|/g, '—').replace(/--+>?/g, '—').replace(/\s+/g, ' ').trim()
    return `<!-- comment | id: ${ids.get(String(comment.id))} | author: ${clean(comment.author) || 'Reviewer'} | text: ${clean(comment.text)}${comment.about ? ` | ref: ${clean(comment.about).slice(0, 120)}` : ''}${comment.replyTo === undefined ? '' : ` | reply: ${ids.get(String(comment.replyTo))}`}${comment.resolved ? ' | resolved: true' : ''} -->`
  }), '<!-- /appendix -->'].join('\n'))

  const properties = documentProperties(doc), section = first(bodyOf(doc), 'w:sectPr'), size = first(section, 'w:pgSz'), width = Number(attribute(size, 'w:w') ?? 12_240), height = Number(attribute(size, 'w:h') ?? 15_840)
  const settings: Array<[string, string]> = []
  for (const edge of ['header', 'footer'] as const) for (const { on: kind, path } of pageEdgeParts(doc, edge)) { const text = kind === 'even' ? '' : edgeText(doc, path); if (text) settings.push([kind === 'first' ? `first${edge[0]!.toUpperCase()}${edge.slice(1)}` : edge, text]) }
  const short = Math.min(width, height), named = Math.abs(short - 11_906) < 30 ? 'A4' : Math.abs(short - 16_838) < 30 ? 'A3' : ''
  if (named) settings.push(['size', named])
  if (width > height) settings.push(['orientation', 'landscape'])
  const title = properties.title ?? '', header = [...(title ? [`title: ${yamlText(title)}`] : []), ...(settings.length > 0 ? ['document:', ...settings.map(([key, value]) => `  ${key}: ${yamlText(value)}`)] : [])]
  const read: DocumentMarkdown = { markdown: `${header.length > 0 ? `---\n${header.join('\n')}\n---\n\n` : ''}${out.join('')}\n`, title, assets: reader.assets, commentCount: comments.length, changeCount: reader.changes.size,
    dropped: [...reader.dropped].map(([what, count]) => `${count} ${count === 1 ? what : PLURALS[what]}`) }
  return options.embedPictures ? embedPictures(read, options.embedPictures) : read
}
