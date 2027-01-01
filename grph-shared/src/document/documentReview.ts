import { baseCommentsXml } from './documentDefaults.js'
import { ensureExtended, paragraphKey, storeComment, styleId, type DocumentCommentInput } from './documentContent.js'
import { editPart, ensureRolePart, failDocument, readPart, relationshipsOf, rolePart, storyParts, type WordDocument } from './documentPackage.js'
import { allParagraphs, isolateRuns, paragraphText } from './documentText.js'
import { attribute, descendants, elements, first, isElement, parseFragment, setAttribute, type XmlElement, type XmlNode } from '../office/xmlTree.js'

export type DocumentChange = {
  id: string
  kind: 'insert' | 'delete' | 'move' | 'format'
  author: string; date: string
  /** The words that change, or the paragraph for a formatting change. */
  text: string
  part: string
}
export type DocumentComment = { id: number; author: string; date: string; text: string; resolved: boolean; replyTo?: number; /** The words it is about. */ about: string }

const CONTENT = ['w:ins', 'w:del', 'w:moveTo', 'w:moveFrom', 'w:cellIns', 'w:cellDel']
const FORMAT = ['w:rPrChange', 'w:pPrChange', 'w:tblPrChange', 'w:tcPrChange', 'w:trPrChange', 'w:sectPrChange', 'w:tblGridChange', 'w:tblPrExChange', 'w:numberingChange', 'w:cellMerge']
const MOVE_MARKS = ['w:moveFromRangeStart', 'w:moveFromRangeEnd', 'w:moveToRangeStart', 'w:moveToRangeEnd']
const isAdded = (name: string): boolean => ['w:ins', 'w:moveTo', 'w:cellIns'].includes(name)
const changeId = (part: string, element: XmlElement): string => `${part}#${attribute(element, 'w:id') ?? ''}`
/** One listed change can cover several marks in the file, such as a new paragraph's words and its line. */
const splitIds = (ids: readonly string[]): Set<string> => new Set(ids.flatMap(id => { const at = id.lastIndexOf('#') + 1; return id.slice(at).split(',').map(number => id.slice(0, at) + number) }))

type Found = { element: XmlElement; parents: XmlElement[] }
const findChanges = (root: XmlElement): Found[] => {
  const found: Found[] = [], visit = (element: XmlElement, parents: XmlElement[]): void => {
    for (const child of elements(element)) {
      const path = [...parents, element]
      if (CONTENT.includes(child.name) || FORMAT.includes(child.name)) found.push({ element: child, parents: path })
      if (!FORMAT.includes(child.name)) visit(child, path)
    }
  }
  visit(root, [])
  return found
}
/** True when the mark says that a paragraph line was added or removed, not the words in it. */
const isLineMark = ({ parents }: Found): boolean => parents.at(-1)!.name === 'w:rPr' && parents.at(-2)?.name === 'w:pPr'
const nearest = (parents: readonly XmlElement[], name: string): XmlElement | undefined => parents.filter(parent => parent.name === name).at(-1)

/** Tracked changes in reading order. A change that spans several runs is listed once. */
export const listChanges = (doc: WordDocument): DocumentChange[] => {
  const changes = new Map<string, DocumentChange>()
  let line: { paragraph?: XmlElement; change: DocumentChange } | undefined
  for (const part of storyParts(doc)) for (const change of findChanges(readPart(doc, part)!)) {
    const { element, parents } = change, id = changeId(part, element), paragraph = nearest(parents, 'w:p'), row = nearest(parents, 'w:tr')
    const text = FORMAT.includes(element.name) ? paragraph ? paragraphText(paragraph, 'all') : ''
      : element.children.length > 0 ? paragraphText(element, 'all') : paragraph ? '' : row ? allParagraphs(row).map(entry => paragraphText(entry, 'all')).join(' ') : ''
    const known = changes.get(id)
    if (known) { known.text += text; continue }
    const entry: DocumentChange = { id, part, text, author: attribute(element, 'w:author') ?? '', date: attribute(element, 'w:date') ?? '',
      kind: FORMAT.includes(element.name) ? 'format' : element.name.startsWith('w:move') ? 'move' : isAdded(element.name) ? 'insert' : 'delete' }
    if (line && paragraph && line.paragraph === paragraph && (['kind', 'author', 'date'] as const).every(key => line!.change[key] === entry[key])) {
      line.change.id += `,${attribute(element, 'w:id') ?? ''}`
      line.change.text += text
      changes.set(id, line.change)
      continue
    }
    changes.set(id, entry)
    line = isLineMark(change) ? { paragraph, change: entry } : undefined
  }
  return [...new Set(changes.values())]
}

const unwrap = (parent: XmlElement, element: XmlElement): void => {
  for (const node of descendants(element, 'w:delText', 'w:delInstrText')) node.name = node.name === 'w:delText' ? 'w:t' : 'w:instrText'
  parent.children.splice(parent.children.indexOf(element), 1, ...element.children)
}
const drop = (parent: XmlElement | undefined, element: XmlElement): void => {
  const at = parent?.children.indexOf(element) ?? -1
  if (at >= 0) parent!.children.splice(at, 1)
}
/** Take out a paragraph's line end, so its words join the next paragraph. */
const joinNext = (parents: readonly XmlElement[], paragraph: XmlElement): void => {
  const holder = parents[parents.indexOf(paragraph) - 1]
  if (!holder) return
  const blocks = elements(holder), at = blocks.indexOf(paragraph), next = blocks[at + 1], content = paragraph.children.filter(node => !isElement(node) || node.name !== 'w:pPr')
  if (next?.name === 'w:p') {
    const start = next.children.findIndex(node => isElement(node) && node.name === 'w:pPr') + 1
    if (content.length > 0 && start > 0 && paragraphText(next, 'all') === '') {
      // Word keeps the format of the paragraph that still has words.
      const format = first(paragraph, 'w:pPr')
      if (format) next.children.splice(0, start, format)
      next.children.splice(format ? 1 : 0, 0, ...content)
    } else next.children.splice(start, 0, ...content)
    drop(holder, paragraph)
  } else if (content.every(node => isElement(node) && /^w:(?:bookmark|comment|proofErr)/.test(node.name)) && (holder.name !== 'w:tc' || blocks.filter(block => block.name === 'w:p').length > 1)) drop(holder, paragraph)
}

/** Accept or reject tracked changes: all of them, or those with the given ids. Returns how many marks were settled. */
export const settleChanges = (doc: WordDocument, decision: 'accept' | 'reject', ids?: readonly string[]): number => {
  const settled = new Set<string>(), chosen = ids && splitIds(ids)
  for (const part of storyParts(doc)) {
    const wanted = (element: XmlElement): boolean => !chosen || chosen.has(changeId(part, element))
    const found = findChanges(readPart(doc, part)!).filter(change => wanted(change.element))
    if (found.length === 0) continue
    const root = editPart(doc, part), joins: Found[] = []
    // Inner changes first, so an outer one moves content that is already settled.
    for (const change of found.reverse()) {
      const { element, parents } = change, parent = parents.at(-1)!
      settled.add(changeId(part, element))
      if (FORMAT.includes(element.name)) {
        const before = elements(element)[0]
        drop(parent, element)
        if (decision === 'reject' && before) parent.children = [...before.children, ...parent.children.filter(node => isElement(node) && (node.name === 'w:rPr' && parent.name === 'w:pPr' || node.name === 'w:sectPr' || ['w:ins', 'w:del'].includes(node.name)))]
        continue
      }
      const keep = isAdded(element.name) === (decision === 'accept')
      if (isLineMark(change)) { drop(parent, element); if (!keep) joins.push(change); continue }
      if (parent.name === 'w:trPr' || parent.name === 'w:tcPr') {
        drop(parent, element)
        const unit = nearest(parents, parent.name === 'w:trPr' ? 'w:tr' : 'w:tc')!
        if (!keep) drop(parents[parents.indexOf(unit) - 1], unit)
      } else if (keep) unwrap(parent, element)
      else drop(parent, element)
    }
    for (const { parents } of joins) joinNext(parents, nearest(parents, 'w:p')!)
    for (const table of descendants(root, 'w:tbl')) if (elements(table, 'w:tr').length === 0) { const holder = [root, ...descendants(root, 'w:body', 'w:tc', 'w:sdtContent')].find(entry => entry.children.includes(table)); drop(holder, table) }
    if (!ids) for (const holder of [root, ...descendants(root, 'w:p', 'w:body', 'w:tc')]) holder.children = holder.children.filter(node => !isElement(node) || !MOVE_MARKS.includes(node.name))
  }
  return settled.size
}

const commentsRoot = (doc: WordDocument): XmlElement | undefined => { const path = rolePart(doc, 'comments'); return path ? readPart(doc, path) : undefined }
const extendedRoot = (doc: WordDocument): XmlElement | undefined => { const path = relationshipsOf(doc, doc.main).find(entry => entry.type.endsWith('/commentsExtended'))?.target; return path ? readPart(doc, path) : undefined }
const wordsBetween = (root: XmlElement, id: string): string => {
  let inside = false, text = ''
  const visit = (element: XmlElement): void => {
    for (const child of elements(element)) {
      if (child.name === 'w:commentRangeStart' && attribute(child, 'w:id') === id) inside = true
      else if (child.name === 'w:commentRangeEnd' && attribute(child, 'w:id') === id) inside = false
      else if (inside && child.name === 'w:r') text += paragraphText({ kind: 'element', name: 'w:p', attributes: [], children: [child] })
      else if (child.name !== 'w:del') visit(child)
    }
  }
  visit(root)
  return text
}
export const listComments = (doc: WordDocument): DocumentComment[] => {
  const root = commentsRoot(doc), body = readPart(doc, doc.main)!, extended = elements(extendedRoot(doc)), all = elements(root, 'w:comment'), keys = new Map(all.map(entry => [paragraphKey(entry), Number(attribute(entry, 'w:id'))]))
  return all.map(entry => {
    const id = attribute(entry, 'w:id') ?? '', state = extended.find(node => attribute(node, 'w15:paraId') === paragraphKey(entry)), replyTo = keys.get(attribute(state, 'w15:paraIdParent'))
    return { id: Number(id), author: attribute(entry, 'w:author') ?? '', date: attribute(entry, 'w:date') ?? '', text: allParagraphs(entry).map(paragraph => paragraphText(paragraph)).join('\n').trim(),
      resolved: ['1', 'true'].includes(attribute(state, 'w15:done') ?? ''), ...(replyTo === undefined ? {} : { replyTo }), about: wordsBetween(body, id) }
  })
}
/** Comment on words in the body. Without `on`, the comment belongs to the whole paragraph. */
export const addComment = (doc: WordDocument, comment: DocumentCommentInput, place: { paragraph: XmlElement; on?: string }): number => {
  const text = paragraphText(place.paragraph), at = place.on ? text.indexOf(place.on) : 0
  if (at < 0) failDocument(`the paragraph does not contain "${place.on}".`)
  editPart(doc, doc.main)
  const id = storeComment(doc, comment), runs = isolateRuns(place.paragraph, at, at + (place.on?.length ?? text.length)), ending = `<w:commentRangeEnd w:id="${id}"/><w:r><w:rPr><w:rStyle w:val="${styleId(doc, 'annotation reference')}"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`
  const topOf = (run: XmlElement | undefined): number => place.paragraph.children.findIndex(node => isElement(node) && run !== undefined && (node === run || descendants(node, 'w:r').includes(run)))
  const start = topOf(runs[0]?.run), end = topOf(runs.at(-1)?.run)
  place.paragraph.children.splice(end < 0 ? place.paragraph.children.length : end + 1, 0, ...parseFragment(ending))
  place.paragraph.children.splice(start < 0 ? place.paragraph.children.findIndex(node => isElement(node) && node.name === 'w:pPr') + 1 : start, 0, ...parseFragment(`<w:commentRangeStart w:id="${id}"/>`))
  return id
}
export const replyToComment = (doc: WordDocument, id: number, comment: DocumentCommentInput): number => {
  const body = editPart(doc, doc.main), reply = storeComment(doc, { ...comment, replyTo: id })
  // Word shows a reply only when it covers the same words as the comment it answers.
  const visit = (element: XmlElement): void => {
    element.children = element.children.flatMap((node): XmlNode[] => {
      if (!isElement(node)) return [node]
      const own = Number(attribute(node, 'w:id')) === id
      if (own && (node.name === 'w:commentRangeStart' || node.name === 'w:commentRangeEnd')) { const twin = structuredClone(node); setAttribute(twin, 'w:id', String(reply)); return [node, twin] }
      const mark = node.name === 'w:r' ? first(node, 'w:commentReference') : undefined
      if (mark && Number(attribute(mark, 'w:id')) === id) { const twin = structuredClone(node); setAttribute(first(twin, 'w:commentReference')!, 'w:id', String(reply)); return [node, twin] }
      visit(node)
      return [node]
    })
  }
  visit(body)
  return reply
}
export const resolveComment = (doc: WordDocument, id: number, resolved = true): void => {
  const root = editPart(doc, ensureRolePart(doc, 'comments', baseCommentsXml)), comment = elements(root, 'w:comment').find(entry => Number(attribute(entry, 'w:id')) === id) ?? failDocument(`there is no comment ${id}.`)
  let key = paragraphKey(comment)
  if (!key) {
    key = (0x10000000 + id).toString(16).toUpperCase()
    const paragraph = elements(comment, 'w:p').at(-1) ?? failDocument(`comment ${id} has no text.`)
    setAttribute(paragraph, 'xmlns:w14', 'http://schemas.microsoft.com/office/word/2010/wordml')
    setAttribute(paragraph, 'w14:paraId', key)
  }
  const extended = ensureExtended(doc), state = elements(extended).find(node => attribute(node, 'w15:paraId') === key)
  if (state) setAttribute(state, 'w15:done', resolved ? '1' : '0')
  else extended.children.push(...parseFragment(`<w15:commentEx w15:paraId="${key}" w15:done="${resolved ? 1 : 0}"/>`))
}
export const removeComment = (doc: WordDocument, id: number): void => {
  const root = editPart(doc, ensureRolePart(doc, 'comments', baseCommentsXml)), marks = ['w:commentRangeStart', 'w:commentRangeEnd']
  root.children = root.children.filter(node => !isElement(node) || Number(attribute(node, 'w:id')) !== id)
  const visit = (element: XmlElement): void => {
    element.children = element.children.filter(node => !isElement(node) || !(marks.includes(node.name) && Number(attribute(node, 'w:id')) === id || node.name === 'w:r' && Number(attribute(first(node, 'w:commentReference'), 'w:id') ?? Number.NaN) === id))
    elements(element).forEach(visit)
  }
  visit(editPart(doc, doc.main))
}
