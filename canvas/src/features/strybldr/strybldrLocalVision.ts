import { hashText } from '@/features/parsers/hash'
import type { MotionControlLandmark } from '@/features/three/motionControlPose'
import type { StrybldrBox, StrybldrElement } from './strybldrTypes'

const DETR_MODEL_ID = 'Xenova/detr-resnet-50'
const DETR_MODEL_REVISION = '8be7ab59ff663484ee9ba2e8d8f267330d5ad03e'
const DETECTION_THRESHOLD = 0.7
const MAX_IMAGE_SIDE = 1600
export const STRYBLDR_MAX_OBJECTS = 12

type DetrDetection = { label?: string; score?: number; box?: Partial<Record<'xmin' | 'ymin' | 'xmax' | 'ymax', number>> }
type DetrDetector = (input: HTMLCanvasElement, options: { threshold: number; percentage: true }) => Promise<DetrDetection[]>
type PoseReading = Readonly<{ confidence: number; landmarks: readonly MotionControlLandmark[] }>
type PoseReader = Readonly<{
  read: (image: HTMLCanvasElement, square: { x: number; y: number; size: number }) => Promise<PoseReading | null>
  close: () => void
}>
export type StrybldrImageObjects = Readonly<{ elements: readonly StrybldrElement[]; poseError: string | null }>

let detectorPromise: Promise<DetrDetector> | null = null

const shortHash = (value: string): string => hashText(value).slice(0, 12)

const clamp01 = (value: unknown): number => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0
}

const loadDetector = (): Promise<DetrDetector> => {
  detectorPromise ||= (async () => {
    const [transformers, { setOwnTransformersEngine }] = await Promise.all([
      import('@huggingface/transformers'),
      import('@/lib/transformersRuntime'),
    ])
    setOwnTransformersEngine(transformers.env)
    const pipeline = transformers.pipeline as unknown as (
      task: 'object-detection', model: string, options: { revision: string; dtype: 'q8' },
    ) => Promise<DetrDetector>
    return pipeline('object-detection', DETR_MODEL_ID, { revision: DETR_MODEL_REVISION, dtype: 'q8' })
  })().catch(error => {
    // A failed download must not block the next try.
    detectorPromise = null
    throw error
  })
  return detectorPromise
}

export async function runStrybldrDetrObjectDetection(args: {
  image: HTMLCanvasElement
  sourceUnitId: string
  threshold?: number
  loadDetector?: () => Promise<DetrDetector>
}): Promise<StrybldrElement[]> {
  const detector = await (args.loadDetector || loadDetector)()
  const found = await detector(args.image, { threshold: args.threshold ?? DETECTION_THRESHOLD, percentage: true })
  return found
    .filter(item => item.box && String(item.label || '').trim())
    .sort((a, b) => clamp01(b.score) - clamp01(a.score))
    .slice(0, STRYBLDR_MAX_OBJECTS)
    .map((item, index): StrybldrElement => {
      const label = String(item.label).trim()
      return {
        id: `strybldr-el-${shortHash(`${args.sourceUnitId}:detr:${label}:${index}`)}`,
        sourceUnitId: args.sourceUnitId,
        label,
        confidence: clamp01(item.score),
        sourceBox: {
          xmin: clamp01(item.box!.xmin),
          ymin: clamp01(item.box!.ymin),
          xmax: clamp01(item.box!.xmax),
          ymax: clamp01(item.box!.ymax),
          unit: 'percentage',
        },
        evidenceKind: 'local-object-detection',
        provider: 'transformers-detr',
        order: index + 1,
        summary: `${label} detected locally with DETR.`,
        action: `Treat ${label} as an editable storyboard element.`,
        prompt: `Animate the detected ${label} while preserving its relative position in the source image.`,
      }
    })
}

/** The pose model expects a square with some room around the person. */
const squareAround = (box: StrybldrBox, width: number, height: number) => {
  const size = Math.max((box.xmax - box.xmin) * width, (box.ymax - box.ymin) * height) * 1.25
  return { x: (box.xmin + box.xmax) / 2 * width - size / 2, y: (box.ymin + box.ymax) / 2 * height - size / 2, size }
}

/** The same model that Motion Control uses for the camera, opened without the camera. */
const openPoseReader = async (): Promise<PoseReader> => {
  const [{ compileMotionControlPoseModel, loadMotionControlLiteRt, validateMotionControlPoseModel }, { inferPoseInSquare }] = await Promise.all([
    import('@/features/three/motionControlRuntime'),
    import('@/features/three/motionControlPoseInference'),
  ])
  const liteRt = await loadMotionControlLiteRt()
  const { model } = await compileMotionControlPoseModel('wasm')
  try {
    validateMotionControlPoseModel(model)
  } catch (error) {
    model.delete()
    throw error
  }
  return { read: (image, square) => inferPoseInSquare(liteRt, model, image, square), close: () => model.delete() }
}

/** Adds posture to detected people. It never derives identity, face, age, gender, or emotion. */
export async function addStrybldrPersonGeometry(args: {
  image: HTMLCanvasElement
  elements: readonly StrybldrElement[]
  openPoseReader?: () => Promise<PoseReader>
}): Promise<StrybldrElement[]> {
  const isPerson = (element: StrybldrElement) => element.label === 'person' && !!element.sourceBox
  if (!args.elements.some(isPerson)) return [...args.elements]
  const [{ describeMotionControlPosture }, reader] = await Promise.all([
    import('@/features/three/motionControlPose'),
    (args.openPoseReader || openPoseReader)(),
  ])
  try {
    const next: StrybldrElement[] = []
    for (const element of args.elements) {
      const pose = isPerson(element)
        ? await reader.read(args.image, squareAround(element.sourceBox!, args.image.width, args.image.height))
        : null
      const posture = pose && describeMotionControlPosture(pose)
      next.push(posture ? {
        ...element,
        evidenceKind: 'local-human-geometry',
        provider: 'litert-blazepose',
        summary: `Person, ${posture}. Posture was read locally, without identity.`,
        action: 'Use pose and placement only; do not infer identity.',
        prompt: `Animate the person (${posture}) while preserving pose and relative position in the source image.`,
      } : element)
    }
    return next
  } finally {
    reader.close()
  }
}

const untilAborted = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => new Promise((resolve, reject) => {
  const abort = () => reject(signal.reason)
  if (signal.aborted) return abort()
  signal.addEventListener('abort', abort, { once: true })
  work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
})

/** Finds objects and people's posture in one imported image. The image stays on this device. */
export async function findStrybldrImageObjects(args: {
  sourceUrl: string
  sourceUnitId: string
  signal: AbortSignal
}): Promise<StrybldrImageObjects> {
  const { loadSourceImage } = await import('@/features/xr-v2/semanticImagePerceptionClient')
  // An image element, not fetch: the site's security policy refuses to fetch a local file's blob: address.
  const source = await loadSourceImage(args.sourceUrl, args.signal)
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(source.naturalWidth, source.naturalHeight))
  const image = document.createElement('canvas')
  image.width = Math.max(1, Math.round(source.naturalWidth * scale))
  image.height = Math.max(1, Math.round(source.naturalHeight * scale))
  const context = image.getContext('2d')
  if (!context) throw new Error('2D drawing is unavailable.')
  context.drawImage(source, 0, 0, image.width, image.height)
  const elements = await untilAborted(runStrybldrDetrObjectDetection({ image, sourceUnitId: args.sourceUnitId }), args.signal)
  try {
    return { elements: await untilAborted(addStrybldrPersonGeometry({ image, elements }), args.signal), poseError: null }
  } catch (error) {
    args.signal.throwIfAborted()
    // The objects are still good without posture.
    return { elements, poseError: error instanceof Error ? error.message : String(error) }
  }
}
