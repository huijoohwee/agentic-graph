import { readPart, relatedPart, type OfficeFile } from '../office/officeParts.js'
import { attribute, elements, first, type XmlElement } from '../office/xmlTree.js'

/** What a slide inherits: its layout and master, and the colours they name. */
export type SlideContext = { part: string; layout: string; master: string; colors: Record<string, string>; map: Record<string, string> }

const NAMED: Record<string, string> = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', orange: 'FFA500', purple: '800080' }
const channels = (hex: string): number[] => [0, 2, 4].map(at => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
const toHex = (values: readonly number[]): string => values.map(value => Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
const toHsl = ([r, g, b]: number[]): [number, number, number] => {
  const high = Math.max(r!, g!, b!), low = Math.min(r!, g!, b!), span = high - low, light = (high + low) / 2
  if (span === 0) return [0, 0, light]
  const hue = high === r ? ((g! - b!) / span + 6) % 6 : high === g ? (b! - r!) / span + 2 : (r! - g!) / span + 4
  return [hue * 60, span / (1 - Math.abs(2 * light - 1)), light]
}
const fromHsl = (h: number, s: number, l: number): number[] => [0, 8, 4].map(n => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)) })

const schemeColors = (file: OfficeFile, part: string): Record<string, string> => Object.fromEntries(elements(first(readPart(file, part), 'a:themeElements', 'a:clrScheme')).map(slot => {
  const color = elements(slot)[0]
  return [slot.name.slice(2), (attribute(color, color?.name === 'a:sysClr' ? 'lastClr' : 'val') ?? '000000').toUpperCase()]
}))
const readMap = (element: XmlElement | undefined): Record<string, string> => Object.fromEntries(element?.attributes ?? [])

export const slideContext = (file: OfficeFile, part: string): SlideContext => {
  const layout = relatedPart(file, part, 'slideLayout') ?? '', master = (layout && relatedPart(file, layout, 'slideMaster')) ?? ''
  const theme = master && relatedPart(file, master, 'theme'), own = (path: string): XmlElement | undefined => path ? first(readPart(file, path), 'p:clrMapOvr', 'a:overrideClrMapping') : undefined
  return { part, layout, master, colors: theme ? schemeColors(file, theme) : {}, map: readMap(own(part) ?? own(layout) ?? (master ? first(readPart(file, master), 'p:clrMap') : undefined)) }
}

/** Resolve one colour element to RRGGBB. `placeholder` stands for `phClr`, the colour a style is applied with. */
export const resolveColor = (color: XmlElement | undefined, { colors, map }: SlideContext, placeholder = ''): string => {
  if (!color) return ''
  const value = attribute(color, 'val') ?? ''
  let hex = ''
  if (color.name === 'a:srgbClr') hex = value.toUpperCase()
  else if (color.name === 'a:sysClr') hex = (attribute(color, 'lastClr') ?? '000000').toUpperCase()
  else if (color.name === 'a:prstClr') hex = NAMED[value] ?? '808080'
  else if (color.name === 'a:schemeClr') hex = value === 'phClr' ? placeholder : colors[map[value] ?? value] ?? ''
  if (!/^[\dA-F]{6}$/.test(hex)) return ''
  let rgb = channels(hex)
  for (const change of elements(color)) {
    const amount = Number(attribute(change, 'val')) / 100_000
    if (!Number.isFinite(amount)) continue
    if (change.name === 'a:lumMod' || change.name === 'a:lumOff' || change.name === 'a:satMod') {
      const [h, s, l] = toHsl(rgb)
      rgb = change.name === 'a:lumMod' ? fromHsl(h, s, Math.min(1, l * amount)) : change.name === 'a:lumOff' ? fromHsl(h, s, Math.min(1, Math.max(0, l + amount))) : fromHsl(h, Math.min(1, s * amount), l)
    } else if (change.name === 'a:shade') rgb = rgb.map(channel => channel * amount)
    else if (change.name === 'a:tint') rgb = rgb.map(channel => 1 - (1 - channel) * amount)
  }
  return toHex(rgb)
}

export type Paint = { kind: 'none' } | { kind: 'color'; color: string } | { kind: 'gradient'; css: string; color: string } | { kind: 'picture'; id: string }
/** Read the fill among a shape's or background's properties. Undefined means it inherits. */
export const readPaint = (owner: XmlElement | undefined, context: SlideContext, placeholder = ''): Paint | undefined => {
  for (const fill of elements(owner)) {
    if (fill.name === 'a:noFill') return { kind: 'none' }
    if (fill.name === 'a:solidFill') { const color = resolveColor(elements(fill)[0], context, placeholder); return color ? { kind: 'color', color } : { kind: 'none' } }
    if (fill.name === 'a:pattFill') return { kind: 'color', color: resolveColor(elements(first(fill, 'a:fgClr'))[0], context, placeholder) || '808080' }
    if (fill.name === 'a:blipFill') return { kind: 'picture', id: attribute(first(fill, 'a:blip'), 'r:embed') ?? '' }
    if (fill.name === 'a:gradFill') {
      const stops = elements(first(fill, 'a:gsLst'), 'a:gs').map(stop => ({ at: Number(attribute(stop, 'pos')) / 1_000, color: resolveColor(elements(stop)[0], context, placeholder) })).filter(stop => stop.color).sort((a, b) => a.at - b.at)
      if (stops.length < 2) return stops[0] ? { kind: 'color', color: stops[0].color } : { kind: 'none' }
      // The file counts angles clockwise from "to right"; CSS counts from "to top".
      const angle = Math.round((Number(attribute(first(fill, 'a:lin'), 'ang') ?? 0) / 60_000 + 90) % 360)
      return { kind: 'gradient', color: stops[0]!.color, css: `linear-gradient(${angle}deg, ${stops.slice(0, 10).map(stop => `#${stop.color} ${Math.round(stop.at)}%`).join(', ')})` }
    }
  }
  return undefined
}
