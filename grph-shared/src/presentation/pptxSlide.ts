import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import { RelationshipList, XML_HEADER } from '../office/officePackage.js'
import { OFFICE_CODE_FONT } from '../office/officeTheme.js'
import {
  bodyPlaceholder, bulletCharacterXml, bulletXml, COLOUR_MAP, emu, fillXml, footerPlaceholder, groupShapeXml, layoutPlaceholders, numberPlaceholder,
  offsetXml, placeholderShapeXml, PRESENTATION_NS, slideNumberParagraph, type Box, type Placeholder, type PlaceholderRole,
} from './pptxLayouts.js'
import { timingXml, transitionXml, type StepTarget, type VideoTarget } from './pptxMotion.js'
import type { InspectedAsset } from './slideAssets.js'
import { isDarkBackground, parseSlideBackground } from './slideBackground.js'
import type { SlideParagraph, SlideRun, SlideTable } from './slideBlocks.js'
import { describeSlideChart, type SlideChart } from './slideChart.js'
import type { SlideElementSpec, SlideShape, SlideSpec } from './slideDeck.js'
import { tableColumnWidths, tableRowHeights } from './slideText.js'

const TABLE_STYLE_ID = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}'
const MEDIA_REL = 'http://schemas.microsoft.com/office/2007/relationships/media'

/** What a slide needs from the package: places to store charts and media, and a way to report what could not be stored. */
export type SlidePackageContext = {
  rels: RelationshipList
  addChart: (chart: SlideChart) => string
  resolveAsset: (source: string, kind: 'image' | 'video', element: SlideElementSpec | null) => { target: string; asset: InspectedAsset } | null
  /** A plain poster for a video that names none. */
  defaultPoster: () => string
  reportBackground: (value: string) => void
}

const rgbFillXml = (color: string): string => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`
const xfrmXml = (element: Box & { rotation?: number }): string => `<a:xfrm${element.rotation ? ` rot="${Math.round(((element.rotation % 360) + 360) % 360 * 60_000)}"` : ''}>${offsetXml(element)}</a:xfrm>`
const ALIGN = { center: 'ctr', right: 'r' } as const, ANCHOR = { top: 't', middle: 'ctr', bottom: 'b' } as const

const runXml = (run: SlideRun, rels: RelationshipList | null, extra = '', color = ''): string => {
  const attributes = `${extra}${run.size ? ` sz="${Math.round(run.size * 100)}"` : ''}${run.underline ? ' u="sng"' : ''}${run.bold ? ' b="1"' : ''}${run.italic ? ' i="1"' : ''}${run.strike ? ' strike="sngStrike"' : ''}${run.script ? ` baseline="${run.script === 'sub' ? -25_000 : 30_000}"` : ''}`
  const link = run.href && rels ? `<a:hlinkClick r:id="${rels.add('hyperlink', run.href, true)}"/>` : ''
  const inner = `${run.color ? rgbFillXml(run.color) : color ? fillXml(color) : ''}${run.code ? `<a:latin typeface="${OFFICE_CODE_FONT}"/><a:cs typeface="${OFFICE_CODE_FONT}"/>` : ''}${link}`
  const properties = `<a:rPr lang="en-US"${attributes} dirty="0"${inner ? `>${inner}</a:rPr>` : '/>'}`
  return run.text.split('\n').map(text => text ? `<a:r>${properties}<a:t>${escapeOfficeXml(text)}</a:t></a:r>` : '').join('<a:br/>')
}

const paragraphXml = (paragraph: SlideParagraph, item: Placeholder, rels: RelationshipList): string => {
  const level = `${paragraph.level > 0 ? ` lvl="${paragraph.level}"` : ''}${paragraph.align ? ` algn="${ALIGN[paragraph.align]}"` : ''}`
  let properties = ''
  if (paragraph.marker === 'number') properties = `<a:pPr${level} marL="${342_900 + 285_750 * paragraph.level}" indent="-342900"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${(paragraph.ordinal ?? 1) > 1 ? ` startAt="${paragraph.ordinal}"` : ''}/></a:pPr>`
  else if (paragraph.marker === 'bullet') properties = item.bullets ? (level ? `<a:pPr${level}/>` : '') : `<a:pPr${level} ${bulletXml(paragraph.level)}>${bulletCharacterXml}</a:pPr>`
  else if (item.bullets) properties = `<a:pPr${level} marL="0" indent="0"><a:buNone/></a:pPr>`
  else if (level) properties = `<a:pPr${level}/>`
  return `<a:p>${properties}${paragraph.runs.map(run => runXml(run, rels)).join('')}</a:p>`
}

/** Cells name fixed theme colours: some viewers skip a table style's text colour, and a dark slide swaps the mapped ones. */
const cellXml = (runs: readonly SlideRun[], align: string, size: number, header: boolean, rels: RelationshipList): string =>
  `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${align}"/>${runs.some(run => run.text) ? runs.map(({ size: _, ...run }) => runXml({ ...run, ...(header ? { bold: true } : {}) }, rels, ` sz="${size * 100}"`, header ? 'lt1' : run.href ? '' : 'dk1')).join('') : `<a:endParaRPr lang="en-US" sz="${size * 100}"/>`}</a:p></a:txBody><a:tcPr anchor="ctr"${header ? `>${fillXml('accent1')}</a:tcPr>` : '/>'}</a:tc>`

const frameXml = (element: Box, id: number, name: string, description: string, placeholder: string, uri: string, content: string): string =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name} ${id - 1}" descr="${escapeOfficeXml(description)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr>${placeholder}</p:nvPr></p:nvGraphicFramePr><p:xfrm>${offsetXml(element)}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/${uri}">${content}</a:graphicData></a:graphic></p:graphicFrame>`

const tableXml = (element: SlideElementSpec, table: SlideTable, id: number, placeholder: string, title: string, rels: RelationshipList): string => {
  const align = table.columns.map((_, index) => table.alignments[index] === 'right' ? 'r' : table.alignments[index] === 'center' ? 'ctr' : 'l')
  const minimum = tableRowHeights(table, element.width, element.fontSize)
  const spare = Math.max(0, element.height - minimum.reduce((sum, height) => sum + height, 0)) / minimum.length
  const heights = minimum.map(height => Math.min(Math.max(height, 40), height + spare))
  const grid = tableColumnWidths(table, element.width).map(width => `<a:gridCol w="${emu(width)}"/>`).join('')
  const rows = [table.columns, ...table.rows].map((row, index) =>
    `<a:tr h="${emu(heights[index] || 26)}">${row.map((cell, column) => cellXml(table.runs?.[index]?.[column] ?? [{ text: cell }], align[column] || 'l', element.fontSize, index === 0, rels)).join('')}</a:tr>`).join('')
  const box = { ...element, height: heights.reduce((sum, height) => sum + height, 0) }
  return frameXml(box, id, 'Table', `Table: ${title}`, placeholder, 'table', `<a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>${TABLE_STYLE_ID}</a:tableStyleId></a:tblPr><a:tblGrid>${grid}</a:tblGrid>${rows}</a:tbl>`)
}

const metricXml = (element: SlideElementSpec, id: number): string => {
  const [label = '', ...value] = element.text.split('\n')
  const paragraph = (text: string, size: number, color: string, bold: number): string =>
    `<a:p><a:r><a:rPr lang="en-US" sz="${size}" b="${bold}" dirty="0">${fillXml(color)}</a:rPr><a:t>${escapeOfficeXml(text)}</a:t></a:r></a:p>`
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Metric ${id - 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${offsetXml(element)}</a:xfrm><a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 6000"/></a:avLst></a:prstGeom>${fillXml('lt2')}<a:ln w="12700">${fillXml('accent1')}</a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="152400" tIns="76200" rIns="152400" bIns="76200" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraph(label, 1400, 'dk2', 0)}${paragraph(value.join(' '), 2400, 'accent1', 1)}</p:txBody></p:sp>`
}

/** Fit the media inside its box at its own proportions, honouring an authored size that fits. */
const fitBox = (box: Box, natural: { width: number; height: number }, wanted?: { width: number | null; height: number | null }): Box => {
  const ratio = wanted?.width && wanted.height ? wanted.width / wanted.height : natural.width / natural.height
  const limitWidth = Math.min(box.width, wanted?.width ?? (wanted?.height ? wanted.height * ratio : box.width))
  const width = Math.min(limitWidth, box.height * ratio), height = width / ratio
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height }
}

/** A drawn shape with its own colours. Its words are centred unless a paragraph says otherwise. */
const shapeXml = (element: SlideElementSpec, shape: SlideShape, id: number, paragraphs: string): string => {
  const line = shape.line ? `<a:ln w="12700">${rgbFillXml(shape.line)}</a:ln>` : '<a:ln><a:noFill/></a:ln>'
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id - 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml(element)}<a:prstGeom prst="${escapeOfficeXml(shape.preset)}"><a:avLst/></a:prstGeom>${shape.fill ? rgbFillXml(shape.fill) : '<a:noFill/>'}${line}</p:spPr><p:txBody><a:bodyPr wrap="square" anchor="${ANCHOR[element.anchor ?? 'middle']}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</p:txBody></p:sp>`
}

const missingXml = (element: SlideElementSpec, id: number, label: string): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Missing media ${id - 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${offsetXml(element)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fillXml('lt2')}<a:ln w="12700">${fillXml('dk2')}<a:prstDash val="dash"/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1400" dirty="0">${fillXml('dk2')}</a:rPr><a:t>${escapeOfficeXml(label)}</a:t></a:r></a:p></p:txBody></p:sp>`

const pictureXml = (id: number, name: string, description: string, blip: string, box: Box & { rotation?: number }, placeholder: string, video?: { link: string; embed: string }, crop?: readonly number[]): string => {
  const source = crop ? `<a:srcRect ${['l', 't', 'r', 'b'].map((side, at) => crop[at] ? `${side}="${Math.round(crop[at]! * 100_000)}"` : '').filter(Boolean).join(' ')}/>` : ''
  const action = video ? '><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr>' : '/>'
  const media = video ? `<a:videoFile r:link="${video.link}"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="${video.embed}"/></p:ext></p:extLst>` : ''
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name} ${id - 1}" descr="${escapeOfficeXml(description)}"${action}<p:cNvPicPr><a:picLocks${placeholder ? ' noGrp="1"' : ''} noChangeAspect="1"/></p:cNvPicPr><p:nvPr>${placeholder}${media}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="${blip}"/>${source}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
}

const backgroundXml = (value: string, context: SlidePackageContext): { xml: string; dark: boolean } => {
  if (!value) return { xml: '', dark: false }
  const background = parseSlideBackground(value)
  const wrap = (fill: string): string => `<p:bg><p:bgPr>${fill}<a:effectLst/></p:bgPr></p:bg>`
  if (background?.kind === 'solid') return { xml: wrap(`<a:solidFill><a:srgbClr val="${background.color}"/></a:solidFill>`), dark: isDarkBackground(background) }
  if (background?.kind === 'gradient') {
    const stops = background.stops.map(stop => `<a:gs pos="${Math.round(stop.at * 1_000)}"><a:srgbClr val="${stop.color}"/></a:gs>`).join('')
    // CSS counts angles clockwise from "to top"; the file format counts from "to right".
    return { xml: wrap(`<a:gradFill rotWithShape="1"><a:gsLst>${stops}</a:gsLst><a:lin ang="${Math.round(((background.angle + 270) % 360) * 60_000)}" scaled="0"/></a:gradFill>`), dark: isDarkBackground(background) }
  }
  const stored = background ? context.resolveAsset(background.src, 'image', null) : null
  if (stored) return { xml: wrap(`<a:blipFill><a:blip r:embed="${context.rels.add('image', stored.target)}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`), dark: false }
  if (!background) context.reportBackground(value)
  return { xml: '', dark: false }
}

const roleOf = (element: SlideElementSpec, layout: SlideSpec['layout']): PlaceholderRole | null => {
  if (element.kind === 'metric') return null
  if (element.kind === 'heading' || element.kind === 'note') return element.kind
  if (element.kind === 'body') return element.id.endsWith('-body-right') ? 'body-right' : 'body'
  if (layout === 'table-spotlight') return element.kind === 'table' ? 'table' : null
  return layout === 'two-column' && element.x >= 480 ? 'body-right' : 'body'
}
const sameBox = (a: Box, b: Box): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

export const buildPresentationSlideXml = (slide: SlideSpec, stamp: string, context: SlidePackageContext): string => {
  const placeholders = layoutPlaceholders(slide.layout), used = new Set<PlaceholderRole>(), { rels } = context
  // Text claims its placeholder first, so a picture never takes the slot its caption needs.
  for (const element of slide.elements) if (element.kind === 'body') used.add(roleOf(element, slide.layout)!)
  const claimed = new Set<PlaceholderRole>()
  const steps: StepTarget[] = [], videos: VideoTarget[] = []
  let id = 1
  const shapes = [...(slide.backdrop ?? []), ...slide.elements].map(element => {
    id += 1
    const role = roleOf(element, slide.layout), isText = element.kind === 'body' || element.kind === 'heading' || element.kind === 'note'
    const item = role && !claimed.has(role) && (isText || !used.has(role)) ? placeholders.find(candidate => candidate.role === role) : undefined
    if (item) claimed.add(item.role)
    const ph = item ? `<p:ph ${item.ph}/>` : ''
    if (element.step) steps.push({ step: element.step, shapeId: id, ...(element.effect ? { effect: element.effect } : {}), ...(element.kind === 'chart' ? { chart: true } : element.kind === 'image' || element.kind === 'video' || element.kind === 'table' ? { picture: true } : {}) })
    if (element.kind === 'metric') return metricXml(element, id)
    if (element.table) return tableXml(element, element.table, id, ph, slide.title, rels)
    if (element.chart) return frameXml(element, id, 'Chart', describeSlideChart(element.chart), ph, 'chart', `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rels.add('chart', context.addChart(element.chart))}"/>`)
    if (element.image) {
      const stored = context.resolveAsset(element.image.src, 'image', element)
      if (!stored) return missingXml(element, id, element.image.alt || `Picture not included: ${element.image.src.slice(0, 120)}`)
      return pictureXml(id, 'Picture', element.image.alt, rels.add('image', stored.target), element.image.crop ? element : { ...fitBox(element, stored.asset, element.image), rotation: element.rotation }, ph, undefined, element.image.crop)
    }
    if (element.video) {
      const stored = context.resolveAsset(element.video.src, 'video', element)
      if (!stored) return missingXml(element, id, element.video.title || `Video not included: ${element.video.src.slice(0, 120)}`)
      const poster = element.video.poster ? context.resolveAsset(element.video.poster, 'image', element) : null
      videos.push({ shapeId: id, autoplay: element.video.autoplay, loop: element.video.loop, muted: element.video.muted })
      return pictureXml(id, 'Video', element.video.title || 'Video', rels.add('image', poster?.target ?? context.defaultPoster()), fitBox(element, poster?.asset ?? stored.asset), ph,
        { link: rels.add('video', stored.target), embed: rels.add(MEDIA_REL, stored.target) })
    }
    const target = item ?? bodyPlaceholder
    const paragraphs: SlideParagraph[] = element.paragraphs ?? element.text.split('\n').map(line => ({ runs: [{ text: line }], marker: '', level: 0, step: 0 }))
    paragraphs.forEach((paragraph, index) => { if (paragraph.step) steps.push({ step: paragraph.step, shapeId: id, paragraph: index, ...(paragraph.effect ? { effect: paragraph.effect } : {}) }) })
    if (element.shape) return shapeXml(element, element.shape, id, paragraphs.map(paragraph => paragraphXml(paragraph, { ...bodyPlaceholder, bullets: false }, rels)).join(''))
    return placeholderShapeXml(target, id, { box: item && sameBox(item, element) ? null : element, ...(element.anchor ? { bodyProperties: `<a:bodyPr anchor="${ANCHOR[element.anchor]}"/>` } : {}), paragraphs: paragraphs.map(paragraph => paragraphXml(paragraph, target, rels)).join('') })
  })
  const footer = [stamp, slide.settings?.footer ?? ''].filter(Boolean).join(' · ')
  if (footer) shapes.push(placeholderShapeXml(footerPlaceholder, id += 1, { box: null, paragraphs: `<a:p>${runXml({ text: footer }, null)}</a:p>` }))
  shapes.push(placeholderShapeXml(numberPlaceholder, id += 1, { box: null, paragraphs: slideNumberParagraph(String(slide.index + 1)) }))
  const background = backgroundXml(slide.settings?.background ?? '', context)
  const colours = background.dark
    ? `<a:overrideClrMapping ${COLOUR_MAP.replace('bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"', 'bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2"')}/>` : '<a:masterClrMapping/>'
  return `${XML_HEADER}<p:sld ${PRESENTATION_NS}${slide.settings?.hidden ? ' show="0"' : ''}><p:cSld name="${escapeOfficeXml(slide.title || `Slide ${slide.index + 1}`)}">${background.xml}<p:spTree>${groupShapeXml}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr>${colours}</p:clrMapOvr>${transitionXml(slide.settings?.transition ?? 'none', slide.settings?.advance)}${timingXml(steps, videos)}</p:sld>`
}
