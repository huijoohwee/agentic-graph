import { createOcrResult, normalizeOcrBlocks, normalizeOcrText } from './ocrMarkdown'
import { readRasterImageBlob } from './ocrSource'
import { OCR_DEFAULT_TIMEOUT_MS, type OcrProgressHandler, type OcrResult } from './ocrTypes'

const DEFAULT_LAYOUT_ENDPOINT = 'http://127.0.0.1:8765/ocr'
const MAX_LAYOUT_RESPONSE_BYTES = 4 * 1024 * 1024
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

export const resolveLayoutOcrEndpoint = (configured?: string): string => {
  const raw = String(configured || DEFAULT_LAYOUT_ENDPOINT).trim()
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('The layout OCR endpoint is invalid.')
  }
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname) || url.username || url.password || url.pathname !== '/ocr' || url.search || url.hash) {
    throw new Error('Layout OCR only permits a loopback HTTP endpoint at /ocr. No remote fallback is available.')
  }
  return url.toString()
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

export const parseLayoutOcrResponse = (value: unknown, durationMs: number): OcrResult => {
  const envelope = asRecord(value)
  if (!envelope || envelope.ok !== true) {
    const message = normalizeOcrText(asRecord(envelope)?.error).slice(0, 500)
    throw new Error(message || 'The local layout OCR sidecar rejected the request.')
  }
  const raw = asRecord(envelope.result)
  if (!raw) throw new Error('The local layout OCR sidecar returned an invalid result.')
  const blocks = normalizeOcrBlocks(raw.blocks)
  const text = normalizeOcrText(raw.text) || blocks.map(block => block.text).join('\n\n')
  const markdown = normalizeOcrText(raw.markdown) || text
  if (!text && !markdown) throw new Error('No text was detected by layout OCR.')
  return createOcrResult({ engine: 'layout', text, markdown, blocks, durationMs })
}

const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

const readLayoutResponse = async (response: Response, signal: AbortSignal): Promise<unknown> => {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > MAX_LAYOUT_RESPONSE_BYTES) throw new Error('The layout OCR response exceeded the 4 MB limit.')
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > MAX_LAYOUT_RESPONSE_BYTES) throw new Error('The layout OCR response exceeded the 4 MB limit.')
    try {
      return JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      throw new Error('The local layout OCR sidecar returned malformed JSON.')
    }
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
      if (total > MAX_LAYOUT_RESPONSE_BYTES) throw new Error('The layout OCR response exceeded the 4 MB limit.')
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
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error('The local layout OCR sidecar returned malformed JSON.')
  }
}

export const recognizeRasterImageWithLayout = async (args: {
  source: string
  signal?: AbortSignal
  onProgress?: OcrProgressHandler
  timeoutMs?: number
}): Promise<OcrResult> => {
  const started = performance.now()
  const endpoint = resolveLayoutOcrEndpoint(import.meta.env.VITE_OCR_LAYOUT_ENDPOINT)
  const timeout = Math.max(5_000, Math.min(300_000, args.timeoutMs || OCR_DEFAULT_TIMEOUT_MS * 2))
  const timeoutSignal = AbortSignal.timeout(timeout)
  const signal = args.signal ? AbortSignal.any([args.signal, timeoutSignal]) : timeoutSignal
  args.onProgress?.({ status: 'Reading image for layout OCR…', progress: 0.1 })
  const image = await readRasterImageBlob(args.source, signal)
  const bytes = new Uint8Array(await image.arrayBuffer())
  args.onProgress?.({ status: 'Running local layout reconstruction…', progress: 0.35 })
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Agentic-OCR': 'layout-v1' },
      body: JSON.stringify({ image: encodeBase64(bytes), mime: image.type || 'application/octet-stream' }),
      signal,
    })
  } catch {
    signal.throwIfAborted()
    throw new Error('The local layout OCR sidecar is unavailable. Start it with npm run ocr:layout:serve.')
  }
  if (!response.ok) throw new Error(`The local layout OCR sidecar is unavailable (${response.status}). Start it with npm run ocr:layout:serve.`)
  const payload = await readLayoutResponse(response, signal)
  args.onProgress?.({ status: 'Formatting layout Markdown…', progress: 0.95 })
  return parseLayoutOcrResponse(payload, performance.now() - started)
}
