import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import { listBlocks, type DocumentBlock } from './documentBlocks.js'
import { changeAttributes } from './documentContent.js'
import { bodyOf, editPart, readPart, rolePart, storyParts, type WordDocument } from './documentPackage.js'
import { attribute, descendants, elements, first, isElement, parseFragment, setAttribute, textOf, type XmlElement } from '../office/xmlTree.js'

/** Which side of tracked changes to read: after accepting them, before them, or both. */
export type TextView = 'final' | 'original' | 'all'
type Piece = { text: string; start: number; node: XmlElement; run: XmlElement; parent: XmlElement }
const ADDED = ['w:ins', 'w:moveTo'], REMOVED = ['w:del', 'w:moveFrom']
const SYMBOLS: Record<string, string> = { 'w:tab': '\t', 'w:br': '\n', 'w:cr': '\n', 'w:noBreakHyphen': '\u2011', 'w:ptab': '\t' }

/** The words of one paragraph with the elements that hold them. Text boxes inside it count as their own paragraphs. */
export const paragraphPieces = (paragraph: XmlElement, view: TextView = 'final'): Piece[] => {
  const pieces: Piece[] = []
  let at = 0
  const visit = (parent: XmlElement): void => {
    for (const element of elements(parent)) {
      if (view === 'final' && REMOVED.includes(element.name) || view === 'original' && ADDED.includes(element.name)) continue
      if (element.name === 'w:r') {
        for (const node of elements(element)) {
          const text = node.name === 'w:t' || node.name === 'w:delText' ? textOf(node) : SYMBOLS[node.name]
          if (!text) continue
          pieces.push({ text, start: at, node, run: element, parent })
          at += text.length
        }
      } else if (!element.name.endsWith('Pr') && element.name !== 'w:p') visit(element)
    }
  }
  visit(paragraph)
  return pieces
}
export const paragraphText = (paragraph: XmlElement, view: TextView = 'final'): string => paragraphPieces(paragraph, view).map(piece => piece.text).join('')

/** Cut runs so that the text from `start` to `end` has runs of its own, and return them with their parents. */
export const isolateRuns = (paragraph: XmlElement, start: number, end: number, view: TextView = 'final'): Array<{ run: XmlElement; parent: XmlElement }> => {
  for (const edge of [start, end]) {
    const piece = paragraphPieces(paragraph, view).find(entry => edge > entry.start && edge < entry.start + entry.text.length)
    const pieces = piece ? [] : paragraphPieces(paragraph, view), next = pieces.find((entry, index) => entry.start === edge && index > 0 && pieces[index - 1]!.run === entry.run)
    const cut = piece ?? next
    if (!cut) continue
    const { run, parent, node } = cut, properties = elements(run, 'w:rPr'), at = run.children.indexOf(node), rest: XmlElement = { ...run, attributes: [...run.attributes], children: structuredClone(properties) }
    if (piece) {
      const tail = structuredClone(node), text = textOf(node)
      node.children = [{ kind: 'text', text: text.slice(0, edge - piece.start) }]
      tail.children = [{ kind: 'text', text: text.slice(edge - piece.start) }]
      for (const half of [node, tail]) setAttribute(half, 'xml:space', 'preserve')
      rest.children.push(tail, ...run.children.splice(at + 1))
    } else rest.children.push(...run.children.splice(at))
    parent.children.splice(parent.children.indexOf(run) + 1, 0, rest)
  }
  const found = new Map<XmlElement, XmlElement>()
  for (const piece of paragraphPieces(paragraph, view)) if (piece.start < end && piece.start + piece.text.length > start) found.set(piece.run, piece.parent)
  return [...found].map(([run, parent]) => ({ run, parent }))
}

/** Every paragraph of a part, including those in tables and text boxes. */
export const allParagraphs = (root: XmlElement | undefined): XmlElement[] => descendants(root, 'w:p')
export type TextMatch = { text: string; groups: readonly string[] }
export type ReplaceOptions = {
  /** Record the edit as a tracked change instead of changing the text outright. */
  track?: { author?: string; date?: string }
  /** `body` leaves headers, footers, notes and comments alone. */
  where?: 'everywhere' | 'body'
  matchCase?: boolean
}

const findAll = (text: string, find: string | RegExp, matchCase: boolean): Array<{ start: number; end: number; match: TextMatch }> => {
  if (typeof find === 'string' && !find) return []
  const pattern = typeof find === 'string' ? new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'gu' : 'giu') : new RegExp(find.source, find.flags.includes('g') ? find.flags : `${find.flags}g`)
  return [...text.matchAll(pattern)].filter(match => match[0].length > 0).map(match => ({ start: match.index, end: match.index + match[0].length, match: { text: match[0], groups: match.slice(1).map(group => group ?? '') } }))
}
const replaceRange = (doc: WordDocument, paragraph: XmlElement, start: number, end: number, value: string, track: ReplaceOptions['track']): void => {
  const runs = isolateRuns(paragraph, start, end)
  if (runs.length === 0) return
  const { run: lead, parent } = runs[0]!, added = structuredClone({ ...lead, children: elements(lead, 'w:rPr') }) as XmlElement
  added.children.push(...parseFragment(value.split(/([\n\t])/).filter(Boolean).map(piece => piece === '\n' ? '<w:br/>' : piece === '\t' ? '<w:tab/>' : `<w:t xml:space="preserve">${escapeOfficeXml(piece)}</w:t>`).join('')))
  const insertAt = parent.children.indexOf(lead)
  const wrapped = (name: 'ins' | 'del', child: XmlElement): XmlElement => { const box = parseFragment(`<w:${name}${changeAttributes(doc, track!)}/>`)[0]!; box.children.push(child); return box }
  if (!track) {
    if (value) parent.children.splice(insertAt, 0, added)
    for (const { run, parent: holder } of runs) holder.children.splice(holder.children.indexOf(run), 1)
    return
  }
  // The new text goes after the last removed run, outside any change that run already belongs to.
  let anchor = runs.at(-1)!.run
  for (const { run, parent: holder } of runs) {
    for (const text of elements(run, 'w:t')) text.name = 'w:delText'
    const box = wrapped('del', run)
    holder.children[holder.children.indexOf(run)] = box
    if (run === anchor) anchor = box
  }
  if (!value) return
  const last = runs.at(-1)!.parent, home = ADDED.includes(last.name) ? descendantParent(paragraph, last) ?? paragraph : last
  home.children.splice(home.children.indexOf(home === last ? anchor : last) + 1, 0, wrapped('ins', added))
}
const descendantParent = (root: XmlElement, child: XmlElement): XmlElement | undefined =>
  root.children.includes(child) ? root : elements(root).map(element => descendantParent(element, child)).find(Boolean)

/** Replace text wherever it appears, even where Word split it over several runs. Returns the number of places. */
export const replaceText = (doc: WordDocument, find: string | RegExp, replacement: string | ((match: TextMatch) => string | null), options: ReplaceOptions = {}): number => {
  let count = 0
  for (const part of options.where === 'body' ? [doc.main] : storyParts(doc)) {
    for (const paragraph of allParagraphs(readPart(doc, part))) {
      for (const { start, end, match } of findAll(paragraphText(paragraph), find, options.matchCase ?? true).reverse()) {
        const value = typeof replacement === 'string' ? replacement : replacement(match)
        if (value === null) continue
        editPart(doc, part)
        replaceRange(doc, paragraph, start, end, value, options.track)
        count += 1
      }
    }
  }
  return count
}
/** Fill `{{name}}` marks and mail-merge fields. Names without a value are returned. */
export const fillDocument = (doc: WordDocument, values: Record<string, string | number>): { filled: number; missing: string[] } => {
  const missing = new Set<string>(), read = (name: string): string | null => Object.hasOwn(values, name) ? String(values[name]) : (missing.add(name), null)
  let filled = replaceText(doc, /\{\{\s*([^{}]+?)\s*\}\}/g, match => read(match.groups[0]!))
  for (const part of storyParts(doc)) for (const field of descendants(readPart(doc, part), 'w:fldSimple')) {
    const name = /^\s*MERGEFIELD\s+(?:"([^"]+)"|(\S+))/i.exec(attribute(field, 'w:instr') ?? ''), value = name && read((name[1] ?? name[2])!)
    if (value === null || value === undefined || !name) continue
    const root = editPart(doc, part), holder = descendantParent(root, field)!, run = first(field, 'w:r') ?? parseFragment('<w:r/>')[0]!
    run.children = [...elements(run, 'w:rPr'), ...parseFragment(`<w:t xml:space="preserve">${escapeOfficeXml(value)}</w:t>`)]
    holder.children[holder.children.indexOf(field)] = run
    filled += 1
  }
  return { filled, missing: [...missing] }
}

/** Heading level of a paragraph from its style or its own outline level, or 0. */
export const headingLevel = (doc: WordDocument, paragraph: XmlElement): number => {
  const own = attribute(first(paragraph, 'w:pPr', 'w:outlineLvl'), 'w:val'), path = rolePart(doc, 'styles'), styles = elements(path ? readPart(doc, path) : undefined, 'w:style')
  let level = own, id = attribute(first(paragraph, 'w:pPr', 'w:pStyle'), 'w:val')
  for (let hops = 0; level === undefined && id && hops < 12; hops += 1) {
    const style = styles.find(entry => attribute(entry, 'w:styleId') === id), named = /^heading ([1-6])$/i.exec(attribute(first(style, 'w:name'), 'w:val') ?? '')?.[1]
    level = named ? String(Number(named) - 1) : attribute(first(style, 'w:pPr', 'w:outlineLvl'), 'w:val')
    id = attribute(first(style, 'w:basedOn'), 'w:val')
  }
  const value = level === undefined ? 0 : Number(level) + 1
  return value >= 1 && value <= 6 ? value : 0
}
export const documentOutline = (doc: WordDocument): Array<{ level: number; text: string; block: DocumentBlock }> => listBlocks(doc).flatMap(block => {
  const level = block.kind === 'paragraph' ? headingLevel(doc, block.element) : 0, text = level ? paragraphText(block.element).trim() : ''
  return text ? [{ level, text, block }] : []
})
/** Plain text of the body: one line for each paragraph, and tabs between table cells. */
export const documentText = (doc: WordDocument, view: TextView = 'final'): string => listBlocks(doc).map(block =>
  block.kind === 'paragraph' ? paragraphText(block.element, view)
    : elements(block.element, 'w:tr').map(row => elements(row, 'w:tc').map(cell => allParagraphs(cell).map(paragraph => paragraphText(paragraph, view)).join(' ')).join('\t')).join('\n')).join('\n')
export const documentStatistics = (doc: WordDocument): { paragraphs: number; words: number; characters: number; tables: number; pictures: number } => {
  const text = documentText(doc), body = bodyOf(doc)
  const words = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].filter(segment => segment.isWordLike).length : text.split(/\s+/).filter(Boolean).length
  return { paragraphs: allParagraphs(body).filter(paragraph => paragraphText(paragraph).trim()).length, words, characters: text.replace(/[\n\t]/g, '').length, tables: descendants(body, 'w:tbl').length, pictures: descendants(body, 'a:blip').length }
}
export const hasElements = (root: XmlElement | undefined, ...names: string[]): boolean => descendants(root, ...names).some(isElement)
