// Quantize flat diagram colors while keeping the dominant background and ink separate.
type RGB = [number, number, number]
const luminance = ([r, g, b]: RGB) => r * .3 + g * .59 + b * .11
const distance = (a: RGB, b: RGB) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2
export const rgbHex = (rgb: RGB) => '#' + rgb.map(n => Math.round(n).toString(16).padStart(2, '0')).join('')
const bin = (r: number, g: number, b: number) => (r >> 3) << 10 | (g >> 3) << 5 | b >> 3

// A cut-out has no page behind it. Only its darkest tones are ink, and every other tone keeps a color.
export function imageSketchPalette(data: Uint8ClampedArray, width: number, cutout = false) {
  const counts = new Uint32Array(32768)
  const sums = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)]
  let transparent = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i+3] < 128) { transparent++; continue }
    const k = bin(data[i], data[i+1], data[i+2])
    counts[k]++
    for (let c = 0; c < 3; c++) sums[c][k] += data[i+c]
  }
  const colors: RGB[] = Array.from(counts, (n, k) => n
    ? [sums[0][k]/n, sums[1][k]/n, sums[2][k]/n] : [0, 0, 0])
  let dominant = 0
  for (let k = 1; k < counts.length; k++) if (counts[k] > counts[dominant]) dominant = k
  const transparentBackground = cutout || transparent > counts[dominant]
  const background: RGB = transparentBackground ? [255, 255, 255] : colors[dominant]
  const bgLum = luminance(background)
  const ink = (rgb: RGB) => cutout ? luminance(rgb) < 56 : bgLum >= 128 ? bgLum - luminance(rgb) >= 70 : luminance(rgb) - bgLum >= 70
  const candidates = Array.from(counts.keys()).filter(k => counts[k] >= 12 && !ink(colors[k]))
  const palette: RGB[] = [background]
  // Select frequently occurring colors far from the existing palette.
  const nearest = new Float64Array(counts.length).fill(Infinity)
  for (let step = 0; step < 12; step++) {
    let best = -1, score = 0
    const last = palette[palette.length - 1]
    for (const k of candidates) {
      // The page color only holds the first slot of a cut-out, so white parts still earn their own color.
      const first = cutout && step === 0
      if (!first) nearest[k] = Math.min(nearest[k], distance(colors[k], last))
      const value = first ? counts[k] : counts[k] * nearest[k]
      if (nearest[k] >= 10**2 && value > score) { best = k; score = value }
    }
    if (best < 0) break
    palette.push(colors[best])
  }
  const lookup = new Uint8Array(counts.length)
  for (let k = 0; k < counts.length; k++) {
    if (!counts[k]) continue
    if (ink(colors[k])) { lookup[k] = 1; continue }
    let index = 0, best = cutout ? Infinity : distance(colors[k], background)
    for (let j = 1; j < palette.length; j++) {
      const d = distance(colors[k], palette[j])
      if (d < best) { index = j; best = d }
    }
    lookup[k] = index ? index + 1 : 0
  }
  const labels = new Uint8Array(data.length / 4)
  for (let i = 0; i < labels.length; i++) {
    const p = i * 4
    if (data[p+3] >= 128) labels[i] = lookup[bin(data[p], data[p+1], data[p+2])]
  }
  return { labels: cutout ? smoothLabels(labels, width) : labels, colors: palette.map(rgbHex), background: transparentBackground ? null : rgbHex(background) }
}

// Give each pixel the most common label around it, so shading does not break a subject into specks.
function smoothLabels(source: Uint8Array, width: number) {
  let labels = source
  const votes = new Uint8Array(256)
  for (let pass = 0; pass < 3; pass++) {
    const next = labels.slice()
    for (let i = width; i < labels.length - width; i++) {
      if (!labels[i] || i % width === 0 || i % width === width - 1) continue
      let best = labels[i]
      votes[best] = 1
      for (let y = -width; y <= width; y += width) for (let x = -1; x <= 1; x++) {
        const label = labels[i + y + x]
        if (label && ++votes[label] > votes[best]) best = label
      }
      next[i] = best
      for (let y = -width; y <= width; y += width) for (let x = -1; x <= 1; x++) votes[labels[i + y + x]] = 0
    }
    labels = next
  }
  return labels
}

export function imageInkColor(pixels: number[], data: Uint8ClampedArray, stride: number) {
  const bins = new Uint32Array(256)
  const offset = (pixel: number) => ((Math.floor(pixel / stride) - 1) * (stride - 2) + pixel % stride - 1) * 4
  const light = (i: number) => Math.round(data[i] * .3 + data[i+1] * .59 + data[i+2] * .11)
  for (const pixel of pixels) bins[light(offset(pixel))]++
  let cutoff = 0, count = 0
  while (cutoff < 255 && count + bins[cutoff] < pixels.length * .25) count += bins[cutoff++]
  let r = 0, g = 0, b = 0
  count = 0
  for (const pixel of pixels) {
    const i = offset(pixel)
    if (light(i) > cutoff) continue
    r += data[i]; g += data[i+1]; b += data[i+2]; count++
  }
  return rgbHex([r/count, g/count, b/count])
}

export function averageColor(pixels: number[], data: Uint8ClampedArray, stride: number) {
  const sum: RGB = [0, 0, 0]
  for (const pixel of pixels) {
    const i = ((Math.floor(pixel / stride) - 1) * (stride - 2) + pixel % stride - 1) * 4
    for (let c = 0; c < 3; c++) sum[c] += data[i + c]
  }
  return rgbHex(sum.map(n => n / pixels.length) as RGB)
}
