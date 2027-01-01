import { XML_HEADER } from '../office/officePackage.js'
import { OFFICE_CODE_FONT, OFFICE_FONT, OFFICE_THEME_COLORS } from '../office/officeTheme.js'

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const { dk1, dk2, lt2, hlink } = OFFICE_THEME_COLORS
const fonts = (name: string): string => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:cs="${name}"/>`

type StyleKind = 'paragraph' | 'character' | 'table'
const style = (id: string, name: string, pPr: string, rPr = '', options: { kind?: StyleKind; basedOn?: string; next?: string; rest?: string; attributes?: string } = {}): [string, string] => {
  const { kind = 'paragraph', basedOn = kind === 'paragraph' ? 'Normal' : '', next = '', rest = '', attributes = '' } = options
  return [id, `<w:style w:type="${kind}"${attributes} w:styleId="${id}"><w:name w:val="${name}"/>${basedOn && basedOn !== id ? `<w:basedOn w:val="${basedOn}"/>` : ''}${next ? `<w:next w:val="${next}"/>` : ''}<w:qFormat/>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${rest}</w:style>`]
}
const headingSizes = [36, 30, 26, 24, 22, 22]
const line = (edge: string, color: string): string => `<w:${edge} w:val="single" w:sz="4" w:space="0" w:color="${color}"/>`
export const TABLE_EDGES = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'] as const

/** Every style the writer uses. A file that lacks one gets it from here. */
export const DEFAULT_STYLES: ReadonlyMap<string, string> = new Map([
  style('Normal', 'Normal', '<w:spacing w:after="120" w:line="264" w:lineRule="auto"/>', `${fonts(OFFICE_FONT)}<w:sz w:val="22"/>`, { attributes: ' w:default="1"' }),
  ...headingSizes.map((size, index) => style(`Heading${index + 1}`, `heading ${index + 1}`,
    `<w:keepNext/><w:keepLines/><w:spacing w:before="${240 - index * 30}" w:after="${120 - index * 10}"/><w:outlineLvl w:val="${index}"/>`, `<w:b/>${index === 5 ? '<w:i/>' : ''}<w:color w:val="${dk1.hex}"/><w:sz w:val="${size}"/>`, { next: 'Normal' })),
  style('Title', 'Title', '<w:spacing w:after="160"/>', '<w:b/><w:sz w:val="48"/>', { next: 'Normal' }),
  style('ListParagraph', 'List Paragraph', '<w:spacing w:after="60"/><w:ind w:left="720"/><w:contextualSpacing/>'),
  style('Quote', 'Quote', `<w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="${OFFICE_THEME_COLORS.accent1.hex}"/></w:pBdr><w:ind w:left="360"/>`, `<w:i/><w:color w:val="${dk2.hex}"/>`),
  style('CodeBlock', 'Code Block', `<w:shd w:val="clear" w:color="auto" w:fill="${lt2.hex}"/><w:spacing w:before="120" w:after="120" w:line="240" w:lineRule="auto"/>`, `${fonts(OFFICE_CODE_FONT)}<w:sz w:val="20"/>`),
  style('Caption', 'caption', '<w:spacing w:after="200"/>', `<w:i/><w:color w:val="${dk2.hex}"/><w:sz w:val="18"/>`),
  style('Header', 'header', '<w:tabs><w:tab w:val="center" w:pos="4680"/><w:tab w:val="right" w:pos="9360"/></w:tabs><w:spacing w:after="0"/>', `<w:color w:val="${dk2.hex}"/><w:sz w:val="18"/>`),
  style('Footer', 'footer', '<w:tabs><w:tab w:val="center" w:pos="4680"/><w:tab w:val="right" w:pos="9360"/></w:tabs><w:spacing w:after="0"/>', `<w:color w:val="${dk2.hex}"/><w:sz w:val="18"/>`),
  style('FootnoteText', 'footnote text', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="20"/>'),
  style('CommentText', 'annotation text', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="20"/>'),
  ...[1, 2, 3].map(level => style(`TOC${level}`, `toc ${level}`, `<w:spacing w:after="60"/><w:ind w:left="${(level - 1) * 240}"/>`)),
  style('Hyperlink', 'Hyperlink', '', `<w:color w:val="${hlink.hex}"/><w:u w:val="single"/>`, { kind: 'character' }),
  style('FootnoteReference', 'footnote reference', '', '<w:vertAlign w:val="superscript"/>', { kind: 'character' }),
  style('CommentReference', 'annotation reference', '', '<w:sz w:val="16"/>', { kind: 'character' }),
  style('TableGrid', 'Table Grid', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '', { kind: 'table',
    rest: `<w:tblPr><w:tblBorders>${TABLE_EDGES.map(edge => line(edge, dk2.hex)).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>` }),
])

export const baseStylesXml = `${XML_HEADER}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${fonts(OFFICE_FONT)}<w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>${[...DEFAULT_STYLES.values()].join('')}</w:styles>`

const BULLETS = ['•', '◦', '▪'], NUMBERS = [['decimal', '%L.'], ['lowerLetter', '%L.'], ['lowerRoman', '%L.']] as const
/** Nine levels of bullets or numbers. Level `from` counts from `start`; the others count from 1. */
export const abstractListXml = (id: number, ordered: boolean, start = 1, from = 0): string => `<w:abstractNum w:abstractNumId="${id}"><w:nsid w:val="${(0x5a000000 + id).toString(16).toUpperCase()}"/><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, level) => {
  const [format, text] = ordered ? [NUMBERS[level % 3]![0], NUMBERS[level % 3]![1].replace('L', String(level + 1))] : ['bullet', BULLETS[level % 3]!]
  return `<w:lvl w:ilvl="${level}"><w:start w:val="${level === from ? start : 1}"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(level + 1) * 720}" w:hanging="360"/></w:pPr></w:lvl>`
}).join('')}</w:abstractNum>`
export const baseNumberingXml = `${XML_HEADER}<w:numbering ${W}/>`
export const baseSettingsXml = `${XML_HEADER}<w:settings ${W}><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`
const noteXml = (kind: 'footnote' | 'endnote', id: number, type: 'separator' | 'continuationSeparator'): string =>
  `<w:${kind} w:type="${type}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:${type}/></w:r></w:p></w:${kind}>`
export const baseNotesXml = (kind: 'footnote' | 'endnote'): string => `${XML_HEADER}<w:${kind}s ${W}>${noteXml(kind, -1, 'separator')}${noteXml(kind, 0, 'continuationSeparator')}</w:${kind}s>`
export const baseCommentsXml = `${XML_HEADER}<w:comments ${W}/>`
