import { createOcrResult, filterLowConfidenceOcrText, normalizeOcrBlocks, normalizeOcrText, normalizeTesseractPage } from './ocrMarkdown'
import { readRasterImageBlob } from './ocrSource'
import { OCR_DEFAULT_TIMEOUT_MS, type OcrProgressHandler, type OcrResult } from './ocrTypes'

interface OcrWorker {
  recognize(image: Blob, options?: Record<string, never>, output?: { text: boolean; blocks: boolean }): Promise<{ data: unknown }>
  setParameters(params: Record<string, string | number>): Promise<unknown>
  terminate(): Promise<unknown>
}

let workerPromise: Promise<OcrWorker> | null = null
let queue: Promise<void> = Promise.resolve()
let activeWorker: OcrWorker | null = null
let activeProgress: OcrProgressHandler | null = null

const abortError = (): DOMException => new DOMException('OCR was cancelled.', 'AbortError')

const MAX_OCR_CANVAS_WIDTH = 5_120
const MAX_OCR_CANVAS_HEIGHT = 2_880
const MAX_OCR_CANVAS_PIXELS = 16_000_000

const prepareRasterImageForOcr = async (image: Blob, signal: AbortSignal): Promise<Blob> => {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return image
  const bitmap = await createImageBitmap(image)
  try {
    signal.throwIfAborted()
    const scale = Math.min(
      2,
      MAX_OCR_CANVAS_WIDTH / bitmap.width,
      MAX_OCR_CANVAS_HEIGHT / bitmap.height,
      Math.sqrt(MAX_OCR_CANVAS_PIXELS / (bitmap.width * bitmap.height)),
    )
    if (scale <= 1.01) return image
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return image
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const prepared = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    signal.throwIfAborted()
    return prepared || image
  } finally {
    bitmap.close()
  }
}

const raceWithAbort = async <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
  signal.throwIfAborted()
  if (!signal.aborted) {
    let onAbort: (() => void) | undefined
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(abortError())
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      return await Promise.race([promise, aborted])
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort)
    }
  }
  return promise
}

const loadWorker = async (): Promise<OcrWorker> => {
  if (!workerPromise) {
    workerPromise = import('tesseract.js').then(async module => {
      activeProgress?.({ status: 'Loading local OCR engine…' })
      const worker = await module.createWorker('eng', 1, {
        logger: message => activeProgress?.({ status: message.status, progress: message.progress }),
        errorHandler: () => undefined,
      }) as unknown as OcrWorker
      await worker.setParameters({
        tessedit_pageseg_mode: module.PSM.SPARSE_TEXT,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      })
      return worker
    }).catch(error => {
      workerPromise = null
      throw error
    })
  }
  return workerPromise
}

const terminateWorker = async (): Promise<void> => {
  const worker = activeWorker
  activeWorker = null
  workerPromise = null
  if (worker) await worker.terminate().catch(() => undefined)
}

const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
  const result = queue.then(task)
  queue = result.then(() => undefined, () => undefined)
  return result
}

export const recognizeRasterImageInBrowser = async (args: {
  source: string
  image?: Blob
  signal?: AbortSignal
  onProgress?: OcrProgressHandler
  timeoutMs?: number
}): Promise<OcrResult> => {
  const timeout = Math.max(1_000, Math.min(300_000, args.timeoutMs || OCR_DEFAULT_TIMEOUT_MS))
  const timeoutSignal = AbortSignal.timeout(timeout)
  const signal = args.signal ? AbortSignal.any([args.signal, timeoutSignal]) : timeoutSignal
  const started = performance.now()
  const task = enqueue(async () => {
    signal.throwIfAborted()
    const previousProgress = activeProgress
    activeProgress = args.onProgress || null
    try {
      activeProgress?.({ status: 'Reading image…', progress: 0 })
      const image = args.image || await readRasterImageBlob(args.source, signal)
      const worker = await loadWorker()
      if (signal.aborted) {
        activeWorker = worker
        await terminateWorker()
        signal.throwIfAborted()
      }
      activeWorker = worker
      const onAbort = () => { void terminateWorker() }
      signal.addEventListener('abort', onAbort, { once: true })
      activeProgress?.({ status: 'Preparing image…', progress: 0 })
      const preparedImage = await prepareRasterImageForOcr(image, signal)
      activeProgress?.({ status: 'Recognizing text locally…' })
      try {
        const { data } = await worker.recognize(preparedImage, {}, { text: true, blocks: true })
        signal.throwIfAborted()
        const page = data && typeof data === 'object' ? data as Record<string, unknown> : {}
        let blocks = normalizeTesseractPage(page)
        const text = filterLowConfidenceOcrText(page.text, blocks) || normalizeOcrText(page.text)
        if (!blocks.length && text) blocks = normalizeOcrBlocks([{ kind: 'paragraph', text }])
        activeProgress?.({ status: 'Formatting Markdown…', progress: 1 })
        return createOcrResult({ engine: 'browser', text, blocks, durationMs: performance.now() - started })
      } finally {
        signal.removeEventListener('abort', onAbort)
        if (activeWorker === worker) activeWorker = null
      }
    } finally {
      activeProgress = previousProgress
    }
  })
  return raceWithAbort(task, signal)
}

export const resetBrowserOcrForTests = async (): Promise<void> => {
  await terminateWorker()
  workerPromise = null
  queue = Promise.resolve()
  activeProgress = null
}
