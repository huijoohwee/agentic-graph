import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { downloadPinnedXrDepthBytes, fileMatches, writeAtomically } from './prepare-xr-v2-depth-assets.mjs'

// U-2-Netp, Apache-2.0. It finds the main subject for Image to Sketch. The name carries the content hash,
// because files under /assets/ are cached as immutable. Keep it equal to subjectModelUrl.
const model = Object.freeze({
  bytes: 4_574_861,
  path: 'onnx/model.onnx',
  sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
})
const sourceRoot = 'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8'
export const subjectModelFile = `u2netp-${model.sha256.slice(0, 8)}.onnx`
const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets', subjectModelFile)

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  if (!(await fileMatches(target, model))) await writeAtomically(target, await downloadPinnedXrDepthBytes(model, { sourceRoot }))
  process.stdout.write(`[agentic-graph] prepared pinned subject model ${subjectModelFile}\n`)
}
