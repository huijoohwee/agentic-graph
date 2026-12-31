import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { MotionControlLandmark } from '@/features/three/motionControlPose'
import { buildCorpusSourceUnit } from '@/features/queryable-corpus/sourceFilesCorpusManifest'
import { STRYBLDR_MAX_OBJECTS, addStrybldrPersonGeometry, runStrybldrDetrObjectDetection } from '@/features/strybldr/strybldrLocalVision'
import { buildStrybldrStoryboardDocument, parseStrybldrStoryboardMarkdown, serializeStrybldrStoryboardMarkdown } from '@/features/strybldr/strybldrStoryboard'

const image = { width: 200, height: 100 } as HTMLCanvasElement
const box = { xmin: 0.4, ymin: 0.2, xmax: 0.6, ymax: 0.8 }
const detect = (found: unknown[]) => runStrybldrDetrObjectDetection({
  image, sourceUnitId: 'unit', loadDetector: async () => async () => found as never,
})

/** Every body point is reliable unless listed as hidden; `raised` wrists sit above the shoulders. */
const landmarks = (hidden: readonly number[], raised: readonly number[] = []): MotionControlLandmark[] => Array.from({ length: 33 }, (_, index) => ({
  x: 0.5, y: raised.includes(index) ? 0.1 : index === 11 || index === 12 ? 0.3 : 0.6, z: 0,
  visibility: hidden.includes(index) ? 0 : 1, presence: 1,
}))

export function testStrybldrVisionHarnessUsesRequiredProvidersWithPrivacyGuard() {
  const vision = fs.readFileSync(path.resolve(process.cwd(), 'src/features/strybldr/strybldrLocalVision.ts'), 'utf8')
  const manifest = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  for (const marker of ['@huggingface/transformers', 'Xenova/detr-resnet-50', 'setOwnTransformersEngine(', "dtype: 'q8'"]) {
    assert.ok(vision.includes(marker), `expected local detection to use ${marker}`)
  }
  assert.ok(!vision.includes('createObjectURL'), 'the live security policy refuses to fetch blob: addresses')
  assert.ok(!manifest.includes('@vladmandic/human'), 'the pose model that already ships replaces the retired package')
}

export async function testStrybldrDetectionKeepsMostCertainObjects() {
  const many = Array.from({ length: STRYBLDR_MAX_OBJECTS + 3 }, (_, index) => ({ label: `thing ${index}`, score: index / 100, box }))
  const found = await detect([{ label: '', score: 1, box }, { label: 'no box', score: 1 }, ...many, { label: 'cat', score: 0.9, box: { ...box, xmax: 1.4 } }])
  assert.equal(found.length, STRYBLDR_MAX_OBJECTS)
  assert.equal(found[0]!.label, 'cat')
  assert.equal(found[0]!.sourceBox!.xmax, 1)
  assert.equal(found[0]!.evidenceKind, 'local-object-detection')
  assert.equal(new Set(found.map(item => item.id)).size, found.length)
  assert.deepEqual(await detect([]), [])
}

export async function testStrybldrPersonGeometryAddsPostureOnly() {
  const elements = await detect([{ label: 'person', score: 0.9, box }, { label: 'cat', score: 0.8, box }])
  let closed = 0
  const squares: unknown[] = []
  const withPose = (pose: unknown) => addStrybldrPersonGeometry({ image, elements, openPoseReader: async () => ({
    read: async (_image, square) => { squares.push(square); return pose as never },
    close: () => { closed += 1 },
  }) })

  const [person, cat] = await withPose({ confidence: 0.9, landmarks: landmarks([], [15, 16]) })
  assert.equal(person!.evidenceKind, 'local-human-geometry')
  assert.equal(person!.provider, 'litert-blazepose')
  assert.match(person!.summary!, /full body visible, both arms raised/)
  assert.deepEqual(person!.sourceBox, elements[0]!.sourceBox)
  assert.deepEqual(Object.keys(person!).sort(), Object.keys(elements[0]!).sort(), 'posture must not add fields to the stored card')
  assert.equal(cat, elements[1])
  assert.equal(squares.length, 1, 'only people are read')
  const { x, y, size } = squares[0] as { x: number; y: number; size: number }
  assert.deepEqual([x, y, size].map(value => Math.round(value * 10) / 10), [62.5, 12.5, 75])

  const waistUp = await withPose({ confidence: 0.9, landmarks: landmarks([25, 26, 27, 28], [15]) })
  assert.match(waistUp[0]!.summary!, /visible from the waist up, left arm raised/)
  assert.deepEqual(await withPose({ confidence: 0.2, landmarks: landmarks([]) }), elements, 'an unsure pose keeps the plain detection')
  assert.deepEqual(await withPose(null), elements)
  assert.equal(closed, 4)

  await addStrybldrPersonGeometry({ image, elements: [elements[1]!], openPoseReader: async () => { throw new Error('must not load') } })
  await assert.rejects(addStrybldrPersonGeometry({ image, elements, openPoseReader: async () => ({
    read: async () => { throw new Error('model failed') }, close: () => { closed += 1 },
  }) }), /model failed/)
  assert.equal(closed, 5, 'the model is released after a failure')
}

export async function testStrybldrFoundObjectsSurviveStoryboardRoundTrip() {
  const unit = buildCorpusSourceUnit({ workspacePath: 'a.png', relativePath: 'a.png', originalName: 'a.png', text: '',
    mimeHint: 'image/png', byteSize: 1, mediaKind: 'image', status: 'parsed', importMode: 'file' })
  const elements = await addStrybldrPersonGeometry({
    image,
    elements: await runStrybldrDetrObjectDetection({ image, sourceUnitId: unit.id,
      loadDetector: async () => async () => [{ label: 'person', score: 0.9, box }, { label: 'cat', score: 0.8, box }] }),
    openPoseReader: async () => ({ read: async () => ({ confidence: 0.9, landmarks: landmarks([]) }), close: () => undefined }),
  })
  const saved = parseStrybldrStoryboardMarkdown(serializeStrybldrStoryboardMarkdown(buildStrybldrStoryboardDocument({ sourceUnits: [unit], elements })))
  assert.deepEqual(saved?.elements.map(item => [item.label, item.provider, item.evidenceKind]), [
    ['person', 'litert-blazepose', 'local-human-geometry'],
    ['cat', 'transformers-detr', 'local-object-detection'],
  ])
  assert.deepEqual(saved?.elements[0]?.sourceBox, elements[0]!.sourceBox)
}
