import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import {
  addPart, checkRelationships, contentTypeOf, editPart, failOffice, freePartName, hasPart, openOfficeFile, readPart, relate, relatedPart, relationshipsOf, relsPath, removePart,
  saveOfficeFile, setContentType, type OfficeFile,
} from '../office/officeParts.js'
import { XML_HEADER } from '../office/officePackage.js'
import { officeThemeXml } from '../office/officeTheme.js'
import { attribute, descendants, elements, first, isElement, parseFragment, putOrdered, removeNamed, serializeNode, setAttribute, textOf, type XmlElement } from '../office/xmlTree.js'
import { buildPresentationNotesXml, presentationNotesMasterXml } from './pptxLayouts.js'
import { transitionXml } from './pptxMotion.js'
import type { SlideTransition } from './slideSettings.js'

const PRESENTATION_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml'
const PRESENTATION_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main'
/** An open PowerPoint file. Everything this code does not know, such as SmartArt, is saved as it was. */
export type PresentationFile = OfficeFile
export type PresentationProblem = { part: string; message: string }

export const failPresentation = (message: string): never => failOffice({ label: 'Presentation' }, message)

export const openPresentation = (bytes: Uint8Array): PresentationFile => {
  const file = openOfficeFile(bytes, { label: 'Presentation', kind: '.pptx or .potx', main: 'ppt/presentation.xml', notThis: 'the file is not a presentation.' })
  const root = readPart(file, file.main)!
  if (root.attributes.some(([, value]) => value === 'http://purl.oclc.org/ooxml/presentationml/main')) failPresentation('the file uses the Strict format. Save it as a PowerPoint Presentation (.pptx) first.')
  if (root.name !== 'p:presentation' || attribute(root, 'xmlns:p') !== PRESENTATION_NS) failPresentation('the file is not a presentation.')
  // A template or show becomes an ordinary presentation once it is saved.
  if (/\.(?:template|slideshow)\./.test(contentTypeOf(file, file.main) ?? '')) setContentType(file, file.main, `${PRESENTATION_TYPE}.presentation.main+xml`)
  slideParts(file)
  return file
}
export const savePresentation = (file: PresentationFile): Uint8Array<ArrayBuffer> => saveOfficeFile(file)

/** Slide parts in the order they are shown, which is not always their file-name order. */
export const slideParts = (file: PresentationFile): string[] => {
  const known = new Map(relationshipsOf(file, file.main).map(entry => [entry.id, entry.target]))
  return elements(first(readPart(file, file.main), 'p:sldIdLst'), 'p:sldId').map(entry => {
    const id = attribute(entry, 'r:id') ?? '', path = known.get(id) ?? ''
    return hasPart(file, path) ? path : failPresentation(`slide "${id}" has no part.`)
  })
}
const slideAt = (file: PresentationFile, slide: number): string => {
  const parts = slideParts(file)
  return parts[slide - 1] ?? failPresentation(`slide ${slide} does not exist; the file has ${parts.length}.`)
}
const slideList = (file: PresentationFile): XmlElement => first(editPart(file, file.main), 'p:sldIdLst') ?? failPresentation('the file has no slides.')
/** Entries only, so text between them stays where it is. */
const placeEntries = (list: XmlElement, entries: XmlElement[]): void => { list.children = [...list.children.filter(node => !isElement(node)), ...entries] }

/** Sections and custom shows list slides by id. Keep them true when a slide goes or a copy arrives. */
const editSlideIds = (file: PresentationFile, change: (list: XmlElement, entry: XmlElement) => void, matches: (entry: XmlElement) => boolean): void => {
  for (const list of descendants(readPart(file, file.main), 'p14:sldIdLst', 'p:sldLst')) for (const entry of elements(list)) if (matches(entry)) { editPart(file, file.main); change(list, entry) }
}

/** Put the slides in a new order. `order` names every slide once by its current number, counted from 1. */
export const reorderSlides = (file: PresentationFile, order: readonly number[]): void => {
  const list = slideList(file), entries = elements(list, 'p:sldId')
  if (order.length !== entries.length || [...order].sort((a, b) => a - b).some((slide, at) => slide !== at + 1)) failPresentation(`the new order must name each of the ${entries.length} slides once.`)
  placeEntries(list, order.map(slide => entries[slide - 1]!))
}

/** Take slides out. Parts only they used, such as notes, go with them; shared pictures stay. */
export const removeSlides = (file: PresentationFile, slides: readonly number[]): void => {
  const parts = slides.map(slide => slideAt(file, slide)), list = slideList(file), known = relationshipsOf(file, file.main)
  if (new Set(parts).size >= slideParts(file).length) failPresentation('a presentation needs at least one slide.')
  for (const path of new Set(parts)) {
    const link = known.find(entry => entry.target === path)!, entry = elements(list, 'p:sldId').find(item => attribute(item, 'r:id') === link.id)!, id = attribute(entry, 'id')
    list.children = list.children.filter(node => node !== entry)
    editSlideIds(file, (owner, item) => { owner.children = owner.children.filter(node => node !== item) }, item => attribute(item, item.name === 'p:sld' ? 'r:id' : 'id') === (item.name === 'p:sld' ? link.id : id))
    const rels = editPart(file, relsPath(file.main))
    rels.children = rels.children.filter(node => !isElement(node) || attribute(node, 'Id') !== link.id)
    for (const own of relationshipsOf(file, path)) if (!own.external && /\/(?:notesSlide|comments)$/.test(own.type) && hasPart(file, own.target)) removePart(file, own.target)
    removePart(file, path)
  }
  // Links from other slides to a removed one would make PowerPoint offer a repair.
  const gone = new Set(parts)
  for (const path of slideParts(file)) for (const link of relationshipsOf(file, path)) if (!link.external && gone.has(link.target)) {
    const drop = (element: XmlElement): void => { element.children = element.children.filter(node => !isElement(node) || !(/^a:hlink(?:Click|Hover)$/.test(node.name) && attribute(node, 'r:id') === link.id)); elements(element).forEach(drop) }
    drop(editPart(file, path))
    const rels = editPart(file, relsPath(path))
    rels.children = rels.children.filter(node => !isElement(node) || attribute(node, 'Id') !== link.id)
  }
}

/** Copy a slide and put the copy straight after it. Charts get their own data; pictures and layouts are shared. Returns the copy's number. */
export const duplicateSlide = (file: PresentationFile, slide: number): number => {
  const source = slideAt(file, slide), target = freePartName(file, 'ppt/slides/slide', 'xml')
  addPart(file, target, `${XML_HEADER}${serializeNode(readPart(file, source)!)}`, `${PRESENTATION_TYPE}.slide+xml`)
  const copyOwn = (part: string, owner: string, copyOwner: string): string => {
    const match = /^(.*?)(\d*)\.(\w+)$/.exec(part)!, name = freePartName(file, match[1]!, match[3]!), type = contentTypeOf(file, part)
    addPart(file, name, file.edited.has(part) ? `${XML_HEADER}${serializeNode(readPart(file, part)!)}` : file.files[part]!, type)
    copyLinks(part, name, owner, copyOwner)
    return name
  }
  const copyLinks = (from: string, to: string, owner: string, copyOwner: string): void => {
    if (!hasPart(file, relsPath(from))) return
    const links = relationshipsOf(file, from)
    file.files[relsPath(to)] = file.files[relsPath(from)]!
    file.trees.delete(relsPath(to))
    const rels = editPart(file, relsPath(to))
    rels.children = []
    for (const link of links) {
      // Comments belong to the slide they were written on.
      if (/\/comments$/.test(link.type)) continue
      const own = !link.external && /\/(?:chart|chartUserShapes|package|notesSlide|diagram\w+|chartStyle|chartColorStyle)$/.test(link.type) && hasPart(file, link.target)
      const path = link.target === owner ? copyOwner : own ? copyOwn(link.target, owner, copyOwner) : link.target
      const id = relate(file, to, link.type, path, link.external), made = elements(rels).at(-1)!
      if (id !== link.id && attribute(made, 'Id') === id) setAttribute(made, 'Id', link.id)
    }
  }
  copyLinks(source, target, source, target)
  const list = slideList(file), entries = elements(list, 'p:sldId'), at = slide - 1
  const id = String(Math.max(255, ...entries.map(entry => Number(attribute(entry, 'id')) || 0)) + 1), original = attribute(entries[at]!, 'id')
  const copy: XmlElement = { kind: 'element', name: 'p:sldId', attributes: [['id', id], ['r:id', relate(file, file.main, 'slide', target)]], children: [] }
  placeEntries(list, [...entries.slice(0, at + 1), copy, ...entries.slice(at + 1)])
  editSlideIds(file, (owner, entry) => { owner.children.splice(owner.children.indexOf(entry) + 1, 0, { kind: 'element', name: 'p14:sldId', attributes: [['id', id]], children: [] }) },
    entry => entry.name === 'p14:sldId' && attribute(entry, 'id') === original)
  return slide + 1
}

const SLIDE_ORDER = ['p:cSld', 'p:clrMapOvr', 'mc:AlternateContent', 'p:transition', 'p:timing', 'p:hf', 'p:extLst']
/** Hide a slide from the show, or show it again. It stays in the file. */
export const setSlideHidden = (file: PresentationFile, slide: number, hidden: boolean): void => {
  const root = editPart(file, slideAt(file, slide))
  root.attributes = root.attributes.filter(([name]) => name !== 'show')
  if (hidden) setAttribute(root, 'show', '0')
}
export const setSlideTransition = (file: PresentationFile, slide: number, name: SlideTransition, advance = 0): void => {
  const root = editPart(file, slideAt(file, slide)), xml = transitionXml(name, advance)
  root.children = root.children.filter(node => !isElement(node) || !(node.name === 'p:transition' || node.name === 'mc:AlternateContent' && descendants(node, 'p:transition').length > 0))
  if (xml) putOrdered(root, parseFragment(xml)[0]!, SLIDE_ORDER)
}

/** The shape on a notes page that holds the words. */
export const notesBodyOf = (file: PresentationFile, notes: string): XmlElement | undefined =>
  descendants(readPart(file, notes), 'p:sp').find(shape => attribute(first(shape, 'p:nvSpPr', 'p:nvPr', 'p:ph'), 'type') === 'body')
/** Replace what the speaker says on one slide. An empty text clears it. */
export const setSlideNotes = (file: PresentationFile, slide: number, notes: string): void => {
  const path = slideAt(file, slide), existing = relatedPart(file, path, 'notesSlide')
  if (existing) {
    const body = first(notesBodyOf(file, existing), 'p:txBody')
    if (!body) return failPresentation(`the notes page of slide ${slide} has no text box.`)
    editPart(file, existing)
    removeNamed(body, 'a:p')
    body.children.push(...parseFragment(notes.split('\n').map(line => `<a:p>${line.trim() ? `<a:r><a:rPr lang="en-US"/><a:t>${escapeOfficeXml(line.trim())}</a:t></a:r>` : ''}</a:p>`).join('')))
    return
  }
  if (!notes.trim()) return
  let master = relatedPart(file, file.main, 'notesMaster')
  if (!master) {
    master = addPart(file, 'ppt/notesMasters/notesMaster1.xml', presentationNotesMasterXml, `${PRESENTATION_TYPE}.notesMaster+xml`)
    relate(file, master, 'theme', addPart(file, freePartName(file, 'ppt/theme/theme', 'xml'), officeThemeXml, 'application/vnd.openxmlformats-officedocument.theme+xml'))
    const entry = parseFragment(`<p:notesMasterIdLst><p:notesMasterId r:id="${relate(file, file.main, 'notesMaster', master)}"/></p:notesMasterIdLst>`)[0]!
    putOrdered(editPart(file, file.main), entry, ['p:sldMasterIdLst', 'p:notesMasterIdLst', 'p:handoutMasterIdLst', 'p:sldIdLst', 'p:sldSz', 'p:notesSz'])
  }
  const page = addPart(file, freePartName(file, 'ppt/notesSlides/notesSlide', 'xml'), buildPresentationNotesXml(notes), `${PRESENTATION_TYPE}.notesSlide+xml`)
  relate(file, page, 'notesMaster', master)
  relate(file, page, 'slide', path)
  relate(file, path, 'notesSlide', page)
}

/** Look for what makes PowerPoint offer to repair a file: missing parts, unknown links and ids that repeat. */
export const checkPresentation = (file: PresentationFile): PresentationProblem[] => {
  const problems: PresentationProblem[] = [], report = (part: string, message: string): void => { problems.push({ part, message }) }
  const parts = Object.keys(file.files).filter(path => path.endsWith('.xml') && !path.includes('_rels/') && path !== '[Content_Types].xml')
  for (const part of parts) checkRelationships(file, part, report)
  const extensions = new Set(elements(readPart(file, '[Content_Types].xml'), 'Default').map(entry => attribute(entry, 'Extension')?.toLowerCase()))
  for (const part of Object.keys(file.files)) if (part !== '[Content_Types].xml' && !contentTypeOf(file, part) && !extensions.has(part.split('.').pop()!.toLowerCase())) report(part, 'Its type is not declared.')
  for (const entry of elements(readPart(file, '[Content_Types].xml'), 'Override')) { const name = (attribute(entry, 'PartName') ?? '').slice(1); if (!hasPart(file, name)) report('[Content_Types].xml', `It declares ${name}, which is missing.`) }
  const repeated = (values: Array<string | undefined>): string[] => [...new Set(values.filter((value, at) => value !== undefined && values.indexOf(value) !== at))] as string[]
  for (const id of repeated(elements(first(readPart(file, file.main), 'p:sldIdLst'), 'p:sldId').map(entry => attribute(entry, 'id')))) report(file.main, `Slide number ${id} repeats.`)
  slideParts(file).forEach((path, index) => {
    const root = readPart(file, path)!, shapes = descendants(root, 'p:cNvPr').map(entry => attribute(entry, 'id')), where = `Slide ${index + 1}`
    for (const id of repeated(shapes)) report(path, `${where}: shape number ${id} repeats.`)
    for (const target of descendants(root, 'p:spTgt')) if (!shapes.includes(attribute(target, 'spid'))) report(path, `${where}: an animation names shape ${attribute(target, 'spid')}, which is not on the slide.`)
    if (!relatedPart(file, path, 'slideLayout')) report(path, `${where} has no layout.`)
    for (const table of descendants(root, 'a:tbl')) {
      const columns = elements(first(table, 'a:tblGrid'), 'a:gridCol').length
      for (const row of elements(table, 'a:tr')) if (elements(row, 'a:tc').length !== columns) { report(path, `${where}: a table row has ${elements(row, 'a:tc').length} cells in ${columns} columns.`); break }
    }
    for (const body of descendants(root, 'p:txBody', 'a:txBody')) if (!first(body, 'a:p')) report(path, `${where}: a text box has no paragraph.`)
  })
  return problems
}

const CORE = { title: 'dc:title', author: 'dc:creator' } as const
export const presentationProperties = (file: PresentationFile): { title: string; author: string } => {
  const path = relationshipsOf(file, '').find(entry => entry.type.endsWith('/core-properties') && hasPart(file, entry.target))?.target, core = path ? readPart(file, path) : undefined
  return { title: textOf(first(core, CORE.title)).trim(), author: textOf(first(core, CORE.author)).trim() }
}
