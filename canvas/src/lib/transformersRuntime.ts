export const TRANSFORMERS_WASM_ROOT = '/xr-v2/wasm/' as const

type TransformersEnv = {
  backends?: { onnx?: { wasm?: { wasmPaths?: string | Readonly<{ mjs?: string | URL; wasm?: string | URL }> } } }
}

/** The dev server rewrites an imported path that starts with a slash and then refuses it, so name the page's own origin. */
const pageUrl = (path: string) => globalThis.location ? new URL(path, globalThis.location.origin).href : path

/**
 * Makes the model library run on this site's own engine files. Its default is a script on a CDN, which the site's
 * security policy blocks. A folder alone would make it ask for its larger GPU build, which this app does not publish.
 */
export function setOwnTransformersEngine(env: TransformersEnv | undefined, wasmRoot: string = TRANSFORMERS_WASM_ROOT): void {
  const wasm = env?.backends?.onnx?.wasm
  if (wasm) wasm.wasmPaths = {
    mjs: pageUrl(`${wasmRoot}ort-wasm-simd-threaded.mjs`),
    wasm: pageUrl(`${wasmRoot}ort-wasm-simd-threaded.wasm`),
  }
}
