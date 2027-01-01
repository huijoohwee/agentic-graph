import { strToU8 } from 'fflate'

import { escapeOfficeXml, FIXED_OFFICE_TIMESTAMP } from '../office/markdownOfficeModel.js'
import { OFFICE_REL, XML_HEADER } from '../office/officePackage.js'
import {
  addPart as addOfficePart, contentTypeOf, CORE_REL, editPart, hasPart, openOfficeFile, readPart, relate, relatedPart, relationshipsOf, saveOfficeFile, setContentType, type OfficeFile,
} from '../office/officeParts.js'
import { officeThemeXml } from '../office/officeTheme.js'
import { baseNumberingXml, baseSettingsXml, baseStylesXml } from './documentDefaults.js'
import { attribute, elements, first, parseFragment, putOrdered, textOf, type XmlElement } from '../office/xmlTree.js'

export { editPart, freePartName, hasPart, MEDIA_TYPES, readPart, relate, relationshipsOf } from '../office/officeParts.js'

export const DOCUMENT_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const
const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
export const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/** An open Word file. Parts nobody edits are written back byte for byte. */
export type WordDocument = OfficeFile & { nextId: number }
export type DocumentProperties = { title?: string; author?: string; subject?: string; keywords?: string; description?: string; created?: string; modified?: string }

export const failDocument = (message: string): never => { throw new Error(`Word document: ${message}`) }
export const addPart = (doc: WordDocument, path: string, content: string | Uint8Array, type?: string): string =>
  addOfficePart(doc, path, content, type && `${WORD_TYPE}.${type}+xml`)
/** The part the document points at for a role such as `styles`, made from `fallback` when the file has none. */
export const rolePart = (doc: WordDocument, role: string): string | undefined => relatedPart(doc, doc.main, role)
export const ensureRolePart = (doc: WordDocument, role: string, fallback: string): string => {
  const existing = rolePart(doc, role)
  if (existing) return existing
  const path = addPart(doc, `word/${role}.xml`, fallback, role)
  relate(doc, doc.main, role, path)
  return path
}

export const bodyOf = (doc: WordDocument): XmlElement => first(readPart(doc, doc.main), 'w:body') ?? failDocument('the file has no body.')
export const editBody = (doc: WordDocument): XmlElement => { editPart(doc, doc.main); return bodyOf(doc) }
/** Body, headers, footers, notes and comments: every part that holds text. */
export const storyParts = (doc: WordDocument): string[] => [doc.main, ...relationshipsOf(doc, doc.main)
  .filter(entry => !entry.external && /\/(?:header|footer|footnotes|endnotes|comments)$/.test(entry.type) && hasPart(doc, entry.target)).map(entry => entry.target)]
  .filter((path, index, all) => all.indexOf(path) === index)

/** Comments, bookmarks and tracked changes share one number range, which must not repeat. */
export const takeId = (doc: WordDocument): number => {
  if (doc.nextId < 0) {
    let highest = 0
    const visit = (element: XmlElement): void => {
      const id = Number(attribute(element, 'w:id'))
      if (Number.isSafeInteger(id) && id < 2 ** 31 - 1) highest = Math.max(highest, id)
      elements(element).forEach(visit)
    }
    for (const path of storyParts(doc)) visit(readPart(doc, path)!)
    doc.nextId = highest + 1
  }
  return doc.nextId++
}

export const openDocument = (bytes: Uint8Array): WordDocument => {
  const doc: WordDocument = { ...openOfficeFile(bytes, { label: 'Word document', kind: '.docx', main: 'word/document.xml', notThis: 'the file is not a Word document.' }), nextId: -1 }
  const root = readPart(doc, doc.main)!
  if (root.attributes.some(([, value]) => value === 'http://purl.oclc.org/ooxml/wordprocessingml/main')) failDocument('the file uses the Strict format. Save it as a Word Document (.docx) first.')
  if (root.name !== 'w:document' || attribute(root, 'xmlns:w') !== WORD_NS) failDocument('the file is not a Word document.')
  // A template becomes an ordinary document once it is filled.
  if (contentTypeOf(doc, doc.main)?.includes('.template.')) setContentType(doc, doc.main, `${WORD_TYPE}.document.main+xml`)
  bodyOf(doc)
  return doc
}

const CORE_ORDER = ['dc:title', 'dc:subject', 'dc:creator', 'cp:keywords', 'dc:description', 'cp:lastModifiedBy', 'cp:revision', 'dcterms:created', 'dcterms:modified'] as const
const CORE_NAMES = { title: 'dc:title', author: 'dc:creator', subject: 'dc:subject', keywords: 'cp:keywords', description: 'dc:description', created: 'dcterms:created', modified: 'dcterms:modified' } as const
const corePart = (doc: WordDocument): string | undefined => relationshipsOf(doc, '').find(entry => entry.type === CORE_REL && hasPart(doc, entry.target))?.target
export const documentProperties = (doc: WordDocument): DocumentProperties => {
  const path = corePart(doc), core = path ? readPart(doc, path) : undefined
  return Object.fromEntries(Object.entries(CORE_NAMES).map(([key, name]) => [key, textOf(first(core, name))]).filter(([, value]) => value))
}
export const setDocumentProperties = (doc: WordDocument, properties: DocumentProperties): void => {
  let path = corePart(doc)
  if (!path) {
    path = 'docProps/core.xml'
    doc.files[path] = strToU8(`${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>`)
    setContentType(doc, path, 'application/vnd.openxmlformats-package.core-properties+xml')
    relate(doc, '', CORE_REL, path)
  }
  const core = editPart(doc, path)
  for (const [key, value] of Object.entries(properties) as Array<[keyof DocumentProperties, string | undefined]>) {
    if (value === undefined) continue
    const name = CORE_NAMES[key], timed = name.startsWith('dcterms:')
    putOrdered(core, parseFragment(`<${name}${timed ? ' xsi:type="dcterms:W3CDTF"' : ''}>${escapeOfficeXml(value)}</${name}>`)[0]!, CORE_ORDER)
  }
}

/** A new, empty document with styles, lists, settings and theme in place. */
export const createDocument = (properties: DocumentProperties = {}): WordDocument => {
  const doc: WordDocument = { label: 'Word document', main: 'word/document.xml', nextId: 1, trees: new Map(), edited: new Set(), files: {
    '[Content_Types].xml': strToU8(`${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`),
  } }
  addPart(doc, doc.main, `${XML_HEADER}<w:document xmlns:w="${WORD_NS}" xmlns:r="${OFFICE_REL}"><w:body><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`, 'document.main')
  relate(doc, '', 'officeDocument', doc.main)
  for (const [role, xml] of [['styles', baseStylesXml], ['numbering', baseNumberingXml], ['settings', baseSettingsXml]] as const) ensureRolePart(doc, role, xml)
  doc.files['word/theme/theme1.xml'] = strToU8(officeThemeXml)
  relate(doc, doc.main, 'theme', 'word/theme/theme1.xml')
  setDocumentProperties(doc, { title: 'Document', author: 'agentic-graph', created: FIXED_OFFICE_TIMESTAMP, modified: FIXED_OFFICE_TIMESTAMP, ...properties })
  return doc
}

export const saveDocument = (doc: WordDocument): Uint8Array<ArrayBuffer> => saveOfficeFile(doc)
