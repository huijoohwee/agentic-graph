import { checkRelationships } from '../office/officeParts.js'
import { readPart, rolePart, storyParts, type WordDocument } from './documentPackage.js'
import { attribute, descendants, elements, first } from '../office/xmlTree.js'

export type DocumentProblem = { part: string; message: string }

/** Look for what makes Word offer to repair a file: links to missing parts and marks without a partner. */
export const checkDocument = (doc: WordDocument): DocumentProblem[] => {
  const problems: DocumentProblem[] = [], report = (part: string, message: string): void => { problems.push({ part, message }) }
  const ids = (role: string, name: string): Set<string> => { const path = rolePart(doc, role); return new Set(elements(path ? readPart(doc, path) : undefined, name).map(entry => attribute(entry, 'w:id') ?? '')) }
  const comments = ids('comments', 'w:comment'), notes = { footnote: ids('footnotes', 'w:footnote'), endnote: ids('endnotes', 'w:endnote') }
  const styles = new Set((path => elements(path ? readPart(doc, path) : undefined, 'w:style').map(entry => attribute(entry, 'w:styleId') ?? ''))(rolePart(doc, 'styles')))
  const lists = new Set((path => elements(path ? readPart(doc, path) : undefined, 'w:num').map(entry => attribute(entry, 'w:numId') ?? ''))(rolePart(doc, 'numbering')))
  for (const part of storyParts(doc)) {
    const root = readPart(doc, part)!
    checkRelationships(doc, part, report)
    for (const [start, end, what] of [['w:bookmarkStart', 'w:bookmarkEnd', 'Bookmark'], ['w:commentRangeStart', 'w:commentRangeEnd', 'Comment range']] as const) {
      const opened = descendants(root, start).map(entry => attribute(entry, 'w:id')), closed = descendants(root, end).map(entry => attribute(entry, 'w:id'))
      for (const id of opened) if (!closed.includes(id)) report(part, `${what} ${id} has no end.`)
      for (const id of closed) if (!opened.includes(id)) report(part, `${what} ${id} has no start.`)
      if (new Set(opened).size < opened.length) report(part, `${what} numbers repeat.`)
    }
    for (const mark of descendants(root, 'w:commentReference')) if (!comments.has(attribute(mark, 'w:id') ?? '')) report(part, `Comment ${attribute(mark, 'w:id')} has no text.`)
    for (const kind of ['footnote', 'endnote'] as const) for (const mark of descendants(root, `w:${kind}Reference`)) if (!notes[kind].has(attribute(mark, 'w:id') ?? '')) report(part, `The ${kind} ${attribute(mark, 'w:id')} has no text.`)
    for (const use of descendants(root, 'w:pStyle', 'w:rStyle', 'w:tblStyle')) if (!styles.has(attribute(use, 'w:val') ?? '')) report(part, `The style "${attribute(use, 'w:val')}" is not in the file.`)
    for (const use of descendants(root, 'w:numId')) { const id = attribute(use, 'w:val') ?? '0'; if (id !== '0' && !lists.has(id)) report(part, `List ${id} is not in the file.`) }
    for (const cell of descendants(root, 'w:tc')) if (!['w:p', 'w:sdt'].includes(elements(cell).filter(block => ['w:p', 'w:sdt', 'w:tbl'].includes(block.name)).at(-1)?.name ?? '')) report(part, 'A table cell does not end with a paragraph.')
    for (const table of descendants(root, 'w:tbl')) if (!first(table, 'w:tr')) report(part, 'A table has no rows.')
    for (const name of ['w:ins', 'w:moveTo']) for (const change of descendants(root, name)) if (descendants(change, 'w:delText').length > 0 && descendants(change, 'w:del').length === 0) report(part, 'Added text is stored as deleted text.')
    for (const change of descendants(root, 'w:del')) if (descendants(change, 'w:t').length > 0) report(part, 'Deleted text is stored as visible text.')
  }
  return problems
}
