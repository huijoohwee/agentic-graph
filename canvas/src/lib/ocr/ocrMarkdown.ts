import {
  OCR_MAX_LINES,
  OCR_MAX_OUTPUT_CHARS,
  type OcrBlock,
  type OcrBlockKind,
  type OcrBBox,
  type OcrLine,
  type OcrResult,
} from './ocrTypes'

const BLOCK_KINDS = new Set<OcrBlockKind>(['paragraph', 'heading', 'list', 'table', 'formula', 'figure', 'unknown'])

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

const finiteNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const normalizeConfidence = (value: unknown): number | undefined => {
  const confidence = finiteNumber(value)
  return confidence === null ? undefined : Math.max(0, Math.min(100, confidence))
}

const stripAsciiControls = (value: string): string => Array.from(value, char => {
  const code = char.charCodeAt(0)
  return code === 9 || code === 10 || (code >= 32 && code !== 127) ? char : ''
}).join('')

const normalizeText = (value: unknown): string => stripAsciiControls(String(value ?? '').replace(/\r\n?/g, '\n'))
  .split('\n')
  .map(line => line.replace(/[ \t]+/g, ' ').trimEnd())
  .filter(line => line.trim().length === 0 || line.length > 3 || /[\p{L}\p{N}]/u.test(line))
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim()
  .slice(0, OCR_MAX_OUTPUT_CHARS)

const normalizeBBox = (value: unknown): OcrBBox | undefined => {
  const raw = asRecord(value)
  if (!raw) return undefined
  const left = finiteNumber(raw.left) ?? finiteNumber(raw.x0)
  const top = finiteNumber(raw.top) ?? finiteNumber(raw.y0)
  const width = finiteNumber(raw.width) ?? (() => {
    const x0 = finiteNumber(raw.x0), x1 = finiteNumber(raw.x1)
    return x0 !== null && x1 !== null ? x1 - x0 : null
  })()
  const height = finiteNumber(raw.height) ?? (() => {
    const y0 = finiteNumber(raw.y0), y1 = finiteNumber(raw.y1)
    return y0 !== null && y1 !== null ? y1 - y0 : null
  })()
  if (left === null || top === null || width === null || height === null || width <= 0 || height <= 0 || left < 0 || top < 0) return undefined
  return { left, top, width, height }
}

const normalizeLine = (value: unknown): OcrLine | null => {
  const raw = asRecord(value)
  if (!raw) return null
  const text = normalizeText(raw.text)
  if (!text) return null
  return { text, confidence: normalizeConfidence(raw.confidence), bbox: normalizeBBox(raw.bbox) }
}

const normalizeBlockKind = (value: unknown): OcrBlockKind => {
  const kind = String(value || '').toLowerCase()
  return BLOCK_KINDS.has(kind as OcrBlockKind) ? kind as OcrBlockKind : 'unknown'
}

const normalizeBlock = (value: unknown): OcrBlock | null => {
  const raw = asRecord(value)
  if (!raw) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines.map(normalizeLine).filter((line): line is OcrLine => Boolean(line)).slice(0, OCR_MAX_LINES)
    : []
  const text = normalizeText(raw.text) || lines.map(line => line.text).join('\n')
  if (!text) return null
  return {
    kind: normalizeBlockKind(raw.kind || raw.block_type || raw.blocktype),
    text,
    confidence: normalizeConfidence(raw.confidence),
    bbox: normalizeBBox(raw.bbox),
    lines: lines.length ? lines : undefined,
  }
}

export const normalizeOcrBlocks = (value: unknown, maxBlocks = 2_000): OcrBlock[] => {
  if (!Array.isArray(value)) return []
  return value.map(normalizeBlock).filter((block): block is OcrBlock => Boolean(block)).slice(0, maxBlocks)
}

export const normalizeOcrText = (value: unknown): string => normalizeText(value)

export const filterLowConfidenceOcrText = (value: unknown, blocks: OcrBlock[]): string => {
  const rejected = new Set<string>()
  for (const block of blocks) {
    for (const line of block.lines || []) {
      const text = line.text.trim()
      const alphanumeric = (text.match(/[\p{L}\p{N}]/gu) || []).length
      const confidence = line.confidence ?? 100
      if (confidence < 25 && alphanumeric <= 2) rejected.add(text)
    }
  }
  const lines = String(value ?? '').split(/\r\n?|\n/)
  return normalizeText(lines.filter(line => !rejected.has(line.trim())).join('\n'))
}

const median = (values: number[]): number => {
  const sorted = values.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b)
  if (!sorted.length) return 0
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const lineBottom = (line: OcrLine): number => line.bbox ? line.bbox.top + line.bbox.height : 0
const lineRight = (line: OcrLine): number => line.bbox ? line.bbox.left + line.bbox.width : 0
const lineCenter = (line: OcrLine): number => line.bbox ? line.bbox.left + line.bbox.width / 2 : 0

const headingPrefix = (line: OcrLine, normalHeight: number): string => {
  if (!line.bbox || !normalHeight || line.text.length > 140 || line.bbox.height < normalHeight * 1.45) return ''
  return line.bbox.height >= normalHeight * 1.9 ? '# ' : '## '
}

const buildParagraphMarkdown = (lines: OcrLine[], normalHeight: number): string => {
  const output: string[] = []
  let paragraph: string[] = []
  let previous: OcrLine | null = null
  const flush = () => {
    if (paragraph.length) output.push(paragraph.join(' ').replace(/\s+/g, ' ').trim())
    paragraph = []
  }
  for (const line of lines) {
    const text = line.text.replace(/\s*\n\s*/g, ' ').trim()
    if (!text) continue
    const prefix = headingPrefix(line, normalHeight)
    if (prefix) {
      flush()
      output.push(`${prefix}${text}`)
      previous = line
      continue
    }
    const separate = previous && line.bbox && previous.bbox
      ? line.bbox.top - lineBottom(previous) > Math.max(8, normalHeight * 0.75)
        || Math.abs(lineCenter(line) - lineCenter(previous)) > Math.max(80, normalHeight * 8)
      : Boolean(previous && !previous.bbox && !line.bbox && previous.text.endsWith('\n'))
    if (separate) flush()
    paragraph.push(text)
    previous = line
  }
  flush()
  return output.join('\n\n')
}

export const buildOcrMarkdown = (blocks: OcrBlock[]): string => {
  const normalHeight = median(blocks.flatMap(block => block.lines?.map(line => line.bbox?.height || 0) || []))
  const sections = blocks.map(block => {
    if (block.kind === 'table' && block.text) return block.text
    if (block.kind === 'formula' && block.text) return `$$\n${block.text}\n$$`
    const lines = block.lines?.length ? block.lines : block.text.split('\n').map(text => ({ text }))
    const markdown = buildParagraphMarkdown(lines, normalHeight)
    if (block.kind === 'list') return markdown.split('\n').map(line => /^(?:[-*+]\s|\d+[.)]\s)/.test(line) ? line : `- ${line}`).join('\n')
    return markdown
  }).filter(Boolean)
  return normalizeText(sections.join('\n\n'))
}

const parseTesseractParagraph = (value: unknown): OcrLine[] => {
  const raw = asRecord(value)
  if (!raw) return []
  if (Array.isArray(raw.lines)) return raw.lines.map(normalizeLine).filter((line): line is OcrLine => Boolean(line))
  const text = normalizeText(raw.text)
  return text ? [{ text, confidence: normalizeConfidence(raw.confidence), bbox: normalizeBBox(raw.bbox) }] : []
}

const parseTesseractBlock = (value: unknown): OcrBlock | null => {
  const raw = asRecord(value)
  if (!raw) return null
  const lines = Array.isArray(raw.paragraphs)
    ? raw.paragraphs.flatMap(parseTesseractParagraph)
    : []
  const text = normalizeText(raw.text) || lines.map(line => line.text).join('\n')
  if (!text && !lines.length) return null
  return {
    kind: 'paragraph',
    text,
    confidence: normalizeConfidence(raw.confidence),
    bbox: normalizeBBox(raw.bbox),
    lines: lines.length ? lines : undefined,
  }
}

export const normalizeTesseractPage = (value: unknown): OcrBlock[] => {
  const raw = asRecord(value)
  if (!raw || !Array.isArray(raw.blocks)) return []
  return raw.blocks.map(parseTesseractBlock).filter((block): block is OcrBlock => Boolean(block)).slice(0, 2_000)
}

export const createOcrResult = (args: {
  engine: OcrResult['engine']
  text?: unknown
  markdown?: unknown
  blocks?: unknown
  durationMs: number
}): OcrResult => {
  const blocks = normalizeOcrBlocks(args.blocks)
  const text = normalizeOcrText(args.text) || blocks.map(block => block.text).join('\n\n')
  const markdown = normalizeOcrText(args.markdown) || buildOcrMarkdown(blocks) || text
  return { engine: args.engine, text, markdown, blocks, durationMs: Math.max(0, Math.round(args.durationMs)) }
}
