import assert from 'node:assert/strict'

const width = 160, height = 120

/**
 * Runs the app's own depth adapter on a drawn scene and requires a usable map, built only from this origin's files.
 * Unit tests replace the model library, so only this shows that the model and its runtime load in a browser.
 */
export async function assertRealDepthEstimate(context, baseUrl) {
  const page = await context.newPage()
  const { origin } = new URL(baseUrl)
  const outside = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (/^https?:$/u.test(url.protocol) && url.origin !== origin) outside.push(url.href)
  })
  await page.goto(`${origin}/xr-v2/models/depth-anything-v2-small/config.json`)
  const values = await page.evaluate(async ({ width, height }) => {
    const { createXrV2LocalDepthInferenceAdapter } = await import('/src/features/xr-v2/xrV2DepthInferenceRuntime.ts')
    const drawing = new OffscreenCanvas(width, height).getContext('2d')
    const ground = drawing.createLinearGradient(0, 0, 0, height)
    ground.addColorStop(0, '#9cf')
    ground.addColorStop(1, '#354')
    drawing.fillStyle = ground
    drawing.fillRect(0, 0, width, height)
    drawing.fillStyle = '#c33'
    drawing.fillRect(50, 50, 60, 60)
    const { data } = drawing.getImageData(0, 0, width, height)
    const adapter = createXrV2LocalDepthInferenceAdapter()
    const { depth } = await adapter.estimate({ frameIndex: 0, capturedAtMs: 0, frame: { width, height, data } })
    await adapter.dispose()
    return [...depth.values]
  }, { width, height })
  assert.equal(values.length, width * height)
  assert.ok(values.every(value => value >= 0 && value <= 1), 'depth map has values outside 0 to 1')
  assert.ok(Math.max(...values) - Math.min(...values) > 0.5, 'depth map is flat')
  assert.deepEqual(outside, [], 'depth estimation requested files from another origin')
  await page.close()
}
