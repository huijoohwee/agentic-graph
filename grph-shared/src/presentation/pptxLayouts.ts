import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import { XML_HEADER } from '../office/officePackage.js'
import type { SlideLayoutKind } from './slideDeck.js'

/** The layout model's 960x540 stage maps to a 13.333in slide, so one stage pixel is one point. */
const EMU_PER_PIXEL = 12_700
export const PRESENTATION_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
export const COLOUR_MAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'
const SLIDE_NUMBER_FIELD_ID = '{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}'

export type Box = { x: number; y: number; width: number; height: number }
export type PlaceholderRole = 'heading' | 'body' | 'body-right' | 'note' | 'table' | 'footer' | 'number'
export type Placeholder = Box & {
  role: PlaceholderRole
  ph: string
  name: string
  prompt: string
  size: number
  color?: 'tx1' | 'tx2'
  bold?: boolean
  bullets?: boolean
  anchor?: 't' | 'ctr' | 'b'
  align?: 'l' | 'ctr' | 'r'
}

export const groupShapeXml = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
export const emu = (pixels: number): number => Math.round(pixels * EMU_PER_PIXEL)
export const offsetXml = (box: Box): string => `<a:off x="${emu(box.x)}" y="${emu(box.y)}"/><a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/>`
export const fillXml = (color: string): string => `<a:solidFill><a:schemeClr val="${color}"/></a:solidFill>`

const heading: Placeholder = { role: 'heading', ph: 'type="title"', name: 'Title', prompt: 'Claim in one sentence', x: 56, y: 36, width: 848, height: 84, size: 30, bold: true, anchor: 'ctr' }
export const bodyPlaceholder: Placeholder = { role: 'body', ph: 'idx="1"', name: 'Content', prompt: 'Supporting points', x: 56, y: 132, width: 848, height: 288, size: 18, bullets: true, anchor: 't' }
const note: Placeholder = { role: 'note', ph: 'type="body" sz="quarter" idx="13"', name: 'Evidence label', prompt: 'Evidence label or source', x: 56, y: 436, width: 848, height: 64, size: 15, color: 'tx2', anchor: 't' }
export const footerPlaceholder: Placeholder = { role: 'footer', ph: 'type="ftr" sz="quarter" idx="11"', name: 'Footer', prompt: '', x: 56, y: 508, width: 748, height: 22, size: 12, color: 'tx2', anchor: 'ctr' }
export const numberPlaceholder: Placeholder = { role: 'number', ph: 'type="sldNum" sz="quarter" idx="12"', name: 'Slide Number', prompt: '', x: 820, y: 508, width: 84, height: 22, size: 12, color: 'tx2', anchor: 'ctr', align: 'r' }
const shared = [footerPlaceholder, numberPlaceholder]
const half = { ...bodyPlaceholder, ph: 'sz="half" idx="1"', width: 408, size: 17 }

type SlideLayout = { name: string; type: string; placeholders: Placeholder[] }

/** Layout order is the part number: slideLayout1.xml is the title layout. */
export const PRESENTATION_LAYOUTS: ReadonlyArray<readonly [SlideLayoutKind, SlideLayout]> = [
  ['title', { name: 'Title Slide', type: ' type="title"', placeholders: [
    { ...heading, ph: 'type="ctrTitle"', x: 72, y: 148, width: 816, height: 112, size: 40, anchor: 'b' },
    { ...bodyPlaceholder, ph: 'type="subTitle" idx="1"', name: 'Subtitle', prompt: 'Audience and decision sought', x: 72, y: 276, width: 816, height: 120, size: 22, bullets: false, color: 'tx2' },
    { ...note, x: 72, y: 412, width: 816, height: 68 },
    ...shared,
  ] }],
  ['content', { name: 'Title and Content', type: ' type="obj"', placeholders: [heading, bodyPlaceholder, note, ...shared] }],
  ['two-column', { name: 'Two Content', type: ' type="twoObj"', placeholders: [
    heading, half, { ...half, role: 'body-right', ph: 'sz="half" idx="2"', name: 'Content Right', x: 496 }, note, ...shared,
  ] }],
  ['table-spotlight', { name: 'Title and Table', type: ' type="tbl"', placeholders: [
    heading,
    { ...bodyPlaceholder, role: 'table', ph: 'type="tbl" idx="14"', name: 'Table', prompt: 'Table', height: 180, size: 15, bullets: false },
    { ...bodyPlaceholder, y: 328, height: 92, size: 16 },
    note,
    ...shared,
  ] }],
  ['metrics-grid', { name: 'Title and Metrics', type: ' userDrawn="1"', placeholders: [heading, note, ...shared] }],
  ['section', { name: 'Section Header', type: ' type="secHead"', placeholders: [
    { ...heading, y: 148, height: 112, size: 36, anchor: 'b', align: 'ctr' },
    { ...bodyPlaceholder, ph: 'type="body" idx="1"', y: 276, height: 144, size: 20, bullets: false, color: 'tx2', align: 'ctr' },
    note,
    ...shared,
  ] }],
]

export const presentationLayoutNumber = (kind: SlideLayoutKind): number => PRESENTATION_LAYOUTS.findIndex(([layout]) => layout === kind) + 1
export const layoutPlaceholders = (kind: SlideLayoutKind): Placeholder[] => PRESENTATION_LAYOUTS[presentationLayoutNumber(kind) - 1]![1].placeholders

const indentOf = (level: number): string => `marL="${285_750 * (level + 1)}" indent="-285750"`
export const bulletXml = (level = 0): string => indentOf(level)
export const bulletCharacterXml = '<a:buFont typeface="Arial"/><a:buChar char="•"/>'

const listStyleXml = (item: Placeholder): string =>
  `<a:lstStyle><a:lvl1pPr ${item.bullets ? indentOf(0) : 'marL="0" indent="0"'} algn="${item.align ?? 'l'}">${item.bullets ? bulletCharacterXml : '<a:buNone/>'}<a:defRPr sz="${item.size * 100}" b="${item.bold ? 1 : 0}">${fillXml(item.color ?? 'tx1')}</a:defRPr></a:lvl1pPr></a:lstStyle>`

export const placeholderShapeXml = (
  item: Placeholder,
  id: number,
  { box, bodyProperties = '<a:bodyPr/>', listStyle = '<a:lstStyle/>', paragraphs }: { box: Box | null; bodyProperties?: string; listStyle?: string; paragraphs: string },
): string => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${item.name} ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${item.ph}/></p:nvPr></p:nvSpPr><p:spPr>${box ? `<a:xfrm>${offsetXml(box)}</a:xfrm>` : ''}</p:spPr><p:txBody>${bodyProperties}${listStyle}${paragraphs}</p:txBody></p:sp>`

export const slideNumberParagraph = (value: string): string =>
  `<a:p><a:fld id="${SLIDE_NUMBER_FIELD_ID}" type="slidenum"><a:rPr lang="en-US"/><a:t>${value}</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p>`

const templatePlaceholderXml = (item: Placeholder, id: number): string => placeholderShapeXml(item, id, {
  box: item,
  bodyProperties: `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="${item.anchor ?? 't'}"><a:normAutofit/></a:bodyPr>`,
  listStyle: listStyleXml(item),
  paragraphs: item.role === 'number'
    ? slideNumberParagraph('‹#›')
    : `<a:p>${item.prompt ? `<a:r><a:rPr lang="en-US"/><a:t>${escapeOfficeXml(item.prompt)}</a:t></a:r>` : ''}<a:endParaRPr lang="en-US"/></a:p>`,
})

const accentBarXml = (id: number, box: Box): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Accent bar"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr><a:xfrm>${offsetXml(box)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fillXml('accent1')}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`

const bodyLevels = [18, 16, 15, 14, 14].map((size, level) =>
  `<a:lvl${level + 1}pPr ${indentOf(level)} algn="l"><a:spcBef><a:spcPts val="${level === 0 ? 600 : 300}"/></a:spcBef>${bulletCharacterXml}<a:defRPr sz="${size * 100}" kern="1200">${fillXml('tx1')}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${level + 1}pPr>`).join('')

/** Layout ids share one number space with the master id, 2147483648, and must stay above it. */
export const presentationMasterXml = `${XML_HEADER}<p:sldMaster ${PRESENTATION_NS}><p:cSld name="agentic-graph Master"><p:bg><p:bgPr>${fillXml('bg1')}<a:effectLst/></p:bgPr></p:bg><p:spTree>${groupShapeXml}${accentBarXml(2, { x: 0, y: 0, width: 960, height: 8 })}${[heading, { ...bodyPlaceholder, ph: 'type="body" idx="1"' }, footerPlaceholder, numberPlaceholder].map((item, index) => templatePlaceholderXml(item, index + 3)).join('')}</p:spTree></p:cSld><p:clrMap ${COLOUR_MAP}/><p:sldLayoutIdLst>${PRESENTATION_LAYOUTS.map((_, index) => `<p:sldLayoutId id="${2_147_483_649 + index}" r:id="rId${index + 1}"/>`).join('')}</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:buNone/><a:defRPr sz="3000" b="1" kern="1200">${fillXml('tx1')}<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${bodyLevels}</p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:otherStyle></p:txStyles></p:sldMaster>`

export const buildPresentationLayoutXml = (kind: SlideLayoutKind): string => {
  const layout = PRESENTATION_LAYOUTS[presentationLayoutNumber(kind) - 1]![1]
  const cover = kind === 'title'
  const bar = cover ? accentBarXml(2, { x: 0, y: 0, width: 24, height: 540 }) : ''
  const shapes = layout.placeholders.map((item, index) => templatePlaceholderXml(item, index + (cover ? 3 : 2))).join('')
  return `${XML_HEADER}<p:sldLayout ${PRESENTATION_NS}${layout.type} preserve="1"${cover ? ' showMasterSp="0"' : ''}><p:cSld name="${layout.name}"><p:spTree>${groupShapeXml}${bar}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
}

const notesImage = (id: number, box: Box | null): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Slide Image ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr>${box ? `<a:xfrm>${offsetXml(box)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` : ''}</p:spPr></p:sp>`
const notesBody: Placeholder = { role: 'body', ph: 'type="body" idx="1"', name: 'Notes', prompt: '', x: 54, y: 346, width: 432, height: 324, size: 12 }

export const presentationNotesMasterXml = `${XML_HEADER}<p:notesMaster ${PRESENTATION_NS}><p:cSld><p:bg><p:bgPr>${fillXml('bg1')}<a:effectLst/></p:bgPr></p:bg><p:spTree>${groupShapeXml}${notesImage(2, { x: 54, y: 54, width: 432, height: 243 })}${templatePlaceholderXml(notesBody, 3)}</p:spTree></p:cSld><p:clrMap ${COLOUR_MAP}/></p:notesMaster>`

export const buildPresentationNotesXml = (notes: string): string => {
  const paragraphs = notes.split('\n').map(line => `<a:p>${line.trim() ? `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escapeOfficeXml(line.trim())}</a:t></a:r>` : ''}</a:p>`).join('')
  return `${XML_HEADER}<p:notes ${PRESENTATION_NS}><p:cSld><p:spTree>${groupShapeXml}${notesImage(2, null)}${placeholderShapeXml(notesBody, 3, { box: null, paragraphs })}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`
}
