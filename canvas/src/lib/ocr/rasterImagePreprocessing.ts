import type { OcrBBox } from './ocrTypes'

const ORIENTATION_SAMPLE_EDGE = 384
const MAX_PREPROCESS_PIXELS = 4_000_000
const MAX_CROP_PIXELS = 2_000_000
const MAX_CROP_EDGE = 3_072

export type RasterOrientation = 'none' | 'rotated-90'

export type RasterOrientationResult = {
  image: Blob
  correction: RasterOrientation
  alternateImage?: Blob
}

export type RasterCropResult = { image: Blob }

const createCanvas = (width: number, height: number): HTMLCanvasElement | null => {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(width))
  canvas.height = Math.max(1, Math.floor(height))
  return canvas
}

const canvasToPng = (canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob | null> =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted()
    canvas.toBlob(blob => {
      try {
        signal.throwIfAborted()
        resolve(blob)
      } catch (error) {
        reject(error)
      }
    }, 'image/png')
  })

const luminance = (red: number, green: number, blue: number): number =>
  Math.round(0.299 * red + 0.587 * green + 0.114 * blue)

const otsuThreshold = (histogram: Uint32Array, pixelCount: number): number => {
  let totalLuminance = 0
  for (let value = 0; value < histogram.length; value += 1) {
    totalLuminance += value * histogram[value]
  }

  let backgroundWeight = 0
  let backgroundLuminance = 0
  let bestVariance = -1
  let bestThreshold = 127
  for (let threshold = 0; threshold < histogram.length; threshold += 1) {
    backgroundWeight += histogram[threshold]
    if (backgroundWeight === 0) continue
    const foregroundWeight = pixelCount - backgroundWeight
    if (foregroundWeight === 0) break
    backgroundLuminance += threshold * histogram[threshold]
    const backgroundMean = backgroundLuminance / backgroundWeight
    const foregroundMean = (totalLuminance - backgroundLuminance) / foregroundWeight
    const variance = backgroundWeight * foregroundWeight * (backgroundMean - foregroundMean) ** 2
    if (variance > bestVariance) {
      bestVariance = variance
      bestThreshold = threshold
    }
  }
  return Math.max(48, Math.min(220, bestThreshold))
}

const projectionVariance = (counts: Uint32Array, divisor: number): number => {
  if (!counts.length || divisor <= 0) return 0
  let total = 0
  for (const count of counts) total += count
  const mean = total / counts.length
  let squared = 0
  for (const count of counts) squared += (count - mean) ** 2
  return squared / counts.length / (divisor * divisor)
}

const rotateBitmap = async (
  bitmap: ImageBitmap,
  degrees: 90 | 180 | 270,
  signal: AbortSignal,
): Promise<Blob | null> => {
  const swapsDimensions = degrees === 90 || degrees === 270
  const canvas = createCanvas(swapsDimensions ? bitmap.height : bitmap.width, swapsDimensions ? bitmap.width : bitmap.height)
  const context = canvas?.getContext('2d', { alpha: false })
  if (!canvas || !context) return null
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  if (degrees === 90) {
    context.translate(canvas.width, 0)
    context.rotate(Math.PI / 2)
  } else if (degrees === 270) {
    context.translate(0, canvas.height)
    context.rotate(-Math.PI / 2)
  } else {
    context.translate(canvas.width, canvas.height)
    context.rotate(Math.PI)
  }
  context.drawImage(bitmap, 0, 0)
  return await canvasToPng(canvas, signal)
}

const estimateQuarterTurn = (bitmap: ImageBitmap): 0 | 90 => {
  const scale = Math.min(1, ORIENTATION_SAMPLE_EDGE / bitmap.width, ORIENTATION_SAMPLE_EDGE / bitmap.height)
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = createCanvas(width, height)
  const context = canvas?.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!canvas || !context) return 0

  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(bitmap, 0, 0, width, height)
  const data = context.getImageData(0, 0, width, height).data
  const histogram = new Uint32Array(256)
  const values = new Uint8Array(width * height)
  let total = 0
  for (let pixel = 0, offset = 0; pixel < values.length; pixel += 1, offset += 4) {
    const gray = luminance(data[offset], data[offset + 1], data[offset + 2])
    values[pixel] = gray
    histogram[gray] += 1
    total += gray
  }

  const threshold = otsuThreshold(histogram, values.length)
  const darkBackground = total / Math.max(1, values.length) < 128
  const rows = new Uint32Array(height)
  const columns = new Uint32Array(width)
  for (let y = 0, pixel = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, pixel += 1) {
      const foreground = darkBackground ? values[pixel] > threshold : values[pixel] < threshold
      if (foreground) {
        rows[y] += 1
        columns[x] += 1
      }
    }
  }

  const horizontalScore = projectionVariance(rows, width)
  const verticalScore = projectionVariance(columns, height)
  return verticalScore > 0.035 && verticalScore > horizontalScore * 1.65 ? 90 : 0
}

export const correctRasterImageOrientation = async (
  image: Blob,
  signal: AbortSignal,
): Promise<RasterOrientationResult> => {
  signal.throwIfAborted()
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return { image, correction: 'none' }
  }

  const bitmap = await createImageBitmap(image)
  try {
    signal.throwIfAborted()
    const quarterTurn = estimateQuarterTurn(bitmap)
    if (quarterTurn === 0) {
      return { image, correction: 'none' }
    }

    const rotated = await rotateBitmap(bitmap, 90, signal)
    if (!rotated) return { image, correction: 'none' }
    const alternateImage = await rotateBitmap(bitmap, 270, signal) || undefined
    return { image: rotated, alternateImage, correction: 'rotated-90' }
  } finally {
    bitmap.close()
  }
}

export const rotateRasterImage = async (
  image: Blob,
  degrees: 180,
  signal: AbortSignal,
): Promise<Blob | null> => {
  signal.throwIfAborted()
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  const bitmap = await createImageBitmap(image)
  try {
    signal.throwIfAborted()
    return await rotateBitmap(bitmap, degrees, signal)
  } finally {
    bitmap.close()
  }
}

export const createContrastThresholdRasterImage = async (
  image: Blob,
  signal: AbortSignal,
): Promise<Blob | null> => {
  signal.throwIfAborted()
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  const bitmap = await createImageBitmap(image)
  try {
    signal.throwIfAborted()
    const scale = Math.min(1, Math.sqrt(MAX_PREPROCESS_PIXELS / (bitmap.width * bitmap.height)))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = createCanvas(width, height)
    const context = canvas?.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!canvas || !context) return null
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)

    const imageData = context.getImageData(0, 0, width, height)
    const pixels = imageData.data
    const histogram = new Uint32Array(256)
    let total = 0
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const gray = luminance(pixels[offset], pixels[offset + 1], pixels[offset + 2])
      histogram[gray] += 1
      total += gray
    }
    const threshold = otsuThreshold(histogram, width * height)
    const darkBackground = total / Math.max(1, width * height) < 112
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const gray = luminance(pixels[offset], pixels[offset + 1], pixels[offset + 2])
      const stretched = Math.max(0, Math.min(255, Math.round((gray - 128) * 1.45 + 128)))
      const foreground = darkBackground ? stretched > threshold : stretched < threshold
      const value = foreground ? 0 : 255
      pixels[offset] = value
      pixels[offset + 1] = value
      pixels[offset + 2] = value
      pixels[offset + 3] = 255
    }
    context.putImageData(imageData, 0, 0)
    return await canvasToPng(canvas, signal)
  } finally {
    bitmap.close()
  }
}

export const cropRasterImageForOcr = async (
  image: Blob,
  bounds: OcrBBox,
  signal: AbortSignal,
): Promise<RasterCropResult | null> => {
  signal.throwIfAborted()
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  const bitmap = await createImageBitmap(image)
  try {
    signal.throwIfAborted()
    const padX = Math.max(8, Math.round(bounds.width * 0.12))
    const padY = Math.max(8, Math.round(bounds.height * 0.3))
    const left = Math.max(0, Math.floor(bounds.left - padX))
    const top = Math.max(0, Math.floor(bounds.top - padY))
    const right = Math.min(bitmap.width, Math.ceil(bounds.left + bounds.width + padX))
    const bottom = Math.min(bitmap.height, Math.ceil(bounds.top + bounds.height + padY))
    const sourceWidth = right - left
    const sourceHeight = bottom - top
    if (sourceWidth < 8 || sourceHeight < 8) return null

    const scale = Math.min(
      2,
      MAX_CROP_EDGE / sourceWidth,
      MAX_CROP_EDGE / sourceHeight,
      Math.sqrt(MAX_CROP_PIXELS / (sourceWidth * sourceHeight)),
    )
    const width = Math.max(1, Math.round(sourceWidth * scale))
    const height = Math.max(1, Math.round(sourceHeight * scale))
    const canvas = createCanvas(width, height)
    const context = canvas?.getContext('2d', { alpha: false })
    if (!canvas || !context) return null
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, left, top, sourceWidth, sourceHeight, 0, 0, width, height)
    const cropped = await canvasToPng(canvas, signal)
    return cropped ? { image: cropped } : null
  } finally {
    bitmap.close()
  }
}
