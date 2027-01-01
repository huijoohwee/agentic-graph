import { strFromU8, strToU8 } from 'fflate'

import { OFFICE_REL, openOfficeArchive, XML_HEADER, zipOfficePackage } from './officePackage.js'
import { attribute, elements, parseXml, serializeXml, setAttribute, type XmlDocument, type XmlElement } from './xmlTree.js'

const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
export const CORE_REL = `${PACKAGE_REL}/metadata/core-properties`
export const MEDIA_TYPES: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', mp4: 'video/mp4' }

/** An open Office file. Parts nobody edits are written back byte for byte. */
export type OfficeFile = {
  /** Starts each error, such as `Word document`. */
  readonly label: string
  readonly files: Record<string, Uint8Array>
  readonly trees: Map<string, XmlDocument>
  readonly edited: Set<string>
  readonly main: string
}
export type Relationship = { id: string; type: string; target: string; external: boolean }

export const failOffice = (file: Pick<OfficeFile, 'label'>, message: string): never => { throw new Error(`${file.label}: ${message}`) }
const readText = (bytes: Uint8Array): string =>
  bytes[0] === 0xff && bytes[1] === 0xfe ? new TextDecoder('utf-16le').decode(bytes) : bytes[0] === 0xfe && bytes[1] === 0xff ? new TextDecoder('utf-16be').decode(bytes) : strFromU8(bytes)

export const hasPart = (file: OfficeFile, path: string): boolean => Object.hasOwn(file.files, path)
/** Read a part. The tree is shared, so change it only through `editPart`. */
export const readPart = (file: OfficeFile, path: string): XmlElement | undefined => {
  if (!hasPart(file, path)) return undefined
  let tree = file.trees.get(path)
  if (!tree) {
    try { tree = parseXml(readText(file.files[path]!)) } catch (error) { failOffice(file, `${path} cannot be read. ${error instanceof Error ? error.message : ''}`) }
    file.trees.set(path, tree!)
  }
  return tree!.root
}
export const editPart = (file: OfficeFile, path: string): XmlElement => {
  const root = readPart(file, path) ?? failOffice(file, `${path} is missing.`)
  file.edited.add(path)
  return root
}

export const relsPath = (part: string): string => part ? part.replace(/([^/]*)$/, '_rels/$1.rels') : '_rels/.rels'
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
export const relationshipsOf = (file: OfficeFile, part: string): Relationship[] => elements(readPart(file, relsPath(part)), 'Relationship').map(entry => {
  const external = attribute(entry, 'TargetMode') === 'External', target = attribute(entry, 'Target') ?? ''
  return { id: attribute(entry, 'Id') ?? '', type: attribute(entry, 'Type') ?? '', target: external ? target : resolveTarget(part, target), external }
})
export const relate = (file: OfficeFile, part: string, type: string, target: string, external = false): string => {
  const full = type.startsWith('http') ? type : `${OFFICE_REL}/${type}`, known = relationshipsOf(file, part)
  const same = known.find(entry => entry.type === full && entry.target === target && entry.external === external)
  if (same) return same.id
  const path = relsPath(part)
  if (!hasPart(file, path)) file.files[path] = strToU8(`${XML_HEADER}<Relationships xmlns="${PACKAGE_REL}"/>`)
  let number = known.length + 1
  while (known.some(entry => entry.id === `rId${number}`)) number += 1
  editPart(file, path).children.push({ kind: 'element', name: 'Relationship', children: [],
    attributes: [['Id', `rId${number}`], ['Type', full], ['Target', external ? target : relativeTarget(part, target)], ...(external ? [['TargetMode', 'External'] as [string, string]] : [])] })
  return `rId${number}`
}
/** The first part a role such as `styles` or `slideLayout` points at from `part`. */
export const relatedPart = (file: OfficeFile, part: string, role: string): string | undefined =>
  relationshipsOf(file, part).find(entry => entry.type.endsWith(`/${role}`) && !entry.external && hasPart(file, entry.target))?.target

const contentTypes = (file: OfficeFile): XmlElement => editPart(file, '[Content_Types].xml')
export const contentTypeOf = (file: OfficeFile, path: string): string | undefined =>
  attribute(elements(readPart(file, '[Content_Types].xml'), 'Override').find(entry => attribute(entry, 'PartName') === `/${path}`), 'ContentType')
export const setContentType = (file: OfficeFile, path: string, type: string): void => {
  const types = contentTypes(file), known = elements(types, 'Override').find(entry => attribute(entry, 'PartName') === `/${path}`)
  if (known) setAttribute(known, 'ContentType', type)
  else types.children.push({ kind: 'element', name: 'Override', attributes: [['PartName', `/${path}`], ['ContentType', type]], children: [] })
}
/** Add or replace a part. Give `type` for XML parts; media is typed by its file extension. */
export const addPart = (file: OfficeFile, path: string, content: string | Uint8Array, type?: string): string => {
  file.files[path] = typeof content === 'string' ? strToU8(content) : content
  file.trees.delete(path)
  file.edited.delete(path)
  const extension = path.split('.').pop()!.toLowerCase()
  if (type) { if (!contentTypeOf(file, path)) setContentType(file, path, type) }
  else if (!elements(readPart(file, '[Content_Types].xml'), 'Default').some(entry => attribute(entry, 'Extension')?.toLowerCase() === extension))
    contentTypes(file).children.unshift({ kind: 'element', name: 'Default', attributes: [['Extension', extension], ['ContentType', MEDIA_TYPES[extension] ?? failOffice(file, `.${extension} files cannot be added.`)]], children: [] })
  return path
}
/** Take a part, its relationships and its declared type out of the file. */
export const removePart = (file: OfficeFile, path: string): void => {
  for (const name of [path, relsPath(path)]) { delete file.files[name]; file.trees.delete(name); file.edited.delete(name) }
  const types = contentTypes(file)
  types.children = types.children.filter(node => node.kind !== 'element' || attribute(node, 'PartName') !== `/${path}`)
}
export const freePartName = (file: OfficeFile, stem: string, extension: string): string => {
  let number = 1
  while (hasPart(file, `${stem}${number}.${extension}`)) number += 1
  return `${stem}${number}.${extension}`
}

/** Open a package and find its main part. Files with macros are refused, because saving one would pass its code on. */
export const openOfficeFile = (bytes: Uint8Array, { label, kind, main: fallback, notThis }: { label: string; kind: string; main: string; notThis: string }): OfficeFile => {
  const files = openOfficeArchive(bytes, label, kind), probe: OfficeFile = { label, files, trees: new Map(), edited: new Set(), main: '' }
  const main = relationshipsOf(probe, '').find(entry => entry.type.endsWith('/officeDocument'))?.target ?? fallback
  if (!files['[Content_Types].xml'] || !files[main]) failOffice(probe, notThis)
  const file: OfficeFile = { ...probe, main }, type = contentTypeOf(file, main) ?? ''
  if (type.includes('macroEnabled') || Object.keys(files).some(path => path.endsWith('vbaProject.bin'))) failOffice(file, `the file contains macros. Save it as a plain ${kind.split(' ')[0]} first.`)
  return file
}
export const saveOfficeFile = (file: OfficeFile): Uint8Array<ArrayBuffer> => {
  for (const path of file.edited) file.files[path] = strToU8(serializeXml(file.trees.get(path)!))
  file.edited.clear()
  return zipOfficePackage(file.files)
}

/** Links to missing parts and unknown relationship ids: what makes an Office app offer to repair a file. */
export const checkRelationships = (file: OfficeFile, part: string, report: (part: string, message: string) => void): void => {
  const known = new Map(relationshipsOf(file, part).map(entry => [entry.id, entry]))
  for (const entry of known.values()) if (!entry.external && !hasPart(file, entry.target.split('#')[0]!)) report(part, `It points to ${entry.target}, which is missing.`)
  const visit = (element: XmlElement): void => {
    for (const [name, value] of element.attributes) if (/^r:(?:id|embed|link|pict|dm|lo|qs|cs)$/.test(name) && value && !known.has(value)) report(part, `<${element.name}> uses the unknown relationship ${value}.`)
    elements(element).forEach(visit)
  }
  visit(readPart(file, part)!)
}
