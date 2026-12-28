import { createOcrResult, filterLowConfidenceOcrText, normalizeOcrBlocks, normalizeOcrText, normalizeTesseractPage } from './ocrMarkdown'
import { readRasterImageBlob } from './ocrSource'
import { OCR_DEFAULT_TIMEOUT_MS, type OcrBBox, type OcrProgressHandler, type OcrResult } from './ocrTypes'
import {
  correctRasterImageOrientation,
  createContrastThresholdRasterImage,
  cropRasterImageForOcr,
  rotateRasterImage,
} from './rasterImagePreprocessing'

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
const MAX_OCR_ATTEMPTS = 4
const MAX_LOW_CONFIDENCE_CROPS = 2

export type BrowserOcrProvenance = {
  attempts: number
  stages: string[]
  acceptedStage: string
  confidence: number | null
  reviewRequired: boolean
}

export type BrowserOcrResult = OcrResult & { provenance: BrowserOcrProvenance }

type BrowserOcrAttempt = {
  image: Blob
  blocks: ReturnType<typeof normalizeTesseractPage>
  text: string
  stage: string
  confidence: number | null
  score: number
}

type WeakOcrLine = {
  blockIndex: number
  lineIndex: number
  bbox: OcrBBox
  confidence: number | null
}

const confidenceFromBlocks = (blocks: BrowserOcrAttempt['blocks'], fallback?: unknown): number | null => {
  const values = blocks.flatMap(block => {
    const lines = block.lines?.map(line => line.confidence).filter((value): value is number => typeof value === 'number') || []
    if (lines.length) return lines
    return typeof block.confidence === 'number' ? [block.confidence] : []
  })
  if (values.length) return values.reduce((sum, value) => sum + value, 0) / values.length
  return typeof fallback === 'number' && Number.isFinite(fallback)
    ? Math.max(0, Math.min(100, fallback))
    : null
}

const scoreOcrText = (text: string, confidence: number | null): number => {
  if (!text) return 0
  const characters = Array.from(text)
  const alphanumeric = characters.filter(character => /[\p{L}\p{N}]/u.test(character)).length
  const density = alphanumeric / Math.max(1, characters.length)
  const confidenceScore = confidence ?? (characters.length >= 32 ? 66 : 56)
  const lengthBonus = Math.min(12, alphanumeric / 48)
  const noisePenalty = density < 0.28 ? 14 : density < 0.42 ? 6 : 0
  return confidenceScore + lengthBonus - noisePenalty
}

const shouldRetryOcr = (attempt: BrowserOcrAttempt): boolean =>
  !attempt.text || (attempt.confidence !== null ? attempt.confidence < 72 : attempt.score < 72)

const lowConfidenceLines = (blocks: BrowserOcrAttempt['blocks']): WeakOcrLine[] => blocks
  .flatMap((block, blockIndex) => (block.lines || []).flatMap((line, lineIndex) => {
    if (!line.bbox || (line.confidence !== undefined && line.confidence >= 68)) return []
    return [{ blockIndex, lineIndex, bbox: line.bbox, confidence: line.confidence ?? null }]
  }))
  .sort((left, right) => (left.confidence ?? -1) - (right.confidence ?? -1))
  .slice(0, MAX_LOW_CONFIDENCE_CROPS)

const improveOcrLineFromCrop = (
  attempt: BrowserOcrAttempt,
  target: WeakOcrLine,
  cropAttempt: BrowserOcrAttempt,
): BrowserOcrAttempt => {
  const cropLines = cropAttempt.blocks.flatMap(block => block.lines?.length
    ? block.lines
    : block.text ? [{ text: block.text, confidence: block.confidence }] : [])
    .filter(line => line.text.trim())
  if (!cropLines.length) return attempt
  const replacementConfidence = confidenceFromBlocks(cropAttempt.blocks, cropAttempt.confidence)
  if (replacementConfidence === null || replacementConfidence < Math.max(62, (target.confidence ?? 0) + 8)) return attempt

  const replacementText = cropLines.map(line => line.text.trim()).join('\n')
  const blocks = attempt.blocks.map((block, blockIndex) => {
    if (blockIndex !== target.blockIndex || !block.lines) return block
    const lines = block.lines.map((line, lineIndex) => lineIndex === target.lineIndex
      ? { ...line, text: replacementText, confidence: replacementConfidence }
      : line)
    return { ...block, lines, text: lines.map(line => line.text).join('\n') }
  })
  const text = filterLowConfidenceOcrText(blocks.map(block => block.text).filter(Boolean).join('\n'), blocks)
    || normalizeOcrText(blocks.map(block => block.text).filter(Boolean).join('\n'))
  const confidence = confidenceFromBlocks(blocks)
  return {
    ...attempt,
    blocks,
    text,
    confidence,
    score: scoreOcrText(text, confidence),
    stage: `${attempt.stage}+region-crop`,
  }
}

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
  preserveCoordinates?: boolean
  signal?: AbortSignal
  onProgress?: OcrProgressHandler
  timeoutMs?: number
}): Promise<BrowserOcrResult> => {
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
      const preparedImage = args.preserveCoordinates ? image : await prepareRasterImageForOcr(image, signal)
      try {
        const stages: string[] = []
        let attemptCount = 0
        const recognize = async (candidateImage: Blob, stage: string): Promise<BrowserOcrAttempt> => {
          signal.throwIfAborted()
          if (attemptCount >= MAX_OCR_ATTEMPTS) throw new Error('The OCR retry limit was reached.')
          attemptCount += 1
          stages.push(stage)
          activeProgress?.({ status: attemptCount === 1 ? 'Recognizing text locally…' : `Rechecking text (${stage.replaceAll('-', ' ')})…` })
          const { data } = await worker.recognize(candidateImage, {}, { text: true, blocks: true })
          signal.throwIfAborted()
          const page = data && typeof data === 'object' ? data as Record<string, unknown> : {}
          let blocks = normalizeTesseractPage(page)
          const text = filterLowConfidenceOcrText(page.text, blocks) || normalizeOcrText(page.text)
          if (!blocks.length && text) blocks = normalizeOcrBlocks([{ kind: 'paragraph', text }])
          const confidence = confidenceFromBlocks(blocks, page.confidence)
          return { image: candidateImage, blocks, text, stage, confidence, score: scoreOcrText(text, confidence) }
        }

        let baseImage = preparedImage
        let orientationStage = 'base'
        let alternateOrientation: Blob | undefined
        try {
          const oriented = args.preserveCoordinates ? null : await correctRasterImageOrientation(preparedImage, signal)
          if (oriented?.correction === 'rotated-90') {
            baseImage = oriented.image
            alternateOrientation = oriented.alternateImage
            orientationStage = 'orientation-corrected'
          }
        } catch {
          signal.throwIfAborted()
        }

        let best = await recognize(baseImage, orientationStage)
        if (shouldRetryOcr(best) && alternateOrientation && attemptCount < MAX_OCR_ATTEMPTS) {
          const candidate = await recognize(alternateOrientation, 'orientation-corrected-opposite')
          if (candidate.score > best.score) best = candidate
        } else if (!args.preserveCoordinates && shouldRetryOcr(best) && best.score < 58 && attemptCount < MAX_OCR_ATTEMPTS) {
          try {
            const upsideDown = await rotateRasterImage(preparedImage, 180, signal)
            if (upsideDown) {
              const candidate = await recognize(upsideDown, 'orientation-corrected-180')
              if (candidate.score > best.score) best = candidate
            }
          } catch {
            signal.throwIfAborted()
          }
        }

        if (shouldRetryOcr(best) && attemptCount < MAX_OCR_ATTEMPTS) {
          try {
            const thresholded = await createContrastThresholdRasterImage(best.image, signal)
            if (thresholded) {
              const candidate = await recognize(thresholded, 'contrast-threshold')
              if (candidate.score > best.score) best = candidate
            }
          } catch {
            signal.throwIfAborted()
          }
        }

        if (shouldRetryOcr(best) && attemptCount < MAX_OCR_ATTEMPTS) {
          const targets = lowConfidenceLines(best.blocks)
          for (const target of targets) {
            if (attemptCount >= MAX_OCR_ATTEMPTS) break
            try {
              const crop = await cropRasterImageForOcr(best.image, target.bbox, signal)
              if (!crop) continue
              const cropAttempt = await recognize(crop.image, 'low-confidence-crop')
              best = improveOcrLineFromCrop(best, target, cropAttempt)
            } catch {
              signal.throwIfAborted()
            }
          }
        }

        activeProgress?.({ status: 'Formatting Markdown…', progress: 1 })
        const result = createOcrResult({ engine: 'browser', text: best.text, blocks: best.blocks, durationMs: performance.now() - started })
        return {
          ...result,
          provenance: {
            attempts: attemptCount,
            stages,
            acceptedStage: best.stage,
            confidence: best.confidence,
            reviewRequired: !best.text || best.confidence === null || best.confidence < 65,
          },
        }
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
