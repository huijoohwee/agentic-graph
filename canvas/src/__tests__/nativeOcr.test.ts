import fs from 'node:fs'
import path from 'node:path'
import { createOcrResult, filterLowConfidenceOcrText, normalizeOcrBlocks, normalizeOcrText, normalizeTesseractPage } from '@/lib/ocr/ocrMarkdown'
import { isRasterImageSource, readRasterImageBlob } from '@/lib/ocr/ocrSource'
import { parseLayoutOcrResponse, resolveLayoutOcrEndpoint } from '@/lib/ocr/layoutOcrClient'
import { OCR_MAX_OUTPUT_CHARS, OCR_MAX_SOURCE_BYTES } from '@/lib/ocr/ocrTypes'

const rootDir = process.cwd()
const readSource = (...parts: string[]): string => fs.readFileSync(path.resolve(rootDir, ...parts), 'utf8')

export async function testNativeOcrSourceClassificationAndByteBounds(): Promise<void> {
  for (const source of [
    'https://example.test/image.png',
    '/workspace/photo.jpg?version=2',
    '/__fetch_remote?url=https%3A%2F%2Fexample.test%2Fphoto.webp',
    'data:image/png;base64,AAAA',
  ]) {
    if (!isRasterImageSource(source)) throw new Error(`Expected raster classification for ${source}`)
  }
  for (const source of ['', 'https://example.test/icon.svg', 'data:image/svg+xml;base64,AAAA', 'https://example.test/page']) {
    if (isRasterImageSource(source)) throw new Error(`Expected non-raster classification for ${source}`)
  }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=', 'base64')
  const previousFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } })
    const blob = await readRasterImageBlob('https://example.test/pixel.png', new AbortController().signal)
    if (blob.size !== png.byteLength || blob.type !== 'image/png') throw new Error('Expected bounded raster bytes to be preserved')
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'image/png' } })
    let invalidRejected = false
    try { await readRasterImageBlob('https://example.test/invalid.png', new AbortController().signal) } catch { invalidRejected = true }
    if (!invalidRejected) throw new Error('Expected invalid image magic bytes to be rejected')
    globalThis.fetch = async () => new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': String(OCR_MAX_SOURCE_BYTES + 1) } })
    let oversizedRejected = false
    try { await readRasterImageBlob('https://example.test/large.png', new AbortController().signal) } catch { oversizedRejected = true }
    if (!oversizedRejected) throw new Error('Expected declared oversized images to be rejected before reading')
  } finally {
    globalThis.fetch = previousFetch
  }
}

export async function testNativeOcrCrossOriginUsesSameOriginProxy(): Promise<void> {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=', 'base64')
  const previousFetch = globalThis.fetch
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  let requested = ''
  try {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: 'http://localhost:5173/', origin: 'http://localhost:5173' } })
    globalThis.fetch = async input => {
      requested = String(input)
      return new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } })
    }
    await readRasterImageBlob('https://example.test/pixel.png?version=2', new AbortController().signal)
    if (requested !== '/__fetch_remote?url=https%3A%2F%2Fexample.test%2Fpixel.png%3Fversion%3D2') {
      throw new Error('Expected cross-origin raster OCR to use the same-origin fetch proxy')
    }
  } finally {
    globalThis.fetch = previousFetch
    if (previousLocation) Object.defineProperty(globalThis, 'location', previousLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
}

export function testNativeOcrMarkdownReconstructionAndOutputBounds(): void {
  const blocks = normalizeTesseractPage({
    text: 'Quarterly Report\nRevenue increased.\nCosts remained stable.',
    blocks: [
      {
        text: 'Quarterly Report',
        confidence: 96,
        bbox: { x0: 10, y0: 10, x1: 210, y1: 50 },
        paragraphs: [{ lines: [{ text: 'Quarterly Report', confidence: 96, bbox: { x0: 10, y0: 10, x1: 210, y1: 50 } }] }],
      },
      {
        text: 'Revenue increased.\nCosts remained stable.',
        confidence: 91,
        bbox: { x0: 10, y0: 80, x1: 260, y1: 120 },
        paragraphs: [{ lines: [
          { text: 'Revenue increased.', confidence: 92, bbox: { x0: 10, y0: 80, x1: 180, y1: 96 } },
          { text: 'Costs remained stable.', confidence: 90, bbox: { x0: 10, y0: 102, x1: 220, y1: 118 } },
        ] }],
      },
    ],
  })
  const result = createOcrResult({ engine: 'browser', blocks, durationMs: 12.4 })
  if (blocks.length !== 2) throw new Error('Expected two normalized OCR blocks')
  if (!/^#{1,2} Quarterly Report/.test(result.markdown)) throw new Error('Expected heading reconstruction from line geometry')
  if (!result.markdown.includes('Revenue increased. Costs remained stable.')) throw new Error('Expected nearby lines to form one paragraph')
  if (result.durationMs !== 12) throw new Error('Expected duration rounding')
  if (normalizeOcrText('Title\n\n—\n\n~~~\n\nBody') !== 'Title\n\nBody') throw new Error('Expected punctuation-only OCR noise to be removed')
  const filtered = filterLowConfidenceOcrText('Title\nx\nBody', normalizeOcrBlocks([{ kind: 'paragraph', text: 'Title\nx\nBody', lines: [
    { text: 'Title', confidence: 96 },
    { text: 'x', confidence: 20 },
    { text: 'Body', confidence: 92 },
  ] }]))
  if (filtered !== 'Title\nBody') throw new Error('Expected low-confidence OCR noise to be removed without losing confident text')
  if (normalizeOcrText('x'.repeat(OCR_MAX_OUTPUT_CHARS + 10)).length !== OCR_MAX_OUTPUT_CHARS) throw new Error('Expected OCR output cap')
  const invalid = normalizeTesseractPage({ blocks: [{ text: 'bad', paragraphs: [{ lines: [{ text: 'bad', bbox: { x0: 5, y0: 5, x1: 1, y1: 2 } }] }] }] })
  if (invalid[0]?.lines?.[0]?.bbox) throw new Error('Expected invalid bounding boxes to be discarded')
}

export function testNativeOcrLayoutEndpointAndResponseValidation(): void {
  if (resolveLayoutOcrEndpoint() !== 'http://127.0.0.1:8765/ocr') throw new Error('Expected loopback default endpoint')
  if (resolveLayoutOcrEndpoint('http://localhost:9000/ocr') !== 'http://localhost:9000/ocr') throw new Error('Expected loopback override')
  for (const endpoint of [
    'https://127.0.0.1:8765/ocr',
    'http://example.test/ocr',
    'http://127.0.0.1:8765/other',
    'http://user:pass@127.0.0.1:8765/ocr',
    'not a url',
  ]) {
    let rejected = false
    try { resolveLayoutOcrEndpoint(endpoint) } catch { rejected = true }
    if (!rejected) throw new Error(`Expected endpoint rejection for ${endpoint}`)
  }
  const parsed = parseLayoutOcrResponse({ ok: true, result: { markdown: '# Title\n\nBody', text: 'Title\n\nBody', blocks: [] } }, 25)
  if (parsed.engine !== 'layout' || parsed.markdown !== '# Title\n\nBody' || parsed.durationMs !== 25) throw new Error('Expected validated layout result')
  for (const payload of [{ ok: false, error: 'sidecar unavailable' }, { ok: true }, { ok: true, result: { markdown: '', text: '' } }]) {
    let rejected = false
    try { parseLayoutOcrResponse(payload, 0) } catch { rejected = true }
    if (!rejected) throw new Error('Expected malformed layout response rejection')
  }
}

export function testNativeOcrEnginesAreLazyAndImageWired(): void {
  const renderer = readSource('src', 'lib', 'markdown-core', 'ui', 'MarkdownInlineRenderer.impl.tsx')
  const panel = readSource('src', 'lib', 'markdown-core', 'ui', 'MarkdownImageOcr.tsx')
  const browserRuntime = readSource('src', 'lib', 'ocr', 'browserOcr.ts')
  const layoutClient = readSource('src', 'lib', 'ocr', 'layoutOcrClient.ts')
  const sidecar = readSource('scripts', 'paddle_ocr_sidecar.py')
  const packageJson = JSON.parse(readSource('package.json')) as { dependencies?: Record<string, string> }
  if (!renderer.includes('<MarkdownImageOcr') || !renderer.includes('src={src}')) throw new Error('Expected OCR action on rendered Markdown images')
  if (!panel.includes("import('@/lib/ocr/browserOcr')") || !panel.includes("import('@/lib/ocr/layoutOcrClient')")) throw new Error('Expected both OCR engines to load on demand')
  if (browserRuntime.includes("from 'tesseract.js'") || !browserRuntime.includes("import('tesseract.js')")) throw new Error('Expected Tesseract.js to remain a lazy dependency')
  if (!browserRuntime.includes('module.PSM.SPARSE_TEXT') || !browserRuntime.includes("preserve_interword_spaces: '1'")) throw new Error('Expected sparse slide-text segmentation')
  if (!browserRuntime.includes('MAX_OCR_CANVAS_PIXELS = 16_000_000') || !browserRuntime.includes("context.imageSmoothingQuality = 'high'")) throw new Error('Expected bounded high-resolution OCR preprocessing')
  if (!sidecar.includes('ThreadingHTTPServer(("127.0.0.1", port)')) throw new Error('Expected the layout sidecar to bind loopback only')
  if (!sidecar.includes('def validate_request') || sidecar.split('error = self.validate_request()').length !== 3) throw new Error('Expected preflight and POST requests to share loopback guards')
  if (!sidecar.includes('X-Agentic-OCR')) throw new Error('Expected the sidecar CSRF header contract')
  if (!layoutClient.includes('response.body.getReader()') || !layoutClient.includes('total > MAX_LAYOUT_RESPONSE_BYTES')) throw new Error('Expected streamed layout response bounds')
  if (packageJson.dependencies?.['tesseract.js'] !== '7.0.0') throw new Error('Expected the browser OCR engine version to remain pinned')
}
