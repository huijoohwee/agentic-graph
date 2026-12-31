/**
 * Brand theme for every native Office file. Each colour is the light value of a shared design token, because
 * OOXML needs plain hex. A test fails when a token and its hex drift apart.
 */
export const OFFICE_THEME_COLORS = Object.freeze({
  dk1: { token: '--agentic-intent-neutral-text', hex: '1D293D' },
  dk2: { token: '--agentic-dashboard-neutral', hex: '525F6F' },
  lt2: { token: '--agentic-intent-neutral-bg', hex: 'F8FAFC' },
  accent1: { token: '--agentic-dashboard-primary', hex: '006598' },
  accent2: { token: '--agentic-dashboard-secondary', hex: '6C33CE' },
  accent3: { token: '--agentic-dashboard-success', hex: '006647' },
  accent4: { token: '--agentic-dashboard-orange', hex: '9D4616' },
  accent5: { token: '--agentic-dashboard-pink', hex: 'A70E63' },
  accent6: { token: '--agentic-dashboard-warning', hex: '7E541B' },
  hlink: { token: '--agentic-intent-primary-text', hex: '155DFC' },
  folHlink: { token: '--agentic-dashboard-secondary', hex: '6C33CE' },
})

/** The one family in the shared font stack that desktop and web Office editors all provide. */
export const OFFICE_FONT = 'Arial'
export const OFFICE_CODE_FONT = 'Courier New'

const colorXml = (slot: string, hex: string): string => `<a:${slot}><a:srgbClr val="${hex}"/></a:${slot}>`
const { dk1, dk2, lt2, ...accents } = OFFICE_THEME_COLORS
const colorSchemeXml = [
  colorXml('dk1', dk1.hex),
  colorXml('lt1', 'FFFFFF'),
  colorXml('dk2', dk2.hex),
  colorXml('lt2', lt2.hex),
  ...Object.entries(accents).map(([slot, color]) => colorXml(slot, color.hex)),
].join('')
const fontXml = `<a:latin typeface="${OFFICE_FONT}"/><a:ea typeface=""/><a:cs typeface=""/>`
const formatSchemeXml = '<a:fmtScheme name="agentic-graph"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="50000"/><a:satMod val="300000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="51000"/><a:satMod val="130000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="16200000" scaled="1"/></a:gradFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/><a:satMod val="170000"/></a:schemeClr></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/><a:satMod val="170000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="85000"/><a:satMod val="170000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst></a:fmtScheme>'

export const officeThemeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="agentic-graph"><a:themeElements><a:clrScheme name="agentic-graph">${colorSchemeXml}</a:clrScheme><a:fontScheme name="agentic-graph"><a:majorFont>${fontXml}</a:majorFont><a:minorFont>${fontXml}</a:minorFont></a:fontScheme>${formatSchemeXml}</a:themeElements></a:theme>`
