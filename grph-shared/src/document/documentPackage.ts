import { strFromU8, strToU8 } from 'fflate'

import { escapeOfficeXml, FIXED_OFFICE_TIMESTAMP } from '../office/markdownOfficeModel.js'
import { OFFICE_REL, openOfficeArchive, XML_HEADER, zipOfficePackage } from '../office/officePackage.js'
import { officeThemeXml } from '../office/officeTheme.js'
import { baseNumberingXml, baseSettingsXml, baseStylesXml } from './documentDefaults.js'
import { attribute, elements, first, parseFragment, parseXml, putOrdered, serializeXml, setAttribute, textOf, type XmlDocument, type XmlElement } from './xmlTree.js'

export const DOCUMENT_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const
const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
export const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const CORE_REL = `${PACKAGE_REL}/metadata/core-properties`
export const MEDIA_TYPES: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif' }

/** An open Word file. Parts nobody edits are written back byte for byte. */
export type WordDocument = {
  readonly files: Record<string, Uint8Array>
  readonly trees: Map<string, XmlDocument>
  readonly edited: Set<string>
  readonly main: string
  nextId: number
}
export type Relationship = { id: string; type: string; target: string; external: boolean }
export type DocumentProperties = { title?: string; author?: string; subject?: string; keywords?: string; description?: string; created?: string; modified?: string }

export const failDocument = (message: string): never => { throw new Error(`Word document: ${message}`) }
const readText = (bytes: Uint8Array): string =>
  bytes[0] === 0xff && bytes[1] === 0xfe ? new TextDecoder('utf-16le').decode(bytes) : bytes[0] === 0xfe && bytes[1] === 0xff ? new TextDecoder('utf-16be').decode(bytes) : strFromU8(bytes)

export const hasPart = (doc: WordDocument, path: string): boolean => Object.hasOwn(doc.files, path)
/** Read a part. The tree is shared, so change it only through `editPart`. */
export const readPart = (doc: WordDocument, path: string): XmlElement | undefined => {
  if (!hasPart(doc, path)) return undefined
  let tree = doc.trees.get(path)
  if (!tree) {
    try { tree = parseXml(readText(doc.files[path]!)) } catch (error) { failDocument(`${path} cannot be read. ${error instanceof Error ? error.message : ''}`) }
    doc.trees.set(path, tree!)
  }
  return tree!.root
}
export const editPart = (doc: WordDocument, path: string): XmlElement => {
  const root = readPart(doc, path) ?? failDocument(`${path} is missing.`)
  doc.edited.add(path)
  return root
}

const relsPath = (part: string): string => part ? part.replace(/([^/]*)$/, '_rels/$1.rels') : '_rels/.rels'
const resolveTarget = (part: string, target: string): string => {
  if (target.startsWith('/')) return target.slice(1)
  const path = part.split('/').slice(0, -1)
  for (const step of target.split('/')) if (step === '..') path.pop(); else if (step !== '.') path.push(step)
  return path.join('/')
}
const relativeTarget = (part: string, target: string): string => {
  const from = part.split('/').slice(0, -1), to = target.split('/')
  while (from.length > 0 && to.length > 1 && from[0] === to[0]) { from.shift(); to.shift() }
  return [...from.map(() => '..'), ...to].join('/')
}
/** Relationships of one part. Targets inside the file are full part paths. */
export const relationshipsOf = (doc: WordDocument, part: string): Relationship[] => elements(readPart(doc, relsPath(part)), 'Relationship').map(entry => {
  const external = attribute(entry, 'TargetMode') === 'External', target = attribute(entry, 'Target') ?? ''
  return { id: attribute(entry, 'Id') ?? '', type: attribute(entry, 'Type') ?? '', target: external ? target : resolveTarget(part, target), external }
})
export const relate = (doc: WordDocument, part: string, type: string, target: string, external = false): string => {
  const full = type.startsWith('http') ? type : `${OFFICE_REL}/${type}`, known = relationshipsOf(doc, part)
  const same = known.find(entry => entry.type === full && entry.target === target && entry.external === external)
  if (same) return same.id
  const path = relsPath(part)
  if (!hasPart(doc, path)) doc.files[path] = strToU8(`${XML_HEADER}<Relationships xmlns="${PACKAGE_REL}"/>`)
  let number = known.length + 1
  while (known.some(entry => entry.id === `rId${number}`)) number += 1
  editPart(doc, path).children.push({ kind: 'element', name: 'Relationship', children: [],
    attributes: [['Id', `rId${number}`], ['Type', full], ['Target', external ? target : relativeTarget(part, target)], ...(external ? [['TargetMode', 'External'] as [string, string]] : [])] })
  return `rId${number}`
}

const contentTypes = (doc: WordDocument): XmlElement => editPart(doc, '[Content_Types].xml')
export const addPart = (doc: WordDocument, path: string, content: string | Uint8Array, type?: string): string => {
  doc.files[path] = typeof content === 'string' ? strToU8(content) : content
  doc.trees.delete(path)
  const types = contentTypes(doc), extension = path.split('.').pop()!.toLowerCase()
  if (type) {
    if (!elements(types, 'Override').some(entry => attribute(entry, 'PartName') === `/${path}`))
      types.children.push({ kind: 'element', name: 'Override', attributes: [['PartName', `/${path}`], ['ContentType', `${WORD_TYPE}.${type}+xml`]], children: [] })
  } else if (!elements(types, 'Default').some(entry => attribute(entry, 'Extension')?.toLowerCase() === extension))
    types.children.unshift({ kind: 'element', name: 'Default', attributes: [['Extension', extension], ['ContentType', MEDIA_TYPES[extension] ?? failDocument(`.${extension} files cannot be added.`)]], children: [] })
  return path
}
export const freePartName = (doc: WordDocument, stem: string, extension: string): string => {
  let number = 1
  while (hasPart(doc, `${stem}${number}.${extension}`)) number += 1
  return `${stem}${number}.${extension}`
}
/** The part the document points at for a role such as `styles`, made from `fallback` when the file has none. */
export const rolePart = (doc: WordDocument, role: string): string | undefined =>
  relationshipsOf(doc, doc.main).find(entry => entry.type.endsWith(`/${role}`) && !entry.external && hasPart(doc, entry.target))?.target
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
  const files = openOfficeArchive(bytes, 'Word document', '.docx')
  const probe: WordDocument = { files, trees: new Map(), edited: new Set(), main: '', nextId: -1 }
  const main = relationshipsOf(probe, '').find(entry => entry.type.endsWith('/officeDocument'))?.target ?? 'word/document.xml'
  if (!files['[Content_Types].xml'] || !files[main]) failDocument('the file is not a Word document.')
  const doc: WordDocument = { ...probe, main }, root = readPart(doc, main)!
  const types = elements(readPart(doc, '[Content_Types].xml'), 'Override'), type = attribute(types.find(entry => attribute(entry, 'PartName') === `/${main}`), 'ContentType') ?? ''
  if (type.includes('macroEnabled') || Object.keys(files).some(path => path.endsWith('vbaProject.bin'))) failDocument('the file contains macros. Save it as a plain .docx first.')
  if (root.attributes.some(([, value]) => value === 'http://purl.oclc.org/ooxml/wordprocessingml/main')) failDocument('the file uses the Strict format. Save it as a Word Document (.docx) first.')
  if (root.name !== 'w:document' || attribute(root, 'xmlns:w') !== WORD_NS) failDocument('the file is not a Word document.')
  // A template becomes an ordinary document once it is filled.
  if (type.includes('.template.')) setAttribute(elements(contentTypes(doc), 'Override').find(entry => attribute(entry, 'PartName') === `/${main}`)!, 'ContentType', `${WORD_TYPE}.document.main+xml`)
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
    contentTypes(doc).children.push({ kind: 'element', name: 'Override', attributes: [['PartName', `/${path}`], ['ContentType', 'application/vnd.openxmlformats-package.core-properties+xml']], children: [] })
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
  const doc: WordDocument = { main: 'word/document.xml', nextId: 1, trees: new Map(), edited: new Set(), files: {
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

export const saveDocument = (doc: WordDocument): Uint8Array<ArrayBuffer> => {
  for (const path of doc.edited) doc.files[path] = strToU8(serializeXml(doc.trees.get(path)!))
  doc.edited.clear()
  return zipOfficePackage(doc.files)
}
