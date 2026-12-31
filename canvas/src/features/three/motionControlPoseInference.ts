import type { CompiledModel, Tensor } from '@litertjs/core'
import { MOTION_CONTROL_INPUT_SIZE, MOTION_CONTROL_LANDMARK_COUNT } from './motionControlConfig'
import type { MotionControlLandmark } from './motionControlPose'
import { clamp01, shapeMatches, sigmoid, valuesAreFinite } from './motionControlRuntimeNumbers'

type LiteRtModule = typeof import('@litertjs/core')

/** A square in the source's own pixels. It may reach past the edges; the outside reads as black. */
export type PoseSquare = Readonly<{ x: number; y: number; size: number }>
export type PoseInference = Readonly<{
  confidence: number
  /** Positions are fractions of the square and are not clamped to it. */
  landmarks: readonly MotionControlLandmark[]
  worldLandmarks: readonly MotionControlLandmark[]
}>

const processingCanvas = typeof document === 'undefined' ? null : document.createElement('canvas')
if (processingCanvas) {
  processingCanvas.width = MOTION_CONTROL_INPUT_SIZE
  processingCanvas.height = MOTION_CONTROL_INPUT_SIZE
}

function squarePixels(source: CanvasImageSource, square: PoseSquare): Float32Array | null {
  const context = processingCanvas?.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.clearRect(0, 0, MOTION_CONTROL_INPUT_SIZE, MOTION_CONTROL_INPUT_SIZE)
  context.drawImage(source, square.x, square.y, square.size, square.size, 0, 0, MOTION_CONTROL_INPUT_SIZE, MOTION_CONTROL_INPUT_SIZE)
  const rgba = context.getImageData(0, 0, MOTION_CONTROL_INPUT_SIZE, MOTION_CONTROL_INPUT_SIZE).data
  const rgb = new Float32Array(MOTION_CONTROL_INPUT_SIZE * MOTION_CONTROL_INPUT_SIZE * 3)
  for (let from = 0, to = 0; from < rgba.length; from += 4) {
    rgb[to++] = rgba[from]! / 255
    rgb[to++] = rgba[from + 1]! / 255
    rgb[to++] = rgba[from + 2]! / 255
  }
  return rgb
}

function tensorValues(tensor: Tensor): Promise<Float32Array> {
  return tensor.data().then(data => data instanceof Float32Array ? data : new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4))
}

const landmarkFromModel = (values: Float32Array, index: number): MotionControlLandmark => {
  const offset = index * 5
  return Object.freeze({
    x: values[offset]! / MOTION_CONTROL_INPUT_SIZE,
    y: values[offset + 1]! / MOTION_CONTROL_INPUT_SIZE,
    z: values[offset + 2]! / MOTION_CONTROL_INPUT_SIZE,
    visibility: sigmoid(values[offset + 3]!),
    presence: sigmoid(values[offset + 4]!),
  })
}

const worldLandmarkFromModel = (values: Float32Array, index: number): MotionControlLandmark => {
  const offset = index * 3
  return Object.freeze({ x: values[offset] || 0, y: values[offset + 1] || 0, z: values[offset + 2] || 0, visibility: 1, presence: 1 })
}

/** One pose reading from a camera frame or a still image. It returns body positions only, never who the person is. */
export async function inferPoseInSquare(
  liteRt: LiteRtModule,
  model: CompiledModel,
  source: CanvasImageSource,
  square: PoseSquare,
): Promise<PoseInference | null> {
  const pixels = squarePixels(source, square)
  if (!pixels) return null
  const input = new liteRt.Tensor(pixels, [1, MOTION_CONTROL_INPUT_SIZE, MOTION_CONTROL_INPUT_SIZE, 3])
  let outputs: Tensor[] = []
  try {
    outputs = await model.run(input) as Tensor[]
    const details = model.getOutputDetails()
    const read = (elements: number) => tensorValues(outputs[details.findIndex(item => shapeMatches(item, [1, elements]))]!)
    const [landmarkValues, worldValues, confidenceValues] = await Promise.all([read(195), read(117), read(1)])
    if (!valuesAreFinite(landmarkValues) || !valuesAreFinite(worldValues) || !valuesAreFinite(confidenceValues)) {
      throw new Error('The pose model returned non-finite tensor values.')
    }
    const landmarks = Object.freeze(Array.from({ length: MOTION_CONTROL_LANDMARK_COUNT }, (_, index) => landmarkFromModel(landmarkValues, index)))
    const worldLandmarks = Object.freeze(Array.from({ length: MOTION_CONTROL_LANDMARK_COUNT }, (_, index) => worldLandmarkFromModel(worldValues, index)))
    const visible = landmarks.reduce((sum, landmark) => sum + Math.min(landmark.visibility, landmark.presence), 0) / landmarks.length
    return Object.freeze({ confidence: Math.min(clamp01(confidenceValues[0] || 0), visible), landmarks, worldLandmarks })
  } finally {
    input.delete()
    outputs.forEach(output => output?.delete())
  }
}
