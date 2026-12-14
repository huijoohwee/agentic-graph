import zlib from 'node:zlib'
import type { NativePdfAsset } from './types'
import type { ParsedIndirectObject, PdfDict, PdfRef, PdfStreamDecodeCache, PdfValue } from './pdfObjects'
import { deref, getDictValue, isArray, isDict, isName, isNumber, readStream, sanitizeFilename } from './pdfObjects'
import { collectDoXObjectNames, listResourceXObjectRefs, resolveXObjectRef } from './pdfXObjects'

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const t = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length >>> 0, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0, 0)
  return Buffer.concat([len, t, data, crc])
}

function encodePng(args: { width: number; height: number; channels: number; bytes: Buffer }): Buffer {
  const w = Math.max(1, Math.floor(args.width))
  const h = Math.max(1, Math.floor(args.height))
  const channels = args.channels === 1 || args.channels === 3 || args.channels === 4 ? args.channels : 3
  const colorType = channels === 1 ? 0 : channels === 4 ? 6 : 2
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w >>> 0, 0)
  ihdr.writeUInt32BE(h >>> 0, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowBytes = w * channels
  const scanlines = Buffer.alloc((rowBytes + 1) * h)
  for (let y = 0; y < h; y += 1) {
    const dstOff = y * (rowBytes + 1)
    scanlines[dstOff] = 0
    args.bytes.copy(scanlines, dstOff + 1, y * rowBytes, y * rowBytes + rowBytes)
  }
  const idatData = zlib.deflateSync(scanlines, { level: 6 })
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idatData), pngChunk('IEND', Buffer.alloc(0))])
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function applyPngPredictor(args: { data: Buffer; width: number; height: number; channels: number }): Buffer | null {
  const rowLen = args.width * args.channels
  const expected = (rowLen + 1) * args.height
  if (args.data.length < expected) return null
  const out = Buffer.alloc(rowLen * args.height)
  for (let y = 0; y < args.height; y += 1) {
    const filter = args.data[y * (rowLen + 1)]
    const row = args.data.subarray(y * (rowLen + 1) + 1, y * (rowLen + 1) + 1 + rowLen)
    const prev = y === 0 ? null : out.subarray((y - 1) * rowLen, (y - 1) * rowLen + rowLen)
    const dst = out.subarray(y * rowLen, y * rowLen + rowLen)
    for (let x = 0; x < rowLen; x += 1) {
      const left = x >= args.channels ? dst[x - args.channels] : 0
      const up = prev ? prev[x] : 0
      const upLeft = prev && x >= args.channels ? prev[x - args.channels] : 0
      const raw = row[x]
      if (filter === 0) dst[x] = raw
      else if (filter === 1) dst[x] = (raw + left) & 0xff
      else if (filter === 2) dst[x] = (raw + up) & 0xff
      else if (filter === 3) dst[x] = (raw + Math.floor((left + up) / 2)) & 0xff
      else if (filter === 4) dst[x] = (raw + paeth(left, up, upLeft)) & 0xff
      else dst[x] = raw
    }
  }
  return out
}

function coerceColorSpaceToChannels(v: PdfValue | null): number {
  if (isName(v)) {
    const n = v.name
    if (n === 'DeviceGray') return 1
    if (n === 'DeviceRGB') return 3
    if (n === 'DeviceCMYK') return 4
  }
  if (isArray(v)) {
    const first = v.items[0] || null
    if (isName(first)) {
      const n = first.name
      if (n === 'ICCBased') return 3
      if (n === 'Indexed') return 3
    }
  }
  return 3
}

function decodeImageSampleBytes(args: {
  objects: Map<number, ParsedIndirectObject>
  ref: PdfRef
  dict: PdfDict
  width: number
  height: number
  fallbackChannels: number
  streamDecodeCache?: PdfStreamDecodeCache | null
  imageStreamMaxDecodeBytes?: number
}): { bytes: Buffer; channels: number } | null {
  const maxImageDecodeBytes = (() => {
    if (typeof args.imageStreamMaxDecodeBytes === 'number' && args.imageStreamMaxDecodeBytes > 0) {
      return Math.floor(args.imageStreamMaxDecodeBytes)
    }
    const raw = String(process.env.AGENTIC_OS_PDF_IMAGE_STREAM_MAX_DECODE_BYTES || '').trim()
    const n = raw ? Number(raw) : NaN
    if (Number.isFinite(n) && n > 0) return Math.floor(n)
    return 32 * 1024 * 1024
  })()
  const st = readStream(args.objects, args.ref, args.streamDecodeCache, { maxOutputLength: maxImageDecodeBytes, onError: 'null' })
  const decoded = st.bytes
  if (!decoded || decoded.length < 1) return null

  const decodeParmsVal = getDictValue(args.dict, 'DecodeParms')
  const dp = (() => {
    const v = deref(args.objects, decodeParmsVal)
    return isDict(v) ? v : null
  })()
  const predictor = (() => {
    const p = dp ? getDictValue(dp, 'Predictor') : null
    return isNumber(p) ? Math.floor(p.value) : 1
  })()
  const columns = (() => {
    const c = dp ? getDictValue(dp, 'Columns') : null
    return isNumber(c) ? Math.floor(c.value) : args.width
  })()
  const colors = (() => {
    const c = dp ? getDictValue(dp, 'Colors') : null
    return isNumber(c) ? Math.floor(c.value) : args.fallbackChannels
  })()
  const preferredChannels = colors === 1 || colors === 3 || colors === 4 ? colors : args.fallbackChannels
  const candidates = [...new Set([preferredChannels, args.fallbackChannels, 1, 3, 4].filter(value => value === 1 || value === 3 || value === 4))]

  for (const candidateChannels of candidates) {
    const bytes = (() => {
      if (predictor >= 10 && predictor <= 15) {
        return applyPngPredictor({
          data: decoded,
          width: columns || args.width,
          height: args.height,
          channels: candidateChannels,
        })
      }
      return decoded.length >= args.width * args.height * candidateChannels ? decoded : null
    })()
    if (!bytes) continue
    if (bytes.length < args.width * args.height * candidateChannels) continue
    return { bytes, channels: candidateChannels }
  }
  return null
}

function readSoftMaskAlphaBytes(args: {
  objects: Map<number, ParsedIndirectObject>
  dict: PdfDict
  width: number
  height: number
  streamDecodeCache?: PdfStreamDecodeCache | null
  imageStreamMaxDecodeBytes?: number
}): Buffer | null {
  const sMaskVal = getDictValue(args.dict, 'SMask')
  if (!sMaskVal || !('obj' in sMaskVal) || !('gen' in sMaskVal)) return null
  const sMaskRef = sMaskVal as PdfRef
  const sMaskObj = args.objects.get(sMaskRef.obj)
  const sMaskDict = sMaskObj?.dict || null
  if (!sMaskDict) return null
  const subtype = getDictValue(sMaskDict, 'Subtype')
  if (!isName(subtype) || subtype.name !== 'Image') return null
  const widthVal = getDictValue(sMaskDict, 'Width')
  const heightVal = getDictValue(sMaskDict, 'Height')
  const bpcVal = getDictValue(sMaskDict, 'BitsPerComponent')
  const width = isNumber(widthVal) ? Math.floor(widthVal.value) : 0
  const height = isNumber(heightVal) ? Math.floor(heightVal.value) : 0
  const bpc = isNumber(bpcVal) ? Math.floor(bpcVal.value) : 8
  if (width !== args.width || height !== args.height || bpc !== 8) return null

  const decoded = decodeImageSampleBytes({
    objects: args.objects,
    ref: sMaskRef,
    dict: sMaskDict,
    width,
    height,
    fallbackChannels: 1,
    streamDecodeCache: args.streamDecodeCache,
    imageStreamMaxDecodeBytes: args.imageStreamMaxDecodeBytes,
  })
  if (!decoded || decoded.channels !== 1) return null
  if (decoded.bytes.length < width * height) return null
  return decoded.bytes.subarray(0, width * height)
}

function isNearlyTransparentAlphaMask(alphaBytes: Buffer): boolean {
  let max = 0
  for (let i = 0; i < alphaBytes.length; i += 1) {
    if (alphaBytes[i] > max) max = alphaBytes[i]
    if (max > 8) return false
  }
  return true
}

function extractImageAsset(args: {
  objects: Map<number, ParsedIndirectObject>
  ref: PdfRef
  pageIndex: number
  key: string
  streamDecodeCache?: PdfStreamDecodeCache | null
  imageStreamMaxDecodeBytes?: number
}): NativePdfAsset | null {
  const obj = args.objects.get(args.ref.obj)
  const dict = obj?.dict || null
  if (!dict) return null
  const subtype = getDictValue(dict, 'Subtype')
  if (!isName(subtype) || subtype.name !== 'Image') return null

  const widthVal = getDictValue(dict, 'Width')
  const heightVal = getDictValue(dict, 'Height')
  const bpcVal = getDictValue(dict, 'BitsPerComponent')
  const width = isNumber(widthVal) ? Math.floor(widthVal.value) : 0
  const height = isNumber(heightVal) ? Math.floor(heightVal.value) : 0
  const bpc = isNumber(bpcVal) ? Math.floor(bpcVal.value) : 8
  if (!width || !height || width > 20_000 || height > 20_000) return null
  if (bpc !== 8) return null

  const filterVal = getDictValue(dict, 'Filter')
  const filter = isName(filterVal) ? filterVal.name : isArray(filterVal) ? (filterVal.items.find(isName)?.name || '') : ''
  const safeKey = sanitizeFilename(args.key)
  if (filter === 'DCTDecode') {
    const streamBytes = obj?.stream || null
    if (!streamBytes || streamBytes.length < 1024) return null
    return {
      filename: `page-${String(args.pageIndex + 1).padStart(4, '0')}-${safeKey}.jpg`,
      bytes: streamBytes,
      contentType: 'image/jpeg',
    }
  }

  if (filter !== 'FlateDecode') return null

  const colorspaceVal = getDictValue(dict, 'ColorSpace')
  const channels = coerceColorSpaceToChannels(deref(args.objects, colorspaceVal))
  if (channels !== 1 && channels !== 3 && channels !== 4) return null

  const decodedImage = decodeImageSampleBytes({
    objects: args.objects,
    ref: args.ref,
    dict,
    width,
    height,
    fallbackChannels: channels,
    streamDecodeCache: args.streamDecodeCache,
    imageStreamMaxDecodeBytes: args.imageStreamMaxDecodeBytes,
  })
  if (!decodedImage) return null
  const pixelBytes = decodedImage.bytes
  const effChannels = decodedImage.channels

  const rgbBytes = (() => {
    if (effChannels === 1) return pixelBytes
    if (effChannels === 3) return pixelBytes
    if (effChannels === 4) {
      const out = Buffer.alloc(width * height * 3)
      for (let i = 0, j = 0; i + 3 < pixelBytes.length && j + 2 < out.length; i += 4, j += 3) {
        const c = pixelBytes[i] / 255
        const m = pixelBytes[i + 1] / 255
        const y = pixelBytes[i + 2] / 255
        const k = pixelBytes[i + 3] / 255
        out[j] = Math.round(255 * (1 - Math.min(1, c * (1 - k) + k)))
        out[j + 1] = Math.round(255 * (1 - Math.min(1, m * (1 - k) + k)))
        out[j + 2] = Math.round(255 * (1 - Math.min(1, y * (1 - k) + k)))
      }
      return out
    }
    return pixelBytes
  })()
  const alphaBytes = readSoftMaskAlphaBytes({
    objects: args.objects,
    dict,
    width,
    height,
    streamDecodeCache: args.streamDecodeCache,
    imageStreamMaxDecodeBytes: args.imageStreamMaxDecodeBytes,
  })
  if (alphaBytes && isNearlyTransparentAlphaMask(alphaBytes)) return null

  const pngBytes = (() => {
    if (!alphaBytes) {
      return encodePng({ width, height, channels: effChannels === 1 ? 1 : 3, bytes: rgbBytes })
    }
    const rgba = Buffer.alloc(width * height * 4)
    if (effChannels === 1) {
      for (let i = 0, j = 0; i < width * height && j + 3 < rgba.length; i += 1, j += 4) {
        const gray = pixelBytes[i] || 0
        rgba[j] = gray
        rgba[j + 1] = gray
        rgba[j + 2] = gray
        rgba[j + 3] = alphaBytes[i] || 0xff
      }
      return encodePng({ width, height, channels: 4, bytes: rgba })
    }
    for (let i = 0, j = 0, k = 0; i + 2 < rgbBytes.length && j + 3 < rgba.length && k < alphaBytes.length; i += 3, j += 4, k += 1) {
      rgba[j] = rgbBytes[i]
      rgba[j + 1] = rgbBytes[i + 1]
      rgba[j + 2] = rgbBytes[i + 2]
      rgba[j + 3] = alphaBytes[k]
    }
    return encodePng({ width, height, channels: 4, bytes: rgba })
  })()
  return {
    filename: `page-${String(args.pageIndex + 1).padStart(4, '0')}-${safeKey}.png`,
    bytes: pngBytes,
    contentType: 'image/png',
  }
}

export function extractPageImages(args: {
  objects: Map<number, ParsedIndirectObject>
  resources: PdfDict | null
  contentBytes?: Buffer
  pageIndex: number
  limit?: number
  streamDecodeCache?: PdfStreamDecodeCache | null
  imageStreamMaxDecodeBytes?: number
}): NativePdfAsset[] {
  const limit = typeof args.limit === 'number' && args.limit >= 0 ? Math.floor(args.limit) : 12
  const out: NativePdfAsset[] = []
  if (limit === 0) return out
  if (!args.resources) return out

  const visited = new Set<number>()
  const seenFilename = new Set<string>()

  const pushAsset = (asset: NativePdfAsset | null) => {
    if (!asset) return
    if (out.length >= limit) return
    const key = String(asset.filename || '').trim()
    if (!key || seenFilename.has(key)) return
    seenFilename.add(key)
    out.push(asset)
  }

  const walkDoNames = (contentBytes: Buffer, resources: PdfDict | null, depth: number) => {
    if (!resources || depth > 6 || out.length >= limit) return
    const names = collectDoXObjectNames(contentBytes)
    for (const name of names) {
      if (out.length >= limit) break
      const ref = resolveXObjectRef(args.objects, resources, name)
      if (!ref || visited.has(ref.obj)) continue
      visited.add(ref.obj)
      const obj = args.objects.get(ref.obj)
      const dict = obj?.dict || null
      if (!dict) continue
      const subtype = getDictValue(dict, 'Subtype')
      if (isName(subtype) && subtype.name === 'Image') {
        pushAsset(
          extractImageAsset({
            objects: args.objects,
            ref,
            pageIndex: args.pageIndex,
            key: name,
            streamDecodeCache: args.streamDecodeCache,
            imageStreamMaxDecodeBytes: args.imageStreamMaxDecodeBytes,
          }),
        )
        continue
      }
      if (isName(subtype) && subtype.name === 'Form') {
        const formResources = (() => {
          const rv = getDictValue(dict, 'Resources')
          const dv = deref(args.objects, rv)
          return isDict(dv) ? dv : resources
        })()
        const st = readStream(args.objects, ref, args.streamDecodeCache, { maxOutputLength: 8 * 1024 * 1024, onError: 'null' })
        if (!st.decodeComplete || !st.bytes) continue
        walkDoNames(st.bytes, formResources, depth + 1)
      }
    }
  }

  const walkResourceRefs = (resources: PdfDict | null) => {
    if (!resources || out.length >= limit) return
    const refs = listResourceXObjectRefs(args.objects, resources)
    for (const ref of refs) {
      if (out.length >= limit) break
      if (visited.has(ref.obj)) continue
      visited.add(ref.obj)
      const obj = args.objects.get(ref.obj)
      const dict = obj?.dict || null
      if (!dict) continue
      const subtype = getDictValue(dict, 'Subtype')
      if (isName(subtype) && subtype.name === 'Image') {
        pushAsset(
          extractImageAsset({
            objects: args.objects,
            ref,
            pageIndex: args.pageIndex,
            key: `xobj-${ref.obj}`,
            streamDecodeCache: args.streamDecodeCache,
          }),
        )
      }
    }
  }

  const contentBytes = args.contentBytes
  if (contentBytes && contentBytes.length > 0) {
    walkDoNames(contentBytes, args.resources, 0)
  }
  if (out.length === 0) {
    walkResourceRefs(args.resources)
  }
  return out
}
