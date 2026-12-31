// Find the main subject of an image on this device with a small salient-object model.
import { setOwnTransformersEngine } from '@/lib/transformersRuntime'

export const subjectModelSize = 320
// The app can be served below the site root, and its published assets follow it.
export const subjectModelUrl = (import.meta.env?.BASE_URL ?? '/') + 'assets/u2netp-309c8469.onnx'
const mean = [0.485, 0.456, 0.406], deviation = [0.229, 0.224, 0.225]

type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>

// The model reads planar RGB, scaled by the brightest value and normalized per channel.
export function subjectInput(data: Uint8ClampedArray) {
  const count = data.length / 4, input = new Float32Array(count * 3)
  let peak = 1
  for (let i = 0; i < data.length; i++) if (i % 4 < 3 && data[i] > peak) peak = data[i]
  for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++)
    input[c * count + i] = (data[i * 4 + c] / peak - mean[c]) / deviation[c]
  return input
}

// Split the model's response into subject and background. Returns null when nothing stands out.
export function subjectLevel(mask: ArrayLike<number>) {
  let low = Infinity, high = -Infinity, count = 0
  for (let i = 0; i < mask.length; i++) { low = Math.min(low, mask[i]); high = Math.max(high, mask[i]) }
  // A weak or flat response means the model saw no subject. Do not stretch noise into one.
  if (!(high >= 0.5) || high - low < 0.25) return null
  const cut = (low + high) / 2
  for (let i = 0; i < mask.length; i++) if (mask[i] >= cut) count++
  const share = count / mask.length
  return share < 0.01 ? null : { cut, share }
}

// Enough for clear edges, and well inside the size that tracing accepts for one shape.
const subjectArea = 80000
// Scale an image so that its subject covers at most `area` pixels.
export const cutoutScale = (width: number, height: number, share: number, area: number) => Math.min(1, Math.sqrt(area / (width * height * share)))

// Clear every pixel outside the subject.
export function clearBackground({ width, height, data }: Pixels, mask: ArrayLike<number>, cut: number) {
  const size = subjectModelSize
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, Math.min(size - 1, (y + 0.5) * size / height - 0.5))
    const top = Math.floor(v), below = Math.min(size - 1, top + 1), fy = v - top
    for (let x = 0; x < width; x++) {
      const u = Math.max(0, Math.min(size - 1, (x + 0.5) * size / width - 0.5))
      const left = Math.floor(u), next = Math.min(size - 1, left + 1), fx = u - left
      const value = (mask[top * size + left] * (1 - fx) + mask[top * size + next] * fx) * (1 - fy) +
        (mask[below * size + left] * (1 - fx) + mask[below * size + next] * fx) * fy
      if (value < cut) data[(y * width + x) * 4 + 3] = 0
    }
  }
}

type Session = { inputNames: readonly string[]; outputNames: readonly string[]; run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown }>> }
let session: Promise<Session> | undefined

async function openModel() {
  const runtime = await import('onnxruntime-web/wasm')
  // The engine build carries no files of its own, so name the ones this site publishes.
  setOwnTransformersEngine({ backends: { onnx: runtime.env } })
  runtime.env.wasm.numThreads = 1
  return await runtime.InferenceSession.create(subjectModelUrl, { executionProviders: ['wasm'] }) as unknown as Session
}

function draw(source: HTMLCanvasElement, width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('2D drawing is unavailable.')
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, width, height)
  return { canvas, pixels: context.getImageData(0, 0, width, height) }
}

// Returns the subject's pixels and a matching copy of the source, which itself never changes.
export async function removeImageBackground(source: HTMLCanvasElement, signal: AbortSignal) {
  const input = subjectInput(draw(source, subjectModelSize, subjectModelSize).pixels.data)
  // Keep a loaded model for the next image, and let a failed download be tried again.
  session ??= openModel().catch(cause => {
    session = undefined
    throw new Error('The subject model could not load. Check the connection and try again.', { cause })
  })
  const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  signal.throwIfAborted()
  const [{ Tensor }, model] = await Promise.race([Promise.all([import('onnxruntime-web/wasm'), session]), stopped])
  const output = await model.run({ [model.inputNames[0]]: new Tensor('float32', input, [1, 3, subjectModelSize, subjectModelSize]) })
  signal.throwIfAborted()
  const mask = output[model.outputNames[0]].data as Float32Array
  const level = subjectLevel(mask)
  if (!level) throw new Error('No clear subject found.')
  const scale = cutoutScale(source.width, source.height, level.share, subjectArea)
  const result = draw(source, Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)))
  clearBackground(result.pixels, mask, level.cut)
  return result
}
