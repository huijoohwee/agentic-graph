import { normalizeWorkspacePath } from '@/features/workspace-fs/path'
import type { WorkspaceFs } from '@/features/workspace-fs/types'
import { upsertWorkspaceChatMirrorBytes } from '@/features/workspace-fs/workspaceSeedProviderLocalIo'
import { saveWorkspaceWebsiteLocalCopy } from '@/features/workspace-fs/workspaceRevealInFileManager'
import { addBrowserOcrToMarkdownImages, MARKDOWN_IMAGE_OCR_END, MARKDOWN_IMAGE_OCR_START } from '@/lib/ocr/markdownImageOcr'
import { recognizeRasterImageInBrowser } from '@/lib/ocr/browserOcr'
import { isRasterImageSource, readRasterImageBlob, validateRasterBlob } from '@/lib/ocr/ocrSource'
import { safeWebsitePathSegment } from '@/lib/websites/websitePathUtils'
import { readWebpageIdentity, upsertWebpageIdentity, webpageImageSourceDigest } from './webpageIdentity'

const IMAGE_LINE = /^(\s*!\[[^\]]*\]\()([^)\s]+)(\)\s*)$/
const FENCE_LINE = /^\s*(`{3,}|~{3,})/
const MAX_LOCAL_ASSET_BYTES = 12 * 1024 * 1024
const MAX_OCR_SIDECAR_BYTES = 500 * 1024
const RASTER_EXTENSION = /\.(?:avif|bmp|gif|jpe?g|png|webp)$/i

const MIME_BY_EXTENSION: Record<string, string> = {
  '.avif': 'image/avif', '.bmp': 'image/bmp', '.gif': 'image/gif',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
}

const extensionMime = (extension: string): string => MIME_BY_EXTENSION[extension.toLowerCase()] || 'application/octet-stream'

const decodeProxySource = (source: string): string => {
  try {
    const url = new URL(source, 'https://local.invalid')
    if (url.pathname === '/__fetch_remote') return url.searchParams.get('url') || source
  } catch {
    return source
  }
  return source
}

const sourceExtension = (source: string): string => {
  const raw = decodeProxySource(source)
  if (raw.startsWith('data:')) {
    const mime = raw.match(/^data:([^;,]+)/i)?.[1]?.toLowerCase() || ''
    return Object.entries(MIME_BY_EXTENSION).find(([, value]) => value === mime)?.[0] || '.png'
  }
  try {
    const extension = new URL(raw, 'https://local.invalid').pathname.match(/\.(?:avif|bmp|gif|jpe?g|png|webp)$/i)?.[0] || ''
    return extension.toLowerCase()
  } catch {
    return ''
  }
}

const parentPath = (value: string): string => {
  const normalized = normalizeWorkspacePath(value)
  const index = normalized.lastIndexOf('/')
  return index > 0 ? normalized.slice(0, index) : '/'
}

const localAssetPath = (documentPath: string, source: string): string | null => {
  if (!source.startsWith('./assets/')) return null
  const normalized = normalizeWorkspacePath(`${parentPath(documentPath)}/${source.slice(2)}`)
  const prefix = `${parentPath(documentPath)}/assets/`
  return normalized.startsWith(prefix) && RASTER_EXTENSION.test(normalized) ? normalized : null
}

const websiteAssetPath = async (documentPath: string, source: string): Promise<{ workspacePath: string; relativePath: string; ocrPath: string; name: string }> => {
  const raw = decodeProxySource(source)
  const extension = sourceExtension(raw)
  let base = 'image'
  try {
    const pathname = new URL(raw, 'https://local.invalid').pathname
    base = safeWebsitePathSegment(pathname.split('/').pop()?.replace(RASTER_EXTENSION, '') || 'image')
  } catch {
    base = 'image'
  }
  const digest = await webpageImageSourceDigest(raw)
  const name = `${base}-${digest}${extension || '.png'}`
  const workspacePath = normalizeWorkspacePath(`${parentPath(documentPath)}/assets/${name}`)
  return {
    workspacePath,
    relativePath: `./assets/${name}`,
    ocrPath: workspacePath.replace(RASTER_EXTENSION, '.ocr.txt'),
    name,
  }
}

const hostAssetUrl = (workspacePath: string): string =>
  `/__codebase_asset?path=${encodeURIComponent(workspacePath.replace(/^\/+/, ''))}`

const readBoundedResponseBuffer = async (response: Response, maxBytes: number): Promise<ArrayBuffer> => {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > maxBytes) throw new Error('The saved asset exceeds the local size limit.')
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) throw new Error('The saved asset exceeds the local size limit.')
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) throw new Error('The saved asset exceeds the local size limit.')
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
  return bytes.buffer
}

const readHostBlob = async (workspacePath: string): Promise<Blob | null> => {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null
  try {
    const response = await fetch(hostAssetUrl(workspacePath), { credentials: 'same-origin' })
    if (!response.ok) return null
    const buffer = await readBoundedResponseBuffer(response, MAX_LOCAL_ASSET_BYTES)
    const mime = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    return new Blob([buffer], { type: mime && mime !== 'application/octet-stream' ? mime : extensionMime(workspacePath.match(RASTER_EXTENSION)?.[0] || '') })
  } catch {
    return null
  }
}

const readHostOcr = async (workspacePath: string): Promise<string | null> => {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null
  try {
    const response = await fetch(hostAssetUrl(workspacePath), { credentials: 'same-origin' })
    if (!response.ok) return null
    const buffer = await readBoundedResponseBuffer(response, MAX_OCR_SIDECAR_BYTES)
    const text = new TextDecoder().decode(buffer).replace(/\r\n?/g, '\n').trim()
    return text || null
  } catch {
    return null
  }
}

const mediaKeys = (workspacePath: string, name: string): string[] => [workspacePath, name, `website:${workspacePath}`]

const readLocalBlob = async (workspacePath: string, name: string): Promise<Blob | null> => {
  if (typeof window === 'undefined') return null
  try {
    const { readLocalMediaFiles } = await import('@/lib/storage/localMediaFileStore')
    const keys = mediaKeys(workspacePath, name)
    const { records, ambiguousKeys } = await readLocalMediaFiles(keys)
    if (ambiguousKeys.some(key => keys.includes(key))) return null
    const record = records.find(item => item.relativePath === workspacePath || item.keys.includes(workspacePath))
    return record?.blob || null
  } catch {
    return null
  }
}

const readLocalOcr = async (workspacePath: string, name: string): Promise<string | null> => {
  if (typeof window === 'undefined') return null
  try {
    const { readLocalMediaFiles } = await import('@/lib/storage/localMediaFileStore')
    const keys = mediaKeys(workspacePath, name)
    const { records, ambiguousKeys } = await readLocalMediaFiles(keys)
    if (ambiguousKeys.some(key => keys.includes(key))) return null
    const record = records.find(item => item.relativePath === workspacePath || item.keys.includes(workspacePath))
    if (!record || record.blob.size > MAX_OCR_SIDECAR_BYTES) return null
    const text = (await record.blob.text()).replace(/\r\n?/g, '\n').trim()
    return text || null
  } catch {
    return null
  }
}

const writeLocalBlob = async (workspacePath: string, name: string, blob: Blob): Promise<void> => {
  if (typeof window === 'undefined') return
  try {
    const { writeLocalMediaFiles } = await import('@/lib/storage/localMediaFileStore')
    await writeLocalMediaFiles([{ id: `website:${workspacePath}`, keys: mediaKeys(workspacePath, name), blob, name, relativePath: workspacePath, lastModified: Date.now() }])
  } catch {
    void 0
  }
}

const writeOcrSidecar = async (workspacePath: string, text: string, mirrorToHost: boolean): Promise<void> => {
  const name = workspacePath.split('/').pop() || 'image.ocr.txt'
  const normalized = String(text || '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) return
  if (mirrorToHost && typeof window !== 'undefined') {
    try { await saveWorkspaceWebsiteLocalCopy(workspacePath, normalized) } catch { void 0 }
  }
  await writeLocalBlob(workspacePath, name, new Blob([normalized], { type: 'text/plain;charset=utf-8' }))
}

const embeddedOcrBySource = (markdown: string): Map<string, string> => {
  const result = new Map<string, string>()
  const lines = markdown.split(/\r?\n/)
  let image = ''
  let documentFence = ''
  let insideOcr = false
  let ocrFence = ''
  let buffer: string[] = []
  for (const line of lines) {
    const fenceMatch = line.match(FENCE_LINE)
    if (documentFence) {
      if (fenceMatch && fenceMatch[1][0] === documentFence[0] && fenceMatch[1].length >= documentFence.length) documentFence = ''
      continue
    }
    if (!insideOcr) {
      if (line.trim() === MARKDOWN_IMAGE_OCR_START) {
        insideOcr = true
        ocrFence = ''
        buffer = []
        continue
      }
      if (line.trim() === MARKDOWN_IMAGE_OCR_END) { image = ''; continue }
      if (fenceMatch) { documentFence = fenceMatch[1]; continue }
      const imageMatch = line.match(IMAGE_LINE)
      if (imageMatch && isRasterImageSource(imageMatch[2])) image = imageMatch[2]
      continue
    }
    if (line.trim() === MARKDOWN_IMAGE_OCR_END) {
      if (buffer.join('\n').trim()) result.set(image, buffer.join('\n').trim())
      insideOcr = false
      image = ''
      continue
    }
    if (fenceMatch) {
      if (!ocrFence) ocrFence = fenceMatch[1]
      else if (fenceMatch[1][0] === ocrFence[0] && fenceMatch[1].length >= ocrFence.length) {
        if (buffer.join('\n').trim()) result.set(image, buffer.join('\n').trim())
        ocrFence = ''
        buffer = []
      }
      continue
    }
    if (ocrFence) buffer.push(line)
  }
  return result
}

const localizableImageLineIndexes = (lines: string[]): number[] => {
  const indexes: number[] = []
  let fence = ''
  let insideOcr = false
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const fenceMatch = line.match(FENCE_LINE)
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1]
      else if (fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = ''
      continue
    }
    if (fence) continue
    if (line.trim() === MARKDOWN_IMAGE_OCR_START) { insideOcr = true; continue }
    if (line.trim() === MARKDOWN_IMAGE_OCR_END) { insideOcr = false; continue }
    if (insideOcr) continue
    const match = line.match(IMAGE_LINE)
    if (match && isRasterImageSource(match[2])) indexes.push(index)
  }
  return indexes
}

const localizeImages = async (args: {
  documentPath: string
  markdown: string
  mirrorToHost: boolean
  signal?: AbortSignal
  onProgress?: (current: number, total: number) => void
}): Promise<{ text: string; blobs: Map<string, Blob>; paths: Map<string, { workspacePath: string; ocrPath: string; name: string }>; failed: string[] }> => {
  const lines = args.markdown.split(/(?<=\n)/)
  const candidates = new Set(localizableImageLineIndexes(lines))
  const blobs = new Map<string, Blob>()
  const paths = new Map<string, { workspacePath: string; ocrPath: string; name: string }>()
  const failed: string[] = []
  let current = 0
  const output: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const match = line.match(IMAGE_LINE)
    const source = match?.[2] || ''
    if (!candidates.has(index) || !match || !isRasterImageSource(source)) { output.push(line); continue }
    current += 1
    args.onProgress?.(current, candidates.size)
    try {
      args.signal?.throwIfAborted()
      const existingLocal = localAssetPath(args.documentPath, source)
      const asset = existingLocal
        ? { workspacePath: existingLocal, relativePath: source, ocrPath: existingLocal.replace(RASTER_EXTENSION, '.ocr.txt'), name: existingLocal.split('/').pop() || 'image' }
        : await websiteAssetPath(args.documentPath, source)
      let blob = await readHostBlob(asset.workspacePath)
      let fromHost = !!blob
      if (!blob) blob = await readLocalBlob(asset.workspacePath, asset.name)
      if (!blob && existingLocal) throw new Error('The saved local image is unavailable')
      if (!blob) blob = await readRasterImageBlob(source, args.signal || new AbortController().signal)
      if (!blob) throw new Error('Image bytes are unavailable')
      blob = await validateRasterBlob(blob)
      if (!fromHost && args.mirrorToHost) {
        const mirrored = await upsertWorkspaceChatMirrorBytes({ workspacePath: asset.workspacePath, bytes: new Uint8Array(await blob.arrayBuffer()), expectedAbsent: true })
        if (!mirrored) {
          const racedHostBlob = await readHostBlob(asset.workspacePath)
          if (racedHostBlob) {
            blob = await validateRasterBlob(racedHostBlob)
            fromHost = true
          }
        }
      }
      await writeLocalBlob(asset.workspacePath, asset.name, blob)
      blobs.set(asset.relativePath, blob)
      paths.set(asset.relativePath, asset)
      output.push(`${match[1]}${asset.relativePath}${match[3]}`)
    } catch (error) {
      if (args.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
      failed.push(source)
      output.push(line)
    }
  }
  return { text: output.join(''), blobs, paths, failed }
}

export async function materializeWebsiteDocumentAssets(args: {
  fs: WorkspaceFs
  documentPath: string
  text: string
  mirrorToHost?: boolean
  includeIdentity?: boolean
  signal?: AbortSignal
  onProgress?: (phase: string, current: number, total: number) => void
}): Promise<{ text: string; localizedImages: number; failedImages: number }> {
  let text = args.includeIdentity === false ? args.text : upsertWebpageIdentity(args.text, await readWebpageIdentity(args.text))
  if (typeof window === 'undefined') return { text, localizedImages: 0, failedImages: 0 }
  const mirrorToHost = args.mirrorToHost !== false
  const localized = await localizeImages({
    documentPath: args.documentPath,
    markdown: text,
    mirrorToHost,
    signal: args.signal,
    onProgress: (current, total) => args.onProgress?.('Saving local images', current, total),
  })
  text = localized.text
  for (const [source, ocr] of embeddedOcrBySource(text)) {
    const asset = localized.paths.get(source)
    if (!asset || await readHostOcr(asset.ocrPath) !== null || await readLocalOcr(asset.ocrPath, asset.ocrPath.split('/').pop() || '') !== null) continue
    await writeOcrSidecar(asset.ocrPath, ocr, mirrorToHost)
  }
  const result = await addBrowserOcrToMarkdownImages(text, {
    signal: args.signal,
    onProgress: progress => args.onProgress?.('Extracting image text', progress.current, progress.total),
    recognize: async ({ source, signal, timeoutMs, onProgress }) => {
      const asset = localized.paths.get(source)
      const blob = localized.blobs.get(source)
      if (!asset || !blob) throw new Error('The local image is unavailable')
      const sidecarName = asset.ocrPath.split('/').pop() || ''
      const existing = await readHostOcr(asset.ocrPath) || await readLocalOcr(asset.ocrPath, sidecarName)
      if (existing) return { text: existing, markdown: existing }
      const recognized = await recognizeRasterImageInBrowser({ source, image: blob, signal, timeoutMs, onProgress })
      await writeOcrSidecar(asset.ocrPath, recognized.text, mirrorToHost)
      return recognized
    },
  })
  return { text: result.text, localizedImages: localized.paths.size, failedImages: localized.failed.length + result.failed.length }
}
