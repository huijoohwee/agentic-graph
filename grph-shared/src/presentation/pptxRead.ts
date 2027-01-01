import { hasPart, readPart, relatedPart, relationshipsOf, type Relationship } from '../office/officeParts.js'
import { attribute, descendants, elements, first, textOf, type XmlElement } from '../office/xmlTree.js'
import { notesBodyOf, presentationProperties, slideParts, type PresentationFile } from './pptxFile.js'
import { STEP_PRESETS } from './pptxMotion.js'
import { readPresentationChart } from './pptxReadChart.js'
import { readPaint, resolveColor, slideContext, type Paint, type SlideContext } from './pptxTheme.js'
import { inspectAsset, type SlideAssets } from './slideAssets.js'
import { paragraphText, type SlideParagraph, type SlideRun, type SlideTable } from './slideBlocks.js'
import { describeSlideChart } from './slideChart.js'
import type { SlideDeckSpec, SlideElementSpec, SlideLayoutKind, SlideSpec } from './slideDeck.js'
import { resolveSlideAdvance, type SlideStepEffect, type SlideTransition } from './slideSettings.js'
import type { SlideComment } from './slideSource.js'

export type ReadPresentation = {
  /** The same layout model the writer and the preview use, with every element where the file puts it. */
  deck: SlideDeckSpec
  title: string
  author: string
  assets: SlideAssets
  /** What the model cannot hold, in plain words. The PowerPoint file still has it. */
  dropped: string[]
}

const POINT = 12_700
const SAFE_LINK = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i
type Frame = { x: number; y: number; width: number; height: number; rotation: number }
type Group = (frame: Frame) => Frame
type Step = { step: number; effect: SlideStepEffect; from?: number; to?: number }
type Reader = { file: PresentationFile; context: SlideContext; links: Map<string, Relationship>; steps: Map<string, Step[]>; media: Map<string, { autoplay: boolean; loop: boolean; muted: boolean }>; assets: SlideAssets; drop: (what: string) => void; slideId: string; count: { value: number } }

const numberOf = (element: XmlElement | undefined, name: string, fallback = 0): number => { const value = Number(attribute(element, name)); return attribute(element, name) !== undefined && Number.isFinite(value) ? value : fallback }
const truthy = (value: string | undefined): boolean => value === '1' || value === 'true'
const readFrame = (xfrm: XmlElement | undefined): Frame | null => {
  const offset = first(xfrm, 'a:off'), size = first(xfrm, 'a:ext')
  if (!offset || !size) return null
  return { x: numberOf(offset, 'x') / POINT, y: numberOf(offset, 'y') / POINT, width: numberOf(size, 'cx') / POINT, height: numberOf(size, 'cy') / POINT, rotation: numberOf(xfrm, 'rot') / 60_000 }
}
const groupOf = (xfrm: XmlElement | undefined, outer: Group): Group => {
  const own = readFrame(xfrm), childOffset = first(xfrm, 'a:chOff'), childSize = first(xfrm, 'a:chExt')
  if (!own || !childOffset || !childSize) return outer
  const sx = own.width / (numberOf(childSize, 'cx') / POINT || own.width || 1), sy = own.height / (numberOf(childSize, 'cy') / POINT || own.height || 1)
  return frame => outer({ x: own.x + (frame.x - numberOf(childOffset, 'x') / POINT) * sx, y: own.y + (frame.y - numberOf(childOffset, 'y') / POINT) * sy, width: frame.width * sx, height: frame.height * sy, rotation: frame.rotation + own.rotation })
}

/** The same placeholder on the layout or master: by number first, then by kind. */
const findPlaceholder = (file: PresentationFile, part: string, ph: XmlElement | undefined): XmlElement | undefined => {
  if (!part || !ph) return undefined
  const family = (type: string | undefined): string => type === 'ctrTitle' ? 'title' : type === undefined || type === 'subTitle' || type === 'obj' ? 'body' : type
  const shapes = descendants(readPart(file, part), 'p:sp', 'p:pic', 'p:graphicFrame').map(shape => ({ shape, ph: descendants(elements(shape)[0], 'p:ph')[0] })).filter(entry => entry.ph)
  const idx = attribute(ph, 'idx'), type = attribute(ph, 'type')
  return (shapes.find(entry => idx !== undefined && attribute(entry.ph, 'idx') === idx) ?? shapes.find(entry => attribute(entry.ph, 'type') === type && type !== undefined) ?? shapes.find(entry => family(attribute(entry.ph, 'type')) === family(type)))?.shape
}
/** The shape itself, then the shapes it inherits from. */
const ancestry = ({ file, context }: Reader, shape: XmlElement, ph: XmlElement | undefined): XmlElement[] => {
  if (!ph) return [shape]
  const layout = context.part === context.layout ? undefined : findPlaceholder(file, context.layout, ph), master = findPlaceholder(file, context.master, layout ? descendants(elements(layout)[0], 'p:ph')[0] : ph)
  return [shape, layout, master].filter((entry, at, all): entry is XmlElement => entry !== undefined && all.indexOf(entry) === at)
}

type TextLook = { paragraphs: SlideParagraph[]; size: number; anchor: SlideElementSpec['anchor'] }
const readText = (reader: Reader, chain: readonly XmlElement[], type: string | undefined, inherited: string, body = first(chain[0], 'p:txBody')): TextLook => {
  const { file, context } = reader
  const style = type === 'title' || type === 'ctrTitle' ? 'p:titleStyle' : type !== 'none' ? 'p:bodyStyle' : 'p:otherStyle'
  const lists = [...chain.map(shape => first(shape, 'p:txBody', 'a:lstStyle')), context.master ? first(readPart(file, context.master), 'p:txStyles', style) : undefined, ...(type === 'none' ? [first(readPart(file, file.main), 'p:defaultTextStyle')] : [])]
  const properties = chain.map(shape => first(shape, 'p:txBody', 'a:bodyPr'))
  const anchor = properties.map(entry => attribute(entry, 'anchor')).find(Boolean), shrink = Number(attribute(first(properties[0], 'a:normAutofit'), 'fontScale') ?? 100_000) / 100_000
  const ordinals: number[] = [], paragraphs: SlideParagraph[] = [], sizes: number[][] = []
  const normal = resolveColor({ kind: 'element', name: 'a:schemeClr', attributes: [['val', 'tx1']], children: [] }, context)
  for (const paragraph of elements(body, 'a:p')) {
    const own = first(paragraph, 'a:pPr'), level = Math.min(8, numberOf(own, 'lvl')), levels = [own, ...lists.map(list => first(list, `a:lvl${level + 1}pPr`) ?? first(list, 'a:defPPr'))].filter(entry => entry !== undefined)
    const defaults = levels.map(entry => first(entry, 'a:defRPr')).filter(entry => entry !== undefined)
    const runs: SlideRun[] = [], runSizes: number[] = []
    for (const piece of elements(paragraph)) {
      if (piece.name === 'a:br') { if (runs.length > 0) runs[runs.length - 1]!.text += '\n'; continue }
      if (piece.name !== 'a:r' && piece.name !== 'a:fld') continue
      const text = textOf(first(piece, 'a:t')).replace(/[\v\u2028]/g, '\n')
      if (!text) continue
      const look = [first(piece, 'a:rPr'), ...defaults], read = (name: string): string | undefined => look.map(entry => attribute(entry, name)).find(value => value !== undefined)
      const size = Math.round(Number(read('sz') ?? 1_800) / 100 * shrink * 2) / 2, heading = style === 'p:titleStyle'
      const color = look.map(entry => first(entry, 'a:solidFill')).filter(Boolean).map(fill => resolveColor(elements(fill)[0], context))[0] ?? inherited
      const link = reader.links.get(attribute(first(look[0], 'a:hlinkClick'), 'r:id') ?? ''), strike = read('strike'), base = numberOf(look[0], 'baseline')
      const mono = look.map(entry => attribute(first(entry, 'a:latin'), 'typeface')).find(Boolean)
      runs.push({
        text, ...(truthy(read('b')) && !heading ? { bold: true } : {}), ...(truthy(read('i')) ? { italic: true } : {}), ...(strike && strike !== 'noStrike' ? { strike: true } : {}),
        ...(base ? { script: base < 0 ? 'sub' as const : 'super' as const } : {}), ...(mono && /courier|consolas|menlo|monaco|\bmono/i.test(mono) ? { code: true } : {}),
        ...(link?.external && SAFE_LINK.test(link.target) ? { href: link.target } : {}), ...(read('u') && read('u') !== 'none' && !link ? { underline: true } : {}), ...(color && color !== normal && !link ? { color } : {}),
      })
      runSizes.push(size)
    }
    if (runs.length === 0) { if (!runs.length) ordinals.length = 0; continue }
    const bullet = levels.flatMap(entry => elements(entry).filter(child => /^a:bu(?:None|Char|AutoNum|Blip)$/.test(child.name)).slice(0, 1))[0]?.name
    const marker = bullet === 'a:buAutoNum' ? 'number' : bullet === 'a:buChar' || bullet === 'a:buBlip' ? 'bullet' : ''
    const align = levels.map(entry => attribute(entry, 'algn')).find(Boolean)
    ordinals.length = Math.min(ordinals.length, level + 1)
    if (marker === 'number') ordinals[level] = (ordinals[level] ?? numberOf(levels.map(entry => first(entry, 'a:buAutoNum')).find(Boolean), 'startAt', 1) - 1) + 1
    else ordinals.length = Math.min(ordinals.length, level)
    paragraphs.push({ runs, marker, level: marker ? Math.min(4, level) : 0, step: 0, ...(marker === 'number' ? { ordinal: ordinals[level]! } : {}), ...(align === 'ctr' ? { align: 'center' as const } : align === 'r' ? { align: 'right' as const } : {}) })
    sizes.push(runSizes)
  }
  const size = sizes[0]?.[0] ?? 18
  paragraphs.forEach((paragraph, at) => paragraph.runs.forEach((run, index) => { if (sizes[at]![index] !== size) run.size = sizes[at]![index]! }))
  return { paragraphs, size, anchor: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top' }
}

/** A name for a stored picture or video. Kinds the writer cannot use are reported and left out. */
const storeAsset = (reader: Reader, path: string | undefined, kind: 'image' | 'video'): string => {
  if (!path || !hasPart(reader.file, path)) return ''
  const bytes = reader.file.files[path]!, name = path.split('/').slice(-2).join('/')
  if (inspectAsset(bytes)?.kind !== kind) { reader.drop(`${(path.split('.').pop() ?? '').toUpperCase()} ${kind === 'image' ? 'picture' : 'video'}`); return '' }
  reader.assets[name] = bytes
  return name
}

const readTable = (reader: Reader, table: XmlElement): { table: SlideTable; size: number } => {
  let merged = false, styled = false, size = 0
  const align: SlideTable['alignments'] = []
  const rows = elements(table, 'a:tr').map((row, rowIndex) => elements(row, 'a:tc').map((cell, column): SlideRun[] => {
    if (truthy(attribute(cell, 'hMerge')) || truthy(attribute(cell, 'vMerge'))) { merged = true; return [] }
    const look = readText(reader, [cell], 'none', '', first(cell, 'a:txBody'))
    if (!size && look.paragraphs.length > 0) size = look.size
    if (rowIndex === 1 || rowIndex === 0 && !align[column]) align[column] = look.paragraphs[0]?.align === 'right' ? 'right' : look.paragraphs[0]?.align === 'center' ? 'center' : 'left'
    return look.paragraphs.flatMap((paragraph, at) => [...(at > 0 ? [{ text: ' ' }] : []), ...paragraph.runs.map(({ size: _, color: __, bold, ...run }): SlideRun => ({ ...run, text: run.text.replace(/\n/g, ' '), ...(bold && rowIndex > 0 ? { bold } : {}) }))])
  }))
  if (merged) reader.drop('merged table cell')
  const width = Math.max(1, ...rows.map(row => row.length)), filled = rows.map(row => Array.from({ length: width }, (_, at) => row[at] ?? []))
  styled = filled.some(row => row.some(cell => cell.some(run => Object.keys(run).length > 1)))
  const [columns = [], ...body] = filled.map(row => row.map(cell => cell.map(run => run.text).join('').trim()))
  return { size: size || 14, table: { columns, rows: body, alignments: Array.from({ length: width }, (_, at) => align[at] ?? 'left'), ...(styled ? { runs: filled } : {}) } }
}

/** SmartArt is kept as the list of its words. */
const diagramParagraphs = (reader: Reader, graphic: XmlElement): SlideParagraph[] => {
  const data = reader.links.get(attribute(descendants(graphic, 'dgm:relIds')[0], 'r:dm') ?? '')?.target, root = data && hasPart(reader.file, data) ? readPart(reader.file, data) : undefined
  const words = new Map(descendants(root, 'dgm:pt').filter(point => !/^(?:pres|parTrans|sibTrans)$/.test(attribute(point, 'type') ?? 'node')).map(point => [attribute(point, 'modelId') ?? '', descendants(first(point, 'dgm:t'), 'a:t').map(textOf).join('').trim()]))
  const children = new Map<string, string[]>()
  for (const link of descendants(root, 'dgm:cxn').filter(entry => (attribute(entry, 'type') ?? 'parOf') === 'parOf').sort((a, b) => numberOf(a, 'srcOrd') - numberOf(b, 'srcOrd'))) children.set(attribute(link, 'srcId') ?? '', [...(children.get(attribute(link, 'srcId') ?? '') ?? []), attribute(link, 'destId') ?? ''])
  const out: SlideParagraph[] = [], seen = new Set<string>(), visit = (id: string, level: number): void => {
    if (seen.has(id)) return
    seen.add(id)
    if (words.get(id)) out.push({ runs: [{ text: words.get(id)! }], marker: 'bullet', level: Math.min(4, Math.max(0, level)), step: 0 })
    for (const child of children.get(id) ?? []) visit(child, words.get(id) ? level + 1 : level)
  }
  const inner = new Set([...children.values()].flat())
  for (const id of words.keys()) if (!inner.has(id)) visit(id, 0)
  return out
}

const isText = (element: SlideElementSpec): boolean => element.kind === 'body' || element.kind === 'heading' || element.kind === 'note' || element.kind === 'shape'
const applySteps = (element: SlideElementSpec, steps: readonly Step[]): void => {
  const whole = steps.find(step => step.from === undefined)
  if (whole) { if (!isText(element)) { element.step = whole.step; if (whole.effect !== 'appear') element.effect = whole.effect; return } }
  for (const step of whole && isText(element) ? [{ ...whole, from: 0, to: 9_999 }] : steps) element.paragraphs?.forEach((paragraph, at) => {
    if (at < step.from! || at > step.to! || paragraph.step) return
    paragraph.step = step.step
    if (step.effect !== 'appear') paragraph.effect = step.effect
  })
}

const readShapes = (reader: Reader, tree: XmlElement | undefined, group: Group, inheritedSteps: readonly Step[], backdrop: boolean): SlideElementSpec[] => elements(tree).flatMap((shape): SlideElementSpec[] => {
  const { file, context, links, steps, drop } = reader
  if (shape.name === 'mc:AlternateContent') {
    const known = [...elements(shape, 'mc:Choice'), ...elements(shape, 'mc:Fallback')].find(option => elements(option).some(child => /^p:(?:sp|pic|graphicFrame|grpSp|cxnSp)$/.test(child.name)))
    return readShapes(reader, known, group, inheritedSteps, backdrop)
  }
  if (!/^p:(?:sp|pic|graphicFrame|grpSp|cxnSp)$/.test(shape.name)) { if (shape.name === 'p:contentPart') drop('ink drawing'); return [] }
  const named = first(elements(shape)[0], 'p:cNvPr'), id = attribute(named, 'id') ?? '', own = [...inheritedSteps, ...(steps.get(id) ?? [])], name = attribute(named, 'name') ?? ''
  if (truthy(attribute(named, 'hidden'))) { drop('hidden shape'); return [] }
  if (shape.name === 'p:grpSp') return readShapes(reader, shape, groupOf(first(shape, 'p:grpSpPr', 'a:xfrm'), group), own, backdrop)
  const ph = descendants(elements(shape)[0], 'p:ph')[0], type = ph ? attribute(ph, 'type') ?? 'obj' : 'none'
  // This project's own master draws its accent bar again, so a copy on the slide would double it.
  if (/^(?:dt|ftr|sldNum|hdr)$/.test(type) || backdrop && (ph || name === 'Accent bar')) return []
  const chain = ancestry(reader, shape, ph), box = chain.map(entry => readFrame(first(entry, 'p:spPr', 'a:xfrm') ?? first(entry, 'p:xfrm'))).find(Boolean)
  const placed = group(box ?? { x: 0, y: 0, width: 0, height: 0, rotation: 0 })
  const make = (kind: SlideElementSpec['kind'], text: string, extra: Partial<SlideElementSpec>): SlideElementSpec[] => {
    const element: SlideElementSpec = { id: `${reader.slideId}-${kind}-${reader.count.value += 1}`, kind, text, fontSize: 18,
      x: Math.round(placed.x), y: Math.round(placed.y), width: Math.max(1, Math.round(placed.width)), height: Math.max(1, Math.round(placed.height)), ...(Math.round(placed.rotation) % 360 ? { rotation: Math.round(placed.rotation) % 360 } : {}), ...extra }
    applySteps(element, own)
    return [element]
  }
  const described = (attribute(named, 'descr') ?? '').replace(/\s+/g, ' ').trim()

  if (shape.name === 'p:pic') {
    const source = links.get(attribute(first(shape, 'p:blipFill', 'a:blip'), 'r:embed') ?? ''), nonVisual = first(shape, 'p:nvPicPr', 'p:nvPr')
    const linked = links.get(attribute(first(nonVisual, 'a:videoFile'), 'r:link') ?? ''), media = links.get(attribute(descendants(nonVisual, 'p14:media')[0], 'r:embed') ?? '')
    if (first(nonVisual, 'a:audioFile') || first(nonVisual, 'a:wavAudioFile')) drop('sound')
    else if (linked || media) {
      const file_ = [media, linked].find(entry => entry && !entry.external)
      if (!file_) {
        const address = linked?.target ?? '', label = described || name
        return SAFE_LINK.test(address) ? make('body', label, { paragraphs: [{ runs: [{ text: label, href: address }], marker: '', level: 0, step: 0 }] }) : []
      }
      const video = storeAsset(reader, file_.target, 'video'), poster = storeAsset(reader, source?.external ? undefined : source?.target, 'image')
      if (video) return make('video', described, { video: { src: video, poster, title: described, ...(reader.media.get(id) ?? { autoplay: false, loop: false, muted: false }) } })
    }
    if (source?.external) { drop('linked picture'); return [] }
    const cut = first(shape, 'p:blipFill', 'a:srcRect'), crop = (['l', 't', 'r', 'b'] as const).map(side => Math.min(0.99, Math.max(0, numberOf(cut, side) / 100_000))) as [number, number, number, number]
    const picture = storeAsset(reader, source?.target, 'image')
    return picture ? make('image', described, { image: { src: picture, alt: described, width: null, height: null, ...(crop.some(side => side > 0) && crop[0] + crop[2] < 1 && crop[1] + crop[3] < 1 ? { crop } : {}) } }) : []
  }

  if (shape.name === 'p:graphicFrame') {
    const graphic = first(shape, 'a:graphic', 'a:graphicData'), table = first(graphic, 'a:tbl'), chartId = attribute(descendants(graphic, 'c:chart')[0], 'r:id')
    if (table) { const read = readTable(reader, table); return make('table', [read.table.columns, ...read.table.rows].map(row => row.join(' | ')).join('\n'), { table: read.table, fontSize: read.size }) }
    const chartPart = chartId ? links.get(chartId)?.target : undefined
    if (chartPart && hasPart(file, chartPart)) {
      const read = readPresentationChart(file, chartPart)
      read.notes.forEach(drop)
      if (read.chart) return make('chart', describeSlideChart(read.chart), { chart: read.chart, fontSize: 15 })
      drop('chart kept as a table of its figures')
      if (read.table.rows.length === 0) return []
      return make('table', [read.table.columns, ...read.table.rows].map(row => row.join(' | ')).join('\n'), { table: { ...read.table, alignments: read.table.columns.map((_, at) => at === 0 ? 'left' : 'right') }, fontSize: 14 })
    }
    if (/\/diagram$/.test(attribute(graphic, 'uri') ?? '')) {
      const paragraphs = diagramParagraphs(reader, graphic!)
      drop('diagram kept as a list of its words')
      return paragraphs.length > 0 ? make('body', paragraphs.map(paragraphText).join('\n'), { paragraphs, fontSize: 16 }) : []
    }
    const picture = descendants(graphic, 'p:pic')[0]
    drop(picture ? 'embedded file (its picture is kept)' : 'embedded object')
    return picture ? readShapes(reader, { kind: 'element', name: 'x', attributes: [], children: [picture] }, () => placed, own, backdrop) : []
  }

  const properties = first(shape, 'p:spPr'), styles = first(shape, 'p:style')
  const styleColor = (ref: string): string => { const entry = first(styles, ref); return entry && numberOf(entry, 'idx', 1) > 0 ? resolveColor(elements(entry)[0], context) : '' }
  const paint = chain.map(entry => readPaint(first(entry, 'p:spPr'), context)).find(Boolean) as Paint | undefined, line = first(properties, 'a:ln'), linePaint = readPaint(line, context)
  const fill = paint?.kind === 'color' || paint?.kind === 'gradient' ? paint.color : paint ? '' : styleColor('a:fillRef'), stroke = linePaint?.kind === 'color' ? linePaint.color : linePaint ? '' : styleColor('a:lnRef')
  if (paint?.kind === 'picture') drop('picture fill')
  const fontColor = first(styles, 'a:fontRef') ? resolveColor(elements(first(styles, 'a:fontRef'))[0], context) : ''
  const look = readText(reader, chain, type, fontColor), text = look.paragraphs.map(paragraphText).join('\n'), preset = attribute(first(properties, 'a:prstGeom'), 'prst') ?? (first(properties, 'a:custGeom') ? 'rect' : 'rect')
  const words = { paragraphs: look.paragraphs, fontSize: look.size, ...(look.anchor && look.anchor !== 'top' ? { anchor: look.anchor } : {}) }
  if (/^Metric \d+$/.test(name) && look.paragraphs.length === 2) return make('metric', look.paragraphs.map(paragraph => paragraph.runs.map(run => run.text).join('')).join('\n'), { fontSize: Math.round(look.size / 0.7) })
  const drawn = shape.name === 'p:cxnSp' || (fill !== '' || stroke !== '') && !(ph && !properties?.children.length)
  if (!text && !drawn) return []
  if (type === 'title' || type === 'ctrTitle') return text ? make('heading', text.replace(/\s*\n\s*/g, ' '), { ...words, anchor: look.anchor }) : []
  if (!drawn) return make(/^Evidence label/.test(name) ? 'note' : 'body', text, words)
  return make('shape', text, { ...words, shape: { preset, ...(fill ? { fill } : {}), ...(stroke || shape.name === 'p:cxnSp' ? { line: stroke || '808080' } : {}) } })
})

/** Which click shows each shape, in the order the slide plays. */
const readTiming = (reader: Reader, root: XmlElement): void => {
  const sequence = descendants(first(root, 'p:timing'), 'p:cTn').find(entry => attribute(entry, 'nodeType') === 'mainSeq')
  let click = 0
  for (const part of elements(first(sequence, 'p:childTnLst'), 'p:par')) {
    const nodes = descendants(part, 'p:cTn'), clicked = nodes.some(node => attribute(node, 'nodeType') === 'clickEffect')
    if (clicked && nodes.some(node => attribute(node, 'presetClass') === 'entr')) click += 1
    for (const node of nodes) {
      const kind = attribute(node, 'presetClass'), target = descendants(node, 'p:spTgt')[0], id = attribute(target, 'spid') ?? ''
      if (kind === 'mediacall') { if (!clicked) reader.media.set(id, { ...(reader.media.get(id) ?? { loop: false, muted: false }), autoplay: true }); continue }
      if (!kind || !target) continue
      if (kind !== 'entr') { reader.drop('exit, emphasis or path animation'); continue }
      if (!clicked) { reader.drop('animation that plays without a click'); continue }
      const preset = numberOf(node, 'presetID'), known = Object.entries(STEP_PRESETS).find(([, [number]]) => number === preset)?.[0] as SlideStepEffect | undefined
      if (!known && preset !== 53) reader.drop('animation style shown as a fade')
      const range = first(target, 'p:txEl', 'p:pRg')
      reader.steps.set(id, [...(reader.steps.get(id) ?? []), { step: click, effect: known ?? (preset === 53 ? 'zoom' : 'fade'), ...(range ? { from: numberOf(range, 'st'), to: numberOf(range, 'end') } : {}) }])
    }
  }
  for (const video of descendants(first(root, 'p:timing'), 'p:video')) {
    const node = first(video, 'p:cMediaNode'), id = attribute(descendants(node, 'p:spTgt')[0], 'spid') ?? ''
    reader.media.set(id, { autoplay: reader.media.get(id)?.autoplay ?? false, loop: attribute(first(node, 'p:cTn'), 'repeatCount') === 'indefinite', muted: truthy(attribute(node, 'mute')) })
  }
}

const TRANSITION_NAMES: Record<string, SlideTransition> = { fade: 'fade', zoom: 'zoom', wipe: 'wipe', cover: 'cover', split: 'split', cut: 'none' }
const readTransition = (root: XmlElement, drop: Reader['drop']): { transition: SlideTransition; advance?: number } => {
  const found = descendants(root, 'p:transition'), effect = (entry: XmlElement): XmlElement | undefined => elements(entry).find(child => !/^p:(?:sndAc|extLst)$/.test(child.name))
  const entry = found.find(item => effect(item)?.name.startsWith('p:')) ?? found[0], child = entry && effect(entry), advance = resolveSlideAdvance(numberOf(entry, 'advTm') / 1_000)
  if (!entry || !child) return { transition: 'none', ...(advance ? { advance } : {}) }
  const name = child.name.replace(/^\w+:/, ''), direction = { l: 'slide-left', r: 'slide-right', u: 'slide-up', d: 'slide-down' } as const
  const transition = name === 'push' ? direction[(attribute(child, 'dir') ?? 'l') as keyof typeof direction] ?? 'slide-left' : TRANSITION_NAMES[name]
  if (!transition) drop('transition shown as a fade')
  return { transition: transition ?? 'fade', ...(advance ? { advance } : {}) }
}

const readComments = (file: PresentationFile, part: string, nextId: () => string): SlideComment[] => {
  const linked = (owner: string, pattern: RegExp): string[] => relationshipsOf(file, owner).filter(entry => pattern.test(entry.type) && !entry.external && hasPart(file, entry.target)).map(entry => entry.target)
  const names = new Map(linked(file.main, /\/(?:commentAuthors|authors)$/).flatMap(path => elements(readPart(file, path))).map(author => [attribute(author, 'id') ?? '', attribute(author, 'name') ?? '']))
  const words = (owner: XmlElement | undefined): string => elements(owner, 'a:p').map(paragraph => descendants(paragraph, 'a:t').map(textOf).join('')).join(' ').replace(/\s+/g, ' ').trim()
  const make = (entry: XmlElement, text: string, date: string | undefined, resolved: boolean): SlideComment[] => text ? [{ id: nextId(), author: names.get(attribute(entry, 'authorId') ?? '') ?? '', text, resolved, ...(date ? { date: `${date.replace(/(?:\.\d+)?Z?$/, '')}Z` } : {}) }] : []
  return linked(part, /\/comments$/).flatMap(path => elements(readPart(file, path))).flatMap(entry => {
    if (entry.name === 'p:cm') return make(entry, textOf(first(entry, 'p:text')).replace(/\s+/g, ' ').trim(), attribute(entry, 'dt'), false)
    const resolved = attribute(entry, 'status') === 'resolved'
    return [...make(entry, words(first(entry, 'p188:txBody')), attribute(entry, 'created'), resolved),
      ...descendants(entry, 'p188:reply').flatMap(reply => make(reply, words(first(reply, 'p188:txBody')), attribute(reply, 'created'), resolved))]
  })
}

/** Many tools draw titles as plain text boxes. Take the largest short text in the upper half when it stands out. */
const guessTitle = (all: readonly SlideElementSpec[], stageHeight: number): SlideElementSpec | undefined => {
  const words = all.filter(element => element.kind === 'body' && element.text.trim()), largest = Math.max(0, ...words.map(element => element.fontSize))
  const found = words.filter(element => element.fontSize === largest && element.y < stageHeight * 0.6 && element.text.length <= 160 && element.paragraphs!.length <= 2 && element.paragraphs!.every(paragraph => !paragraph.marker))
  return found.length === 1 && (words.length === 1 || words.every(element => element === found[0] || element.fontSize < largest)) ? found[0] : undefined
}

const LAYOUTS: Record<string, SlideLayoutKind> = { title: 'title', secHead: 'section', twoObj: 'two-column', twoTxTwoObj: 'two-column' }

/** Read an open file into the slide layout model. */
export const readPresentation = (file: PresentationFile): ReadPresentation => {
  const assets: SlideAssets = {}, drops = new Map<string, number>(), drop = (what: string): void => { drops.set(what, (drops.get(what) ?? 0) + 1) }
  const size = first(readPart(file, file.main), 'p:sldSz'), stageWidth = Math.round(numberOf(size, 'cx', 12_192_000) / POINT), stageHeight = Math.round(numberOf(size, 'cy', 6_858_000) / POINT)
  let comments = 0
  const slides = slideParts(file).map((part, index): SlideSpec => {
    const root = readPart(file, part)!, context = slideContext(file, part), id = `slide-${index + 1}`, count = { value: 0 }
    const reader: Reader = { file, context, links: new Map(relationshipsOf(file, part).map(entry => [entry.id, entry])), steps: new Map(), media: new Map(), assets, drop, slideId: id, count }
    readTiming(reader, root)
    const elements_ = readShapes(reader, first(root, 'p:cSld', 'p:spTree'), frame => frame, [], false)
    // The layout and master draw behind the slide: logos, bars and lines.
    const behind: SlideElementSpec[] = []
    const showsMaster = attribute(root, 'showMasterSp') !== '0' && attribute(readPart(file, context.layout), 'showMasterSp') !== '0'
    for (const owner of [showsMaster ? context.master : '', attribute(root, 'showMasterSp') === '0' ? '' : context.layout]) if (owner)
      behind.push(...readShapes({ ...reader, context: { ...context, part: owner }, links: new Map(relationshipsOf(file, owner).map(entry => [entry.id, entry])), steps: new Map(), media: new Map(), drop: () => {} }, first(readPart(file, owner), 'p:cSld', 'p:spTree'), frame => frame, [], true))
    let background = ''
    for (const owner of [part, context.layout, context.master]) {
      const entry = owner ? first(readPart(file, owner), 'p:cSld', 'p:bg') : undefined
      if (!entry) continue
      const reference = first(entry, 'p:bgRef'), color = reference ? resolveColor(elements(reference)[0], context) : '', paint = reference ? { kind: 'color' as const, color } : readPaint(first(entry, 'p:bgPr'), context)
      if (paint?.kind === 'color' && paint.color && paint.color !== 'FFFFFF') background = `#${paint.color}`
      else if (paint?.kind === 'gradient') background = paint.css
      else if (paint?.kind === 'picture') background = storeAsset({ ...reader, links: new Map() }, relationshipsOf(file, owner).find(link => link.id === paint.id)?.target, 'image')
      break
    }
    const notesPart = relatedPart(file, part, 'notesSlide'), notes = notesPart ? elements(first(notesBodyOf(file, notesPart), 'p:txBody'), 'a:p').map(paragraph => descendants(paragraph, 'a:t').map(textOf).join('')).join('\n').trim() : ''
    const marks = readComments(file, part, () => `c${comments += 1}`), headings = elements_.filter(element => element.kind === 'heading')
    headings.slice(1).forEach(element => { element.kind = 'body' })
    const title = headings[0] ?? guessTitle(elements_, stageHeight)
    if (title && title.kind === 'body') { title.kind = 'heading'; title.text = title.text.replace(/\s*\n\s*/g, ' ') }
    const type = attribute(readPart(file, context.layout), 'type') ?? ''
    return { index, id, layout: LAYOUTS[type] ?? 'content', title: title?.text ?? '', elements: elements_, speakerNotes: notes, ...(behind.length > 0 ? { backdrop: behind } : {}),
      settings: { layout: 'default', unknownLayout: '', footer: '', steps: true, background, ...readTransition(root, drop), ...(attribute(root, 'show') === '0' ? { hidden: true } : {}) }, ...(marks.length > 0 ? { comments: marks } : {}) }
  })
  return { deck: { stageWidth, stageHeight, slides }, ...presentationProperties(file), assets, dropped: [...drops].map(([what, times]) => `${times} ${what}${times === 1 || / (?:kept|shown|that|of)\b|\)$/.test(what) ? '' : 's'}`) }
}
