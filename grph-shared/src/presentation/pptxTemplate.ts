import { strFromU8, strToU8, unzipSync } from 'fflate'

import { escapeOfficeXml, MARKDOWN_PRESENTATION_MIME_TYPE } from '../office/markdownOfficeModel.js'
import { OFFICE_REL, zipOfficePackage } from '../office/officePackage.js'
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

const LIMITS = { archive: 200 * 1024 * 1024, unpacked: 512 * 1024 * 1024, entries: 8_192 }
const MARK = /\{\{\s*([^{}]+?)\s*\}\}/g
const fail = (message: string): never => { throw new Error(`Presentation template: ${message}`) }
const unescapeXml = (value: string): string => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(x?)([0-9a-f]+);/gi, (_, hex: string, code: string) => String.fromCodePoint(parseInt(code, hex ? 16 : 10))).replace(/&amp;/g, '&')

const openArchive = (bytes: Uint8Array): Record<string, Uint8Array> => {
  if (bytes.length > LIMITS.archive) fail('the file is larger than 200 MB.')
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) fail('the file is not a .pptx or .potx package.')
  let entries = 0, unpacked = 0
  const files = unzipSync(bytes, { filter: file => {
    entries += 1
    unpacked += file.originalSize
    if (entries > LIMITS.entries || unpacked > LIMITS.unpacked) fail('the file unpacks to more than the allowed size.')
    if (file.name.includes('..') || file.name.startsWith('/')) fail('the file contains an unsafe path.')
    return !file.name.endsWith('/')
  } })
  if (!files['[Content_Types].xml'] || !files['ppt/presentation.xml']) fail('the file is not a presentation.')
  return files
}

/** Slide parts in the order they are shown, which is not always their file-name order. */
const slidePaths = (files: Record<string, Uint8Array>): string[] => {
  const rels = new Map([...strFromU8(files['ppt/_rels/presentation.xml.rels'] ?? new Uint8Array()).matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) =>
    [/\bId="([^"]+)"/.exec(tag)?.[1] ?? '', /\bTarget="([^"]+)"/.exec(tag)?.[1] ?? '']))
  return [...strFromU8(files['ppt/presentation.xml']!).matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)].map(([, id]) => {
    const target = rels.get(id!) ?? ''
    const path = target.startsWith('/') ? target.slice(1) : `ppt/${target}`
    return files[path] ? path : fail(`slide "${id}" has no part.`)
  })
}

const lineBreaks = (value: string, run: string, properties: string): string =>
  value.split('\n').map(line => `<a:t>${escapeOfficeXml(line)}</a:t>`).join(`</a:r><a:br>${properties}</a:br>${run}${properties}`)

/** Replace marks inside one paragraph, even when an editor has split a mark over several runs. */
const fillParagraph = (paragraph: string, values: Record<string, string>, onPlace: (name: string) => void, onMiss: (name: string) => void): string => {
  const runs = [...paragraph.matchAll(/(<a:(?:r|fld)\b[^>]*>)((?:<a:rPr\b(?:[^>]*\/>|[\s\S]*?<\/a:rPr>))?)([\s\S]*?)<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)]
    .map(match => ({ at: match.index + match[0].lastIndexOf('<a:t'), end: match.index + match[0].length, open: match[1]!, properties: match[2]!, text: unescapeXml(match[4]!) }))
  const joined = runs.map(run => run.text).join('')
  if (!joined.includes('{{')) return paragraph
  const pieces: string[] = runs.map(run => run.text)
  const starts = runs.map((_, index) => pieces.slice(0, index).reduce((sum, piece) => sum + piece.length, 0))
  for (const match of [...joined.matchAll(MARK)].reverse()) {
    const name = match[1]!
    if (!Object.prototype.hasOwnProperty.call(values, name)) { onMiss(name); continue }
    onPlace(name)
    const from = match.index, to = from + match[0].length
    for (let index = runs.length - 1; index >= 0; index -= 1) {
      const start = starts[index]!, length = runs[index]!.text.length
      if (start + length <= from || start >= to) continue
      const cutFrom = Math.max(0, from - start), cutTo = Math.min(length, to - start)
      pieces[index] = pieces[index]!.slice(0, cutFrom) + (start <= from ? values[name]! : '') + pieces[index]!.slice(cutTo)
    }
  }
  let result = paragraph
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index]!
    if (pieces[index] !== run.text) result = result.slice(0, run.at) + lineBreaks(pieces[index]!, run.open, run.properties) + result.slice(run.end)
  }
  return result
}

const findShape = (xml: string, tag: 'sp' | 'pic', name: string): { start: number; end: number; xml: string } | null => {
  for (const match of xml.matchAll(new RegExp(`<p:${tag}>[\\s\\S]*?</p:${tag}>`, 'g')))
    if (unescapeXml(/<p:cNvPr\b[^>]*\bname="([^"]*)"/.exec(match[0])?.[1] ?? '') === name) return { start: match.index, end: match.index + match[0].length, xml: match[0] }
  return null
}

const setShapeText = (shape: string, text: string): string => shape.replace(/(<p:txBody>[\s\S]*?(?:<a:lstStyle\/>|<\/a:lstStyle>))([\s\S]*?)(<\/p:txBody>)/, (_, head: string, body: string, tail: string) => {
  const first = /<a:p>[\s\S]*?<\/a:p>|<a:p\/>/.exec(body)?.[0] ?? ''
  const paragraph = /<a:pPr\b(?:[^>]*\/>|[\s\S]*?<\/a:pPr>)/.exec(first)?.[0] ?? ''
  const properties = /<a:rPr\b(?:[^>]*\/>|[\s\S]*?<\/a:rPr>)/.exec(first)?.[0] ?? (/<a:endParaRPr\b(?:[^>]*\/>|[\s\S]*?<\/a:endParaRPr>)/.exec(first)?.[0] ?? '').replace(/a:endParaRPr/g, 'a:rPr')
  return head + text.split('\n').map(line => `<a:p>${paragraph}${line ? `<a:r>${properties}<a:t>${escapeOfficeXml(line)}</a:t></a:r>` : ''}</a:p>`).join('') + tail
})

/**
 * Fill a finished template: only the named marks, shapes and pictures change, and every other part keeps its bytes.
 * Macro-enabled files are refused, because filling one would pass its code on.
 */
export const fillPresentationTemplate = (input: FillPresentationTemplateInput): FilledPresentationTemplate => {
  const files = openArchive(input.template)
  const types = strFromU8(files['[Content_Types].xml']!)
  if (/macroEnabled|vbaProject/i.test(types) || Object.keys(files).some(path => /vbaProject\.bin$/i.test(path))) fail('macro-enabled files are not accepted.')
  let contentTypes = types.replace('presentationml.template.main+xml', 'presentationml.presentation.main+xml')
  const values = Object.fromEntries(Object.entries(input.values ?? {}).map(([name, value]) => [name, String(value)]))
  const placed: Record<string, number> = Object.fromEntries(Object.keys(values).map(name => [name, 0]))
  const slides = slidePaths(files), unfilled: Array<{ slide: number; name: string }> = []
  const slideAt = (slide: number): string => slides[slide - 1] ?? fail(`slide ${slide} does not exist; the template has ${slides.length}.`)

  for (const { slide, shape, text } of input.shapes ?? []) {
    const path = slideAt(slide), xml = strFromU8(files[path]!), found = findShape(xml, 'sp', shape)
    if (!found) return fail(`slide ${slide} has no text shape named "${shape}".`)
    if (!found.xml.includes('<p:txBody>')) return fail(`shape "${shape}" on slide ${slide} holds no text.`)
    files[path] = strToU8(xml.slice(0, found.start) + setShapeText(found.xml, text) + xml.slice(found.end))
  }
  ;(input.pictures ?? []).forEach(({ slide, shape, bytes, alt }, index) => {
    const asset = inspectAsset(bytes)
    if (asset?.kind !== 'image') return fail(`the picture for "${shape}" is not a PNG, JPEG or GIF.`)
    const path = slideAt(slide), xml = strFromU8(files[path]!), found = findShape(xml, 'pic', shape)
    if (!found) return fail(`slide ${slide} has no picture named "${shape}".`)
    const name = `filled-${index + 1}.${asset.extension}`, relsPath = path.replace(/([^/]+)$/, '_rels/$1.rels')
    const rels = strFromU8(files[relsPath] ?? fail(`slide ${slide} has no relationships.`)), id = `rIdFilled${index + 1}`
    files[relsPath] = strToU8(rels.replace('</Relationships>', `<Relationship Id="${id}" Type="${OFFICE_REL}/image" Target="../media/${name}"/></Relationships>`))
    files[`ppt/media/${name}`] = bytes
    if (!new RegExp(`<Default\\b[^>]*Extension="${asset.extension}"`, 'i').test(contentTypes)) contentTypes = contentTypes.replace(/(<Types\b[^>]*>)/, `$1<Default Extension="${asset.extension}" ContentType="${asset.mimeType}"/>`)
    const [, width = '1', height = '1'] = /<a:ext cx="(\d+)" cy="(\d+)"/.exec(found.xml) ?? [], frame = Number(width) / Number(height), natural = asset.width / asset.height
    const crop = Math.round(50_000 * (1 - (natural > frame ? frame / natural : natural / frame)))
    const source = crop > 0 ? `<a:srcRect ${natural > frame ? `l="${crop}" r="${crop}"` : `t="${crop}" b="${crop}"`}/>` : ''
    let picture = found.xml.replace(/<p:blipFill\b([^>]*)>[\s\S]*?<\/p:blipFill>/, `<p:blipFill$1><a:blip r:embed="${id}"/>${source}<a:stretch><a:fillRect/></a:stretch></p:blipFill>`)
    if (alt !== undefined) picture = picture.replace(/<p:cNvPr\b[^>]*?(\/?)>/, tag => tag.replace(/\sdescr="[^"]*"/, '').replace(/\/?>$/, end => ` descr="${escapeOfficeXml(alt)}"${end}`))
    files[path] = strToU8(xml.slice(0, found.start) + picture + xml.slice(found.end))
  })
  slides.forEach((path, index) => {
    const notes = [...strFromU8(files[path.replace(/([^/]+)$/, '_rels/$1.rels')] ?? new Uint8Array()).matchAll(/Target="\.\.\/(notesSlides\/[^"]+)"/g)].map(match => `ppt/${match[1]}`)
    for (const part of [path, ...notes].filter(name => files[name])) {
      const xml = strFromU8(files[part]!)
      const filled = xml.replace(/<a:p>[\s\S]*?<\/a:p>/g, paragraph => fillParagraph(paragraph, values, name => { placed[name]! += 1 }, name => {
        if (!unfilled.some(item => item.slide === index + 1 && item.name === name)) unfilled.push({ slide: index + 1, name })
      }))
      if (filled !== xml) files[part] = strToU8(filled)
    }
  })
  files['[Content_Types].xml'] = strToU8(contentTypes)
  return { bytes: zipOfficePackage(files), mimeType: MARKDOWN_PRESENTATION_MIME_TYPE, slideCount: slides.length, placed, unfilled }
}
