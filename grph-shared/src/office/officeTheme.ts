import profile from '../ui/design-runtime-profile.json' with { type: 'json' }

/** The design token behind each theme colour of a native Office file. Files use the light value. */
const THEME_TOKENS = {
  dk1: '--agentic-intent-neutral-text',
  dk2: '--agentic-dashboard-neutral',
  lt2: '--agentic-intent-neutral-bg',
  accent1: '--agentic-dashboard-primary',
  accent2: '--agentic-dashboard-secondary',
  accent3: '--agentic-dashboard-success',
  accent4: '--agentic-dashboard-orange',
  accent5: '--agentic-dashboard-pink',
  accent6: '--agentic-dashboard-warning',
  hlink: '--agentic-intent-primary-text',
  folHlink: '--agentic-dashboard-secondary',
} as const
const tokenValues: Record<string, string[] | undefined> = profile.values

/** Convert the light side of an opaque token colour to the plain RRGGBB that Office files need. */
export const tokenColorToHex = (value: string, depth = 0): string => {
  const reference = /^var\((--[\w-]+)\)$/.exec(value)?.[1]
  if (reference && depth < 16) return tokenColorToHex(tokenValues[reference]?.[0] ?? '', depth + 1)
  const light = /^light-dark\((#\w+|oklch\([^()]*\)),/.exec(value)?.[1] ?? value
  const hex = /^#([\da-f]{6})$/i.exec(light)?.[1]
  if (hex) return hex.toUpperCase()
  const [lightness, chroma, hue] = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(light)?.slice(1).map(Number) ?? []
  if (lightness === undefined || chroma === undefined || hue === undefined) throw new Error(`Cannot use "${value}" as an Office theme colour`)
  const a = chroma * Math.cos(hue * Math.PI / 180), b = chroma * Math.sin(hue * Math.PI / 180)
  const l = (lightness / 100 + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness / 100 - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness / 100 - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map(channel => Math.min(1, Math.max(0, channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055)))
    .map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}

type ThemeSlot = keyof typeof THEME_TOKENS
/** Brand theme for every native Office file, computed from the shared design tokens. */
export const OFFICE_THEME_COLORS = Object.freeze(Object.fromEntries(
  Object.entries(THEME_TOKENS).map(([slot, token]) => [slot, { token, hex: tokenColorToHex(`var(${token})`) }]),
)) as Readonly<Record<ThemeSlot, { token: string; hex: string }>>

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
