export const OCR_MAX_SOURCE_BYTES = 12 * 1024 * 1024
export const OCR_MAX_OUTPUT_CHARS = 1_000_000
export const OCR_MAX_LINES = 4_000
export const OCR_DEFAULT_TIMEOUT_MS = 120_000

export type OcrEngineKind = 'browser' | 'layout'
export type OcrBlockKind = 'paragraph' | 'heading' | 'list' | 'table' | 'formula' | 'figure' | 'unknown'

export interface OcrBBox {
  left: number
  top: number
  width: number
  height: number
}

export interface OcrLine {
  text: string
  confidence?: number
  bbox?: OcrBBox
}

export interface OcrBlock {
  kind: OcrBlockKind
  text: string
  confidence?: number
  bbox?: OcrBBox
  lines?: OcrLine[]
}

export interface OcrResult {
  engine: OcrEngineKind
  text: string
  markdown: string
  blocks: OcrBlock[]
  durationMs: number
}

export interface OcrProgress {
  status: string
  progress?: number
}

export type OcrProgressHandler = (progress: OcrProgress) => void
