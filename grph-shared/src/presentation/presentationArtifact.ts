import { zlibSync } from 'fflate'

import { escapeOfficeXml, FIXED_OFFICE_TIMESTAMP, MARKDOWN_PRESENTATION_MIME_TYPE } from '../office/markdownOfficeModel.js'
import { contentTypesXml, RelationshipList, XML_HEADER, zipOfficePackage, type PackageParts } from '../office/officePackage.js'
import { officeThemeXml } from '../office/officeTheme.js'
import { buildChartWorkbook, buildChartXml } from './pptxChart.js'
import {
  buildPresentationLayoutXml, buildPresentationNotesXml, emu, PRESENTATION_LAYOUTS, PRESENTATION_NS, presentationLayoutNumber, presentationMasterXml, presentationNotesMasterXml,
} from './pptxLayouts.js'
import { buildPresentationSlideXml, type SlidePackageContext } from './pptxSlide.js'
import { ASSET_LIMITS, extractInlineAssets, inspectAsset, type InspectedAsset, type SlideAssets } from './slideAssets.js'
import { buildSlideDeckSpec, DECK_LIMITS, type SlideDeckSpec, type SlideFinding, type SlideSpec } from './slideDeck.js'
import { lintSlideDeck } from './slideLint.js'
import type { SlideComment } from './slideSource.js'

export type PresentationDeckInput = {
  deck: SlideDeckSpec
  title?: string
  /** Bytes for local pictures and videos, keyed by the address used in the Markdown. Nothing is downloaded. */
  assets?: SlideAssets
  /** Write open review comments into the file. Off by default, because a shared deck should not carry them. */
  includeComments?: boolean
}
export type PresentationArtifactInput = Omit<PresentationDeckInput, 'deck'> & { markdown: string; variables?: Record<string, string | number> }
export type PresentationArtifact = {
  bytes: Uint8Array<ArrayBuffer>
  mimeType: typeof MARKDOWN_PRESENTATION_MIME_TYPE
  title: string
  /** The layout model the file was built from; `renderSlideDeckSvg` previews it. */
  deck: SlideDeckSpec
  slides: SlideSpec[]
  /** The picture and video bytes it was built with, for the preview. */
  assets: SlideAssets
  /** Layout estimates plus everything the file could not carry; empty when nothing was found. */
  findings: SlideFinding[]
}

const PRESENTATION_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml'
const CONTENT_TYPES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^ppt\/presentation\.xml$/, `${PRESENTATION_TYPE}.presentation.main+xml`],
  [/^ppt\/slideMasters\//, `${PRESENTATION_TYPE}.slideMaster+xml`],
  [/^ppt\/slideLayouts\//, `${PRESENTATION_TYPE}.slideLayout+xml`],
  [/^ppt\/slides\//, `${PRESENTATION_TYPE}.slide+xml`],
  [/^ppt\/notesMasters\//, `${PRESENTATION_TYPE}.notesMaster+xml`],
  [/^ppt\/notesSlides\//, `${PRESENTATION_TYPE}.notesSlide+xml`],
  [/^ppt\/comments\//, `${PRESENTATION_TYPE}.comments+xml`],
  [/^ppt\/commentAuthors\.xml$/, `${PRESENTATION_TYPE}.commentAuthors+xml`],
  [/^ppt\/charts\//, 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'],
  [/^ppt\/theme\//, 'application/vnd.openxmlformats-officedocument.theme+xml'],
  [/^ppt\/presProps\.xml$/, `${PRESENTATION_TYPE}.presProps+xml`],
  [/^ppt\/viewProps\.xml$/, `${PRESENTATION_TYPE}.viewProps+xml`],
  [/^ppt\/tableStyles\.xml$/, `${PRESENTATION_TYPE}.tableStyles+xml`],
  [/^docProps\/core\.xml$/, 'application/vnd.openxmlformats-package.core-properties+xml'],
  [/^docProps\/app\.xml$/, 'application/vnd.openxmlformats-officedocument.extended-properties+xml'],
]
const EXTENSION_TYPES = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', mp4: 'video/mp4', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}
/** A 16:9 dark picture, for videos without a poster. */
const plainPoster = (): Uint8Array => {
  const chunk = (type: string, data: Uint8Array): number[] => {
    const body = Uint8Array.from([...type].map(character => character.charCodeAt(0)).concat(...data))
    const word = (value: number): number[] => [value >>> 24 & 255, value >>> 16 & 255, value >>> 8 & 255, value & 255]
    return [...word(data.length), ...body, ...word(crc32(body))]
  }
  const rows = new Uint8Array(9 * (1 + 16 * 3)).fill(0x33)
  for (let row = 0; row < 9; row += 1) rows[row * 49] = 0
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', Uint8Array.from([0, 0, 0, 16, 0, 0, 0, 9, 8, 2, 0, 0, 0])), ...chunk('IDAT', zlibSync(rows)), ...chunk('IEND', new Uint8Array())])
}

const appPropertiesXml = (slides: readonly SlideSpec[], clips: number): string => {
  const titles = slides.map((slide, index) => `<vt:lpstr>${escapeOfficeXml(slide.title || `Slide ${index + 1}`)}</vt:lpstr>`).join('')
  const notes = slides.filter(slide => slide.speakerNotes).length, hidden = slides.filter(slide => slide.settings?.hidden).length
  return `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>agentic-graph</Application><PresentationFormat>Widescreen</PresentationFormat><Slides>${slides.length}</Slides><Notes>${notes}</Notes><HiddenSlides>${hidden}</HiddenSlides><MMClips>${clips}</MMClips><ScaleCrop>false</ScaleCrop><HeadingPairs><vt:vector size="4" baseType="variant"><vt:variant><vt:lpstr>Theme</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant><vt:variant><vt:lpstr>Slide Titles</vt:lpstr></vt:variant><vt:variant><vt:i4>${slides.length}</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="${slides.length + 1}" baseType="lpstr"><vt:lpstr>agentic-graph</vt:lpstr>${titles}</vt:vector></TitlesOfParts><Company></Company><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>1.0000</AppVersion></Properties>`
}
const corePropertiesXml = (title: string): string =>
  `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeOfficeXml(title)}</dc:title><dc:creator>agentic-graph</dc:creator><cp:lastModifiedBy>agentic-graph</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${FIXED_OFFICE_TIMESTAMP}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${FIXED_OFFICE_TIMESTAMP}</dcterms:modified></cp:coreProperties>`

/** One stage pixel is one point. PowerPoint accepts pages from 1 to 56 inches. */
const sheet = (pixels: number): number => Math.min(51_206_400, Math.max(914_400, emu(pixels)))

type CommentAuthor = { id: number; name: string; count: number }
/** The stated time, or the fixed one that keeps equal input byte for byte equal. */
const commentTime = (comment: SlideComment): string => {
  const time = comment.date ? new Date(/T[\d:.]+$/.test(comment.date) ? `${comment.date}Z` : comment.date) : null
  return (time && !Number.isNaN(time.getTime()) ? time.toISOString().replace(/\.\d+Z$/, 'Z') : FIXED_OFFICE_TIMESTAMP).replace('Z', '.000')
}
const authorOf = (comment: SlideComment): string => !comment.author || /^todo$/i.test(comment.author) ? 'Reviewer' : comment.author

/** Assemble every part of the file from a layout model. */
const assemble = (deck: SlideDeckSpec, title: string, assets: SlideAssets, includeComments: boolean, findings: SlideFinding[]): PackageParts => {
  const parts: PackageParts = {}, media = new Map<string, { target: string; asset: InspectedAsset } | null>()
  const root = new RelationshipList(), presentation = new RelationshipList(), master = new RelationshipList()
  const authors = new Map<string, CommentAuthor>()
  let storedBytes = 0, charts = 0, images = 0, videos = 0
  const store = (bytes: Uint8Array, asset: InspectedAsset): string => {
    const name = `${asset.kind === 'video' ? `media${videos += 1}` : `image${images += 1}`}.${asset.extension}`
    parts[`ppt/media/${name}`] = bytes
    storedBytes += bytes.length
    return `../media/${name}`
  }
  let poster = ''
  root.add('officeDocument', 'ppt/presentation.xml')
  root.add('http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')
  root.add('extended-properties', 'docProps/app.xml')
  presentation.add('slideMaster', 'slideMasters/slideMaster1.xml')
  PRESENTATION_LAYOUTS.forEach(([kind], index) => {
    const layout = new RelationshipList()
    layout.add('slideMaster', '../slideMasters/slideMaster1.xml')
    master.add('slideLayout', `../slideLayouts/slideLayout${index + 1}.xml`)
    parts[`ppt/slideLayouts/slideLayout${index + 1}.xml`] = buildPresentationLayoutXml(kind)
    parts[`ppt/slideLayouts/_rels/slideLayout${index + 1}.xml.rels`] = layout.toXml()
  })
  master.add('theme', '../theme/theme1.xml')

  const slideIds = deck.slides.map((slide, index) => {
    const number = index + 1, rels = new RelationshipList()
    const report = (code: SlideFinding['code'], message: string, elementId?: string): void => {
      if (!findings.some(finding => finding.code === code && finding.message === message && finding.slideIndex === index)) findings.push({ slideIndex: index, slideId: slide.id, ...(elementId ? { elementId } : {}), code, message })
    }
    rels.add('slideLayout', `../slideLayouts/slideLayout${presentationLayoutNumber(slide.layout)}.xml`)
    const context: SlidePackageContext = {
      rels,
      addChart: chart => {
        const chartRels = new RelationshipList(), workbook = `Microsoft_Excel_Sheet${charts += 1}.xlsx`
        parts[`ppt/embeddings/${workbook}`] = buildChartWorkbook(chart)
        parts[`ppt/charts/chart${charts}.xml`] = buildChartXml(chart, chartRels.add('package', `../embeddings/${workbook}`))
        parts[`ppt/charts/_rels/chart${charts}.xml.rels`] = chartRels.toXml()
        return `../charts/chart${charts}.xml`
      },
      resolveAsset: (source, kind, element) => {
        const name = source.startsWith('asset:') ? `an inline ${kind}` : `"${source.slice(0, 120)}"`
        if (!media.has(source)) {
          const bytes = Object.prototype.hasOwnProperty.call(assets, source) ? assets[source]! : null
          const asset = bytes ? inspectAsset(bytes) : null
          const fits = bytes && bytes.length <= ASSET_LIMITS.bytesPerFile && storedBytes + bytes.length <= ASSET_LIMITS.totalBytes && media.size < ASSET_LIMITS.files
          media.set(source, bytes && asset && fits ? { target: store(bytes, asset), asset } : null)
        }
        const stored = media.get(source) ?? null
        if (stored && stored.asset.kind === kind) return stored
        if (!Object.prototype.hasOwnProperty.call(assets, source)) report('missing_asset', `The file for ${name} was not supplied, so the slide shows its description instead.`, element?.id)
        else report('unsupported_asset', `${name} is not a ${kind === 'image' ? 'PNG, JPEG or GIF picture' : 'MP4 video'} within the size limits, so the slide shows its description instead.`, element?.id)
        return null
      },
      defaultPoster: () => poster ||= store(plainPoster(), { kind: 'image', extension: 'png', mimeType: 'image/png', width: 16, height: 9 }),
      reportBackground: value => report('background_not_exported', `Background "${value.slice(0, 80)}" is not a colour, linear gradient or picture file, so the theme background is used. Put quotes around values that contain #.`),
    }
    parts[`ppt/slides/slide${number}.xml`] = buildPresentationSlideXml(slide, deck.stamp ?? '', context)
    if (slide.speakerNotes) {
      const notes = new RelationshipList()
      notes.add('notesMaster', '../notesMasters/notesMaster1.xml')
      notes.add('slide', `../slides/slide${number}.xml`)
      rels.add('notesSlide', `../notesSlides/notesSlide${number}.xml`)
      parts[`ppt/notesSlides/notesSlide${number}.xml`] = buildPresentationNotesXml(slide.speakerNotes)
      parts[`ppt/notesSlides/_rels/notesSlide${number}.xml.rels`] = notes.toXml()
    }
    const open = (slide.comments ?? []).filter(comment => !comment.resolved && comment.text)
    if (open.length > 0 && !includeComments) report('comments_left_out', `${open.length} open review comment${open.length === 1 ? ' was' : 's were'} left out of the file. Ask for comments to include them.`)
    if (open.length > 0 && includeComments) {
      const items = open.map((comment, at) => {
        const name = authorOf(comment), author = authors.get(name) ?? { id: authors.size, name, count: 0 }
        author.count += 1
        authors.set(name, author)
        return `<p:cm authorId="${author.id}" dt="${commentTime(comment)}" idx="${author.count}"><p:pos x="${10 + at * 24}" y="10"/><p:text>${escapeOfficeXml(comment.text)}</p:text></p:cm>`
      }).join('')
      rels.add('comments', `../comments/comment${number}.xml`)
      parts[`ppt/comments/comment${number}.xml`] = `${XML_HEADER}<p:cmLst ${PRESENTATION_NS}>${items}</p:cmLst>`
    }
    parts[`ppt/slides/_rels/slide${number}.xml.rels`] = rels.toXml()
    return `<p:sldId id="${256 + index}" r:id="${presentation.add('slide', `slides/slide${number}.xml`)}"/>`
  }).join('')

  for (const name of ['presProps', 'viewProps', 'tableStyles']) presentation.add(name, `${name}.xml`)
  let notesMaster = ''
  if (deck.slides.some(slide => slide.speakerNotes)) {
    const rels = new RelationshipList()
    rels.add('theme', '../theme/theme2.xml')
    notesMaster = `<p:notesMasterIdLst><p:notesMasterId r:id="${presentation.add('notesMaster', 'notesMasters/notesMaster1.xml')}"/></p:notesMasterIdLst>`
    parts['ppt/notesMasters/notesMaster1.xml'] = presentationNotesMasterXml
    parts['ppt/notesMasters/_rels/notesMaster1.xml.rels'] = rels.toXml()
    parts['ppt/theme/theme2.xml'] = officeThemeXml
  }
  if (authors.size > 0) {
    presentation.add('commentAuthors', 'commentAuthors.xml')
    parts['ppt/commentAuthors.xml'] = `${XML_HEADER}<p:cmAuthorLst ${PRESENTATION_NS}>${[...authors.values()].map(author =>
      `<p:cmAuthor id="${author.id}" name="${escapeOfficeXml(author.name)}" initials="${escapeOfficeXml(author.name.split(/\s+/).map(word => [...word][0] ?? '').join('').slice(0, 4).toUpperCase())}" lastIdx="${author.count}" clrIdx="${author.id}"/>`).join('')}</p:cmAuthorLst>`
  }
  Object.assign(parts, {
    '_rels/.rels': root.toXml(),
    'docProps/app.xml': appPropertiesXml(deck.slides, videos),
    'docProps/core.xml': corePropertiesXml(title),
    'ppt/presentation.xml': `${XML_HEADER}<p:presentation ${PRESENTATION_NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${notesMaster}<p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${sheet(deck.stageWidth)}" cy="${sheet(deck.stageHeight)}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': presentation.toXml(),
    'ppt/slideMasters/slideMaster1.xml': presentationMasterXml,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': master.toXml(),
    'ppt/theme/theme1.xml': officeThemeXml,
    'ppt/presProps.xml': `${XML_HEADER}<p:presentationPr ${PRESENTATION_NS}/>`,
    'ppt/viewProps.xml': `${XML_HEADER}<p:viewPr ${PRESENTATION_NS} lastView="sldView"><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="72008" cy="72008"/></p:viewPr>`,
    'ppt/tableStyles.xml': `${XML_HEADER}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
  })
  return { '[Content_Types].xml': contentTypesXml(Object.keys(parts), CONTENT_TYPES, EXTENSION_TYPES), ...parts }
}

/** Build a deterministic, branded, editable PowerPoint file from a layout model, for owners that place slide elements themselves. */
export const buildPresentationArtifactFromDeck = (input: PresentationDeckInput): PresentationArtifact => {
  const { deck } = input
  if (deck.slides.every(slide => slide.elements.length === 0 && !slide.speakerNotes)) throw new Error('A presentation must contain one or more bounded slides.')
  if (deck.slides.length > DECK_LIMITS.slides) throw new Error(`A presentation is limited to ${DECK_LIMITS.slides} slides; this one has ${deck.slides.length}.`)
  const title = String(input.title || deck.slides[0]?.title || 'Presentation').trim().slice(0, 240) || 'Presentation'
  const findings = lintSlideDeck(deck).findings
  const bytes = zipOfficePackage(assemble(deck, title, input.assets ?? {}, input.includeComments ?? false, findings))
  return { bytes, mimeType: MARKDOWN_PRESENTATION_MIME_TYPE, title, deck, slides: deck.slides, assets: input.assets ?? {}, findings }
}

/** Build the same file from Markdown slides. */
export const buildPresentationArtifactFromMarkdown = ({ markdown: source, variables, ...input }: PresentationArtifactInput): PresentationArtifact => {
  const { markdown, assets } = extractInlineAssets(String(source ?? ''))
  return buildPresentationArtifactFromDeck({ ...input, deck: buildSlideDeckSpec(markdown, variables ? { variables } : {}), assets: { ...input.assets, ...assets } })
}
