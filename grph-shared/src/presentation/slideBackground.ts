export type SlideBackground =
  | { kind: 'solid'; color: string }
  | { kind: 'gradient'; angle: number; stops: Array<{ color: string; at: number }> }
  | { kind: 'image'; src: string }

const hex = (values: number[]): string => values.map(value => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('').toUpperCase()

const readColor = (value: string): string | null => {
  const text = value.trim().toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text)
  if (short) return short.slice(1).map(digit => digit + digit).join('').toUpperCase()
  if (/^#[0-9a-f]{6}$/.test(text)) return text.slice(1).toUpperCase()
  const numbers = /^(rgb|hsl)a?\(([^()]+)\)$/.exec(text)
  const parts = numbers?.[2]!.split(/[\s,/]+/).filter(Boolean).map(Number.parseFloat) ?? []
  if (!numbers || parts.length < 3 || !parts.every(Number.isFinite)) return null
  if (numbers[1] === 'rgb') return hex(parts.slice(0, 3))
  const [h, s, l] = [parts[0]!, parts[1]! / 100, parts[2]! / 100]
  return hex([0, 8, 4].map(n => {
    const k = (n + h / 30) % 12
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }))
}

const DIRECTIONS: Record<string, number> = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top right': 45, 'to bottom right': 135, 'to bottom left': 225, 'to top left': 315 }

/** Read the background forms the viewer accepts. Returns null for a value that cannot be exported. */
export const parseSlideBackground = (value: string): SlideBackground | null => {
  const text = value.trim(), color = readColor(text)
  if (color) return { kind: 'solid', color }
  const gradient = /^linear-gradient\((.+)\)$/is.exec(text)
  if (gradient) {
    const parts = gradient[1]!.split(/,(?![^(]*\))/).map(part => part.trim())
    const angle = /^-?[\d.]+deg$/i.test(parts[0]!) ? Number.parseFloat(parts.shift()!) : /^to /i.test(parts[0]!) ? DIRECTIONS[parts.shift()!.toLowerCase().replace(/\s+/g, ' ')] ?? NaN : 180
    const stops = parts.map((part, index) => {
      const match = /^(.*?)(?:\s+(-?[\d.]+)%)?$/.exec(part)!
      return { color: readColor(match[1]!), at: match[2] === undefined ? 100 * index / Math.max(1, parts.length - 1) : Number(match[2]) }
    })
    return Number.isFinite(angle) && stops.length >= 2 && stops.length <= 10 && stops.every(stop => stop.color && stop.at >= 0 && stop.at <= 100)
      ? { kind: 'gradient', angle: ((angle % 360) + 360) % 360, stops: stops as Array<{ color: string; at: number }> } : null
  }
  return /[()#]/.test(text) || !/\.(?:png|jpe?g|gif)$|^asset:/i.test(text) ? null : { kind: 'image', src: text }
}

/** True when white text reads better on the background than the theme's dark text. */
export const isDarkBackground = (background: SlideBackground): boolean => {
  if (background.kind === 'image') return false
  const colors = background.kind === 'solid' ? [background.color] : background.stops.map(stop => stop.color)
  const luminance = (color: string): number => [0, 2, 4].map(at => parseInt(color.slice(at, at + 2), 16) / 255)
    .map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0)
  return colors.reduce((sum, color) => sum + luminance(color), 0) / colors.length < 0.18
}
