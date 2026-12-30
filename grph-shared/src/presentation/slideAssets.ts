import { createFenceTracker, splitLines } from '../markdown/markdownLines.js'
import { extractHtmlAttr } from '../markdown/mediaHtml.js'

/** File bytes for the pictures and videos a deck names, keyed by the exact address used in the Markdown. */
export type SlideAssets = Record<string, Uint8Array>
export type InspectedAsset = { kind: 'image' | 'video'; extension: string; mimeType: string; width: number; height: number }

export const ASSET_LIMITS = Object.freeze({ files: 64, bytesPerFile: 50 * 1024 * 1024, totalBytes: 100 * 1024 * 1024, inlineBytes: 8 * 1024 * 1024 })

const starts = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean => signature.every((value, index) => bytes[at + index] === value)
const u16 = (bytes: Uint8Array, at: number): number => (bytes[at]! << 8) | bytes[at + 1]!

const readJpegSize = (bytes: Uint8Array): [number, number] => {
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) return [0, 0]
    const marker = bytes[at + 1]!
    if (marker === 0xff) { at += 1; continue }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [u16(bytes, at + 7), u16(bytes, at + 5)]
    at += marker >= 0xd0 && marker <= 0xd8 ? 2 : 2 + u16(bytes, at + 2)
  }
  return [0, 0]
}

/** Decide the type from the bytes, never from the file name. Returns null for types PowerPoint cannot be relied on to open. */
export const inspectAsset = (bytes: Uint8Array): InspectedAsset | null => {
  const image = (extension: string, width: number, height: number): InspectedAsset | null =>
    width > 0 && height > 0 ? { kind: 'image', extension, mimeType: `image/${extension}`, width, height } : null
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && bytes.length > 24)
    return image('png', (u16(bytes, 16) * 65_536) + u16(bytes, 18), (u16(bytes, 20) * 65_536) + u16(bytes, 22))
  if (starts(bytes, [0xff, 0xd8, 0xff])) return image('jpeg', ...readJpegSize(bytes))
  if (starts(bytes, [0x47, 0x49, 0x46, 0x38]) && bytes.length > 10) return image('gif', bytes[6]! | (bytes[7]! << 8), bytes[8]! | (bytes[9]! << 8))
  if (starts(bytes, [0x66, 0x74, 0x79, 0x70], 4)) return { kind: 'video', extension: 'mp4', mimeType: 'video/mp4', width: 1920, height: 1080 }
  return null
}

/** Move `data:` media out of the text, so long base64 lines neither hit the line limit nor reach the slide. */
export const extractInlineAssets = (markdown: string): { markdown: string; assets: SlideAssets } => {
  const assets: SlideAssets = {}
  let count = 0
  const text = markdown.replace(/data:(?:image|video|audio)\/[\w.+-]+;base64,([A-Za-z0-9+/=]+)/gi, (_, data: string) => {
    const name = `asset:inline-${count += 1}`
    if (count <= ASSET_LIMITS.files && data.length * 0.75 <= ASSET_LIMITS.inlineBytes) {
      try {
        assets[name] = Uint8Array.from(atob(data), character => character.charCodeAt(0))
      } catch { /* Broken data is reported as a missing file. */ }
    }
    return name
  })
  return { markdown: text, assets }
}

/** List the local picture and video files a deck needs. Remote addresses are never listed, because export does no downloading. */
export const listSlideAssetSources = (markdown: string): string[] => {
  const inFence = createFenceTracker(), found = new Set<string>()
  const add = (value: string): void => {
    if (value && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) found.add(value)
  }
  for (const line of splitLines(markdown)) {
    const background = /^\s*background\s*:\s*(["']?)([^"'#(\s][^"'(]*\.(?:png|jpe?g|gif))\1\s*$/i.exec(line)
    if (background) add(background[2]!)
    if (inFence(line)) continue
    for (const match of line.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?/g)) add(match[1]!)
    for (const [tag] of line.matchAll(/<(?:img|video|source)\b[^>]*>/gi)) {
      add(extractHtmlAttr(tag, 'src'))
      if (/^<video/i.test(tag)) add(extractHtmlAttr(tag, 'poster'))
    }
  }
  return [...found].slice(0, ASSET_LIMITS.files)
}
