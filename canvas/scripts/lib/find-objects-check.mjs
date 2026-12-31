import assert from 'node:assert/strict'
import { AGENTIC_GRAPH_CSP } from '../../../cloudflare/pages/agentic-graph-security-headers.mjs'

const varint = value => value < 128 ? [value] : [value % 128 + 128, ...varint(Math.floor(value / 128))]
const number = (field, value) => [...varint(field * 8), ...varint(value)]
const bytes = (field, value) => {
  const data = typeof value === 'string' ? [...Buffer.from(value)] : value
  return [...varint(field * 8 + 2), ...varint(data.length), ...data]
}
const FLOAT = 1, INT64 = 7
const tensorInfo = (field, name, type, rank) => bytes(field, [...bytes(1, name), ...bytes(2, bytes(1, [
  ...number(1, type), ...bytes(2, Array.from({ length: rank }, (_, axis) => bytes(1, bytes(2, `${name}_${axis}`))).flat()),
]))])
const constant = (name, dims, values) => [
  ...bytes(1, [...bytes(1, `${name}_value`), ...bytes(2, name), ...bytes(4, 'Identity')]),
  ...bytes(5, [...dims.flatMap(size => number(1, size)), ...number(2, FLOAT), ...bytes(8, `${name}_value`), ...bytes(9, [...new Uint8Array(new Float32Array(values).buffer)])]),
]

/** A detector of a few hundred bytes that always answers "one person, one chair", in the ONNX format. */
const standInDetector = () => Buffer.from([
  ...number(1, 8),
  ...bytes(7, [
    ...constant('logits', [1, 3, 3], [9, 0, 0, 0, 7, 0, 0, 0, 9]),
    ...constant('pred_boxes', [1, 3, 4], [0.5, 0.5, 0.4, 0.8, 0.2, 0.7, 0.2, 0.4, 0, 0, 0, 0]),
    ...bytes(2, 'stand-in'),
    ...tensorInfo(11, 'pixel_values', FLOAT, 4), ...tensorInfo(11, 'pixel_mask', INT64, 3),
    ...tensorInfo(12, 'logits', FLOAT, 3), ...tensorInfo(12, 'pred_boxes', FLOAT, 3),
  ]),
  ...bytes(8, number(2, 13)),
])
const modelFiles = {
  'config.json': JSON.stringify({ model_type: 'detr', architectures: ['DetrForObjectDetection'], id2label: { 0: 'person', 1: 'chair' } }),
  'preprocessor_config.json': JSON.stringify({ feature_extractor_type: 'DetrFeatureExtractor', do_normalize: true, do_resize: true,
    image_mean: [0.485, 0.456, 0.406], image_std: [0.229, 0.224, 0.225], size: 64, max_size: 96 }),
  'onnx/model_quantized.onnx': standInDetector(),
}

/**
 * Runs "Find objects" on a local image file under the live site's security policy, with the real model library,
 * engine and pose model. Only the detector's weights are replaced, so CI does not download 43 MB.
 */
export async function assertFindObjects(context, baseUrl) {
  const page = await context.newPage()
  const { origin } = new URL(baseUrl)
  const outside = []
  await page.route(url => /^https?:$/u.test(url.protocol) && url.origin !== origin, route => {
    const url = route.request().url()
    const file = /^https:\/\/huggingface\.co\/Xenova\/detr-resnet-50\/resolve\/[0-9a-f]{40}\/(.+)$/u.exec(url)?.[1]
    if (file && modelFiles[file]) return route.fulfill({ body: modelFiles[file], headers: { 'access-control-allow-origin': '*' } })
    outside.push(url)
    return route.abort()
  })
  // The policy's https upgrade is left out because this server speaks http.
  const policy = AGENTIC_GRAPH_CSP.replace(/; upgrade-insecure-requests; block-all-mixed-content$/u, '')
  const pagePath = `${origin}/xr-v2/models/depth-anything-v2-small/config.json`
  await page.route(pagePath, async route => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } })
  })
  // The dev server's React files expect the app page to have set these up.
  await page.addInitScript(() => Object.assign(window, {
    __vite_plugin_react_preamble_installed__: true, $RefreshReg$: () => {}, $RefreshSig$: () => type => type,
  }))
  await page.goto(pagePath)
  const result = await page.evaluate(async () => {
    const fetchRefused = async url => fetch(url).then(() => false, () => true)
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 240
    canvas.getContext('2d').fillRect(40, 40, 120, 160)
    const mediaUrl = URL.createObjectURL(await new Promise(resolve => canvas.toBlob(resolve)))
    // Image to Sketch reads the same two kinds of address, which fetch() cannot open under this policy.
    const registry = await import('/src/features/strybldr/strybldrImageFileRegistry.ts')
    const file = new File([await new Promise(resolve => canvas.toBlob(resolve))], 'local.png', { type: 'image/png' })
    const local = registry.registerStrybldrImageFiles({ files: [file],
      sourceUnits: [{ id: 'local', mediaKind: 'image', originalName: 'local.png', workspacePath: 'local.png' }] }).local
    const { readSource } = await import('/src/features/graph-editor/imageSketch.ts')
    const sketched = []
    for (const source of [local, canvas.toDataURL()]) sketched.push((await readSource(source, AbortSignal.timeout(20_000))).width)
    const { findStrybldrImageObjects } = await import('/src/features/strybldr/strybldrLocalVision.ts')
    const { elements, poseError } = await findStrybldrImageObjects({ sourceUrl: mediaUrl, sourceUnitId: 'check', signal: AbortSignal.timeout(60_000) })
    return { sketched, poseError, policyActive: await fetchRefused(mediaUrl),
      objects: elements.map(({ label, sourceBox }) => [label, Math.round(sourceBox.xmin * 100), Math.round(sourceBox.ymax * 100)]) }
  })
  assert.equal(result.policyActive, true, 'the security policy was not applied')
  assert.deepEqual(result.objects, [['person', 30, 90], ['chair', 10, 90]])
  assert.equal(result.poseError, null)
  assert.deepEqual(result.sketched, [320, 320], 'a local image could not be opened for sketching')
  assert.deepEqual(outside, [], 'finding objects requested files from an unexpected address')
  await page.close()
}
