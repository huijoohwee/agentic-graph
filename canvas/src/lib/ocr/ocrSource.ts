import { listStrybldrImageFiles } from '@/features/strybldr/strybldrImageFileRegistry'
import { OCR_MAX_SOURCE_BYTES } from './ocrTypes'

const RASTER_EXTENSION = /\.(?:avif|bmp|gif|jpe?g|png|webp)(?:[?#]|$)/i
const IMAGE_MIME = /^image\/(?:avif|bmp|gif|jpeg|png|webp)(?:;|$)/i

export const isRasterImageSource = (source: string): boolean => {
  const value = String(source || '').trim()
  if (!value || /\.svg(?:[?#]|$)/i.test(value) || /^data:image\/svg\+xml/i.test(value)) return false
  if (/^data:image\/(?:avif|bmp|gif|jpeg|png|webp)(?:;|,)/i.test(value)) return true
  if (RASTER_EXTENSION.test(value)) return true
  try {
    const url = new URL(value, 'https://local.invalid')
    if (RASTER_EXTENSION.test(url.pathname)) return true
    const proxied = url.searchParams.get('url')
    if (!proxied) return false
    try {
      return RASTER_EXTENSION.test(new URL(proxied).pathname)
    } catch {
      return RASTER_EXTENSION.test(proxied)
    }
  } catch {
    return false
  }
}

const assertRasterMagic = (bytes: Uint8Array): void => {
  const startsWith = (...values: number[]) => values.every((value, index) => bytes[index] === value)
  const ascii = (offset: number, value: string) => Array.from(value).every((char, index) => bytes[offset + index] === char.charCodeAt(0))
  const valid = startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    || startsWith(0xff, 0xd8, 0xff)
    || ascii(0, 'GIF8')
    || (ascii(0, 'RIFF') && ascii(8, 'WEBP'))
    || (ascii(4, 'ftyp') && (ascii(8, 'avif') || ascii(8, 'avis')))
    || (ascii(0, 'BM') && bytes.length >= 26)
  if (!valid) throw new Error('The image format is not supported by local OCR.')
}

const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

const rasterBlobFromBytes = async (bytes: Uint8Array, mime: string): Promise<Blob> => {
  if (!bytes.byteLength) throw new Error('The image is empty.')
  assertRasterMagic(bytes)
  const validated = new Blob([toArrayBuffer(bytes)], { type: mime || 'application/octet-stream' })
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(validated)
    if (bitmap.width * bitmap.height > 50_000_000) {
      bitmap.close()
      throw new Error('The image exceeds the 50 megapixel local OCR limit.')
    }
    bitmap.close()
  }
  return validated
}

export const validateRasterBlob = async (blob: Blob): Promise<Blob> => {
  if (!blob.size) throw new Error('The image is empty.')
  if (blob.size > OCR_MAX_SOURCE_BYTES) throw new Error('The image exceeds the 12 MB local OCR limit.')
  const mime = String(blob.type || '').split(';')[0].trim().toLowerCase()
  if (mime && mime !== 'application/octet-stream' && !IMAGE_MIME.test(mime)) {
    throw new Error('The source did not return a supported raster image.')
  }
  return rasterBlobFromBytes(new Uint8Array(await blob.arrayBuffer()), mime)
}

const readBoundedBody = async (response: Response, signal: AbortSignal): Promise<Uint8Array> => {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > OCR_MAX_SOURCE_BYTES) throw new Error('The image exceeds the 12 MB local OCR limit.')
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > OCR_MAX_SOURCE_BYTES) throw new Error('The image exceeds the 12 MB local OCR limit.')
    return bytes
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > OCR_MAX_SOURCE_BYTES) throw new Error('The image exceeds the 12 MB local OCR limit.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

const resolveBrowserFetchSource = (source: string): string => {
  if (typeof location === 'undefined') return source
  try {
    const url = new URL(source, location.href)
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== location.origin) {
      return `/__fetch_remote?url=${encodeURIComponent(url.href)}`
    }
  } catch {
    return source
  }
  return source
}

export const readRasterImageBlob = async (source: string, signal: AbortSignal): Promise<Blob> => {
  const value = String(source || '').trim()
  if (!isRasterImageSource(value)) throw new Error('Local OCR supports PNG, JPEG, GIF, BMP, and WebP images.')
  return readRasterResponse(resolveBrowserFetchSource(value), signal)
}

/** The site's security policy refuses to fetch data: and blob: addresses, so read what they name directly. */
const readLocalAddress = (url: string): Blob | null => {
  if (url.startsWith('blob:')) return listStrybldrImageFiles().find(item => item.objectUrl === url)?.file || null
  const data = /^data:([^;,]*);base64,(.*)$/is.exec(url)
  return data ? new Blob([Uint8Array.from(atob(data[2]!), char => char.charCodeAt(0))], { type: data[1] }) : null
}

export const readRasterResponse = async (url: string, signal: AbortSignal): Promise<Blob> => {
  const local = readLocalAddress(url)
  if (local) {
    const validated = await validateRasterBlob(local)
    signal.throwIfAborted()
    return validated
  }
  const response = await fetch(url, { signal, credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Unable to read the image (${response.status}).`)
  const mime = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (mime && mime !== 'application/octet-stream' && !IMAGE_MIME.test(mime)) throw new Error('The source did not return a supported raster image.')
  const bytes = await readBoundedBody(response, signal)
  const blob = await rasterBlobFromBytes(bytes, mime)
  signal.throwIfAborted()
  return blob
}
