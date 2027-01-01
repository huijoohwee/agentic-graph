import { escapeOfficeXml, MARKDOWN_PRESENTATION_MIME_TYPE } from '../office/markdownOfficeModel.js'
import { addPart, editPart, failOffice, freePartName, readPart, relate, relatedPart } from '../office/officeParts.js'
import { attribute, descendants, elements, first, parseFragment, removeNamed, serializeNode, setAttribute, textOf, type XmlElement, type XmlNode } from '../office/xmlTree.js'
import { openPresentation, savePresentation, slideParts } from './pptxFile.js'
import { inspectAsset } from './slideAssets.js'

export type TemplateShapeText = { slide: number; shape: string; text: string }
export type TemplatePicture = { slide: number; shape: string; bytes: Uint8Array; alt?: string }
export type FillPresentationTemplateInput = {
  template: Uint8Array
  /** Text for `{{name}}` marks anywhere in slide or notes text. */
  values?: Record<string, string | number>
  /** Text for named shapes. Slides count from 1; each line becomes a paragraph. */
  shapes?: TemplateShapeText[]
  /** New bytes for named pictures, cropped to the picture's existing frame. */
  pictures?: TemplatePicture[]
}
export type FilledPresentationTemplate = {
  bytes: Uint8Array<ArrayBuffer>
  mimeType: typeof MARKDOWN_PRESENTATION_MIME_TYPE
  slideCount: number
  /** How often each value was placed. A value with 0 matched nothing. */
  placed: Record<string, number>
  /** `{{name}}` marks that no value filled, with their slide. */
  unfilled: Array<{ slide: number; name: string }>
}

const MARK = /\{\{\s*([^{}]+?)\s*\}\}/g
const fail = (message: string): never => failOffice({ label: 'Presentation template' }, message)
const copyOf = (node: XmlElement | undefined): XmlNode[] => node ? [parseFragment(serializeNode(node))[0]!] : []
/** A run per line, with the line breaks PowerPoint uses between them. */
const runsOf = (text: string, properties: XmlElement | undefined, name = 'a:r', attributes: Array<[string, string]> = []): XmlElement[] => text.split('\n').flatMap((line, index) => [
  ...(index > 0 ? [{ kind: 'element' as const, name: 'a:br', attributes: [], children: copyOf(properties) }] : []),
  { kind: 'element' as const, name, attributes, children: [...copyOf(properties), ...parseFragment(`<a:t>${escapeOfficeXml(line)}</a:t>`)] },
])

/** Replace marks inside one paragraph, even when an editor has split a mark over several runs. */
const fillParagraph = (paragraph: XmlElement, values: Record<string, string>, onPlace: (name: string) => void, onMiss: (name: string) => void): boolean => {
  const runs = elements(paragraph).filter(run => (run.name === 'a:r' || run.name === 'a:fld') && first(run, 'a:t')), pieces = runs.map(run => textOf(first(run, 'a:t'))), original = [...pieces], joined = pieces.join('')
  const starts = pieces.map((_, index) => original.slice(0, index).reduce((sum, piece) => sum + piece.length, 0))
  for (const match of [...joined.matchAll(MARK)].reverse()) {
    const name = match[1]!
    if (!Object.hasOwn(values, name)) { onMiss(name); continue }
    onPlace(name)
    const from = match.index, to = from + match[0].length
    for (let index = runs.length - 1; index >= 0; index -= 1) {
      const start = starts[index]!, length = original[index]!.length
      if (start + length <= from || start >= to) continue
      pieces[index] = pieces[index]!.slice(0, Math.max(0, from - start)) + (start <= from ? values[name]! : '') + pieces[index]!.slice(Math.min(length, to - start))
    }
  }
  if (pieces.every((piece, index) => piece === original[index])) return false
  paragraph.children = paragraph.children.flatMap((node): XmlNode[] => {
    const index = runs.indexOf(node as XmlElement)
    return index < 0 || pieces[index] === original[index] ? [node] : runsOf(pieces[index]!, first(runs[index], 'a:rPr'), runs[index]!.name, runs[index]!.attributes)
  })
  return true
}

const findShape = (root: XmlElement, tag: 'p:sp' | 'p:pic', name: string): XmlElement | undefined =>
  descendants(root, tag).find(shape => attribute(first(elements(shape)[0], 'p:cNvPr'), 'name') === name)

const setShapeText = (body: XmlElement, text: string): void => {
  const paragraph = first(body, 'a:p'), run = descendants(paragraph, 'a:rPr')[0], end = first(paragraph, 'a:endParaRPr'), properties = run ?? (end && { ...end, name: 'a:rPr' }), layout = first(paragraph, 'a:pPr')
  removeNamed(body, 'a:p')
  for (const line of text.split('\n')) body.children.push({ kind: 'element', name: 'a:p', attributes: [], children: [...copyOf(layout), ...(line ? runsOf(line, properties) : [])] })
}

/**
 * Fill a finished template: only the named marks, shapes and pictures change, and every other part keeps its bytes.
 * Macro-enabled files are refused, because filling one would pass its code on.
 */
export const fillPresentationTemplate = (input: FillPresentationTemplateInput): FilledPresentationTemplate => {
  const file = openPresentation(input.template), slides = slideParts(file)
  const values = Object.fromEntries(Object.entries(input.values ?? {}).map(([name, value]) => [name, String(value)]))
  const placed: Record<string, number> = Object.fromEntries(Object.keys(values).map(name => [name, 0])), unfilled: Array<{ slide: number; name: string }> = []
  const slideAt = (slide: number): string => slides[slide - 1] ?? fail(`slide ${slide} does not exist; the template has ${slides.length}.`)

  for (const { slide, shape, text } of input.shapes ?? []) {
    const found = findShape(readPart(file, slideAt(slide))!, 'p:sp', shape) ?? fail(`slide ${slide} has no text shape named "${shape}".`)
    const body = first(found, 'p:txBody') ?? fail(`shape "${shape}" on slide ${slide} holds no text.`)
    editPart(file, slideAt(slide))
    setShapeText(body, text)
  }
  for (const { slide, shape, bytes, alt } of input.pictures ?? []) {
    const asset = inspectAsset(bytes)
    if (asset?.kind !== 'image') return fail(`the picture for "${shape}" is not a PNG, JPEG or GIF.`)
    const path = slideAt(slide), found = findShape(readPart(file, path)!, 'p:pic', shape) ?? fail(`slide ${slide} has no picture named "${shape}".`), fill = first(found, 'p:blipFill')!
    const id = relate(file, path, 'image', addPart(file, freePartName(file, 'ppt/media/filled-', asset.extension), bytes)), size = descendants(first(found, 'p:spPr'), 'a:ext')[0]
    const frame = Number(attribute(size, 'cx') ?? 1) / Number(attribute(size, 'cy') ?? 1), natural = asset.width / asset.height
    const crop = Math.round(50_000 * (1 - (natural > frame ? frame / natural : natural / frame)))
    const source = crop > 0 ? `<a:srcRect ${natural > frame ? `l="${crop}" r="${crop}"` : `t="${crop}" b="${crop}"`}/>` : ''
    editPart(file, path)
    fill.children = parseFragment(`<a:blip r:embed="${id}"/>${source}<a:stretch><a:fillRect/></a:stretch>`)
    if (alt !== undefined) setAttribute(first(elements(found)[0], 'p:cNvPr')!, 'descr', alt)
  }
  slides.forEach((path, index) => {
    for (const part of [path, relatedPart(file, path, 'notesSlide')]) for (const paragraph of part ? descendants(readPart(file, part), 'a:p') : []) {
      const filled = fillParagraph(paragraph, values, name => { placed[name]! += 1 }, name => {
        if (!unfilled.some(item => item.slide === index + 1 && item.name === name)) unfilled.push({ slide: index + 1, name })
      })
      if (filled) editPart(file, part!)
    }
  })
  return { bytes: savePresentation(file), mimeType: MARKDOWN_PRESENTATION_MIME_TYPE, slideCount: slides.length, placed, unfilled }
}
