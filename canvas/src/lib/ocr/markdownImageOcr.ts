import { normalizeOcrText } from './ocrMarkdown'
import { isRasterImageSource } from './ocrSource'
import type { OcrProgressHandler, OcrResult } from './ocrTypes'

export const MARKDOWN_IMAGE_OCR_START = '<!-- agentic-graph:image-ocr:browser:start -->'
export const MARKDOWN_IMAGE_OCR_END = '<!-- agentic-graph:image-ocr:browser:end -->'

type MarkdownLine = { text: string; eol: string }
type MarkdownImageOcrRecognizer = (args: {
  source: string
  signal?: AbortSignal
  timeoutMs?: number
  onProgress?: OcrProgressHandler
}) => Promise<Pick<OcrResult, 'text' | 'markdown'>>

type MarkdownImageOcrOptions = {
  recognize?: MarkdownImageOcrRecognizer
  signal?: AbortSignal
  timeoutMs?: number
  maxImages?: number
  onProgress?: (progress: { current: number; total: number; status: string }) => void
}

type MarkdownImageOcrResult = {
  text: string
  processed: number
  skipped: number
  failed: Array<{ source: string; message: string }>
}

const IMAGE_LINE = /^(\s*!\[[^\]]*\]\()([^)\s]+)(\)\s*)$/
const FENCE_LINE = /^\s*(`{3,}|~{3,})/
const HEADING_LINE = /^\s*#{1,6}\s/

const splitMarkdownLines = (markdown: string): MarkdownLine[] => {
  const lines: MarkdownLine[] = []
  let offset = 0
  for (const match of String(markdown || '').matchAll(/\r\n|\n|\r/g)) {
    const index = match.index ?? 0
    lines.push({ text: String(markdown).slice(offset, index), eol: match[0] })
    offset = index + match[0].length
  }
  lines.push({ text: String(markdown).slice(offset), eol: '' })
  return lines
}

const collectImageLines = (lines: MarkdownLine[]): number[] => {
  const candidates: number[] = []
  let fence: string | null = null
  let insideOcr = false
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index].text
    const fenceMatch = text.match(FENCE_LINE)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!fence) fence = marker[0]
      else if (marker[0] === fence && marker.length >= 3) fence = null
      continue
    }
    if (fence) continue
    const trimmed = text.trim()
    if (trimmed === MARKDOWN_IMAGE_OCR_START) { insideOcr = true; continue }
    if (trimmed === MARKDOWN_IMAGE_OCR_END) { insideOcr = false; continue }
    if (insideOcr) continue
    const image = text.match(IMAGE_LINE)
    if (image && isRasterImageSource(image[2])) candidates.push(index)
  }
  return candidates
}

const hasOcrBlockAfter = (lines: MarkdownLine[], imageIndex: number, imageLines: Set<number>): boolean => {
  for (let index = imageIndex + 1; index < lines.length; index += 1) {
    const text = lines[index].text.trim()
    if (text === MARKDOWN_IMAGE_OCR_START) return true
    if (!text) continue
    if (imageLines.has(index) || HEADING_LINE.test(text)) return false
  }
  return false
}

const buildOcrBlock = (value: unknown, eol: string): string => {
  const text = normalizeOcrText(value)
  const longestBacktickRun = Math.max(0, ...(text.match(/`+/g) || []).map(run => run.length))
  const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1))
  return [
    MARKDOWN_IMAGE_OCR_START,
    '**Image text (local OCR)**',
    '',
    `${fence}text`,
    text,
    fence,
    MARKDOWN_IMAGE_OCR_END,
  ].join(eol)
}

export async function addBrowserOcrToMarkdownImages(
  markdown: string,
  options: MarkdownImageOcrOptions = {},
): Promise<MarkdownImageOcrResult> {
  const lines = splitMarkdownLines(markdown)
  const candidates = collectImageLines(lines)
  const imageLines = new Set(candidates)
  const eligible = candidates.filter(index => !hasOcrBlockAfter(lines, index, imageLines))
  const maxImages = Math.max(0, Math.floor(options.maxImages ?? 250))
  const selected = eligible.slice(0, maxImages)
  let skipped = candidates.length - selected.length
  const eol = lines.find(line => line.eol)?.eol || '\n'
  const recognize = options.recognize || (async args => {
    const { recognizeRasterImageInBrowser } = await import('./browserOcr')
    return recognizeRasterImageInBrowser(args)
  })
  const selectedByLine = new Map(selected.map((line, index) => [line, index]))
  const output: string[] = []
  const failed: MarkdownImageOcrResult['failed'] = []
  let processed = 0

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    output.push(line.text + line.eol)
    const selectedIndex = selectedByLine.get(index)
    if (selectedIndex === undefined) continue
    const source = line.text.match(IMAGE_LINE)?.[2] || ''
    options.signal?.throwIfAborted()
    options.onProgress?.({ current: selectedIndex + 1, total: selected.length, status: 'Extracting image text locally…' })
    try {
      const result = await recognize({
        source,
        signal: options.signal,
        timeoutMs: options.timeoutMs,
        onProgress: progress => options.onProgress?.({ current: selectedIndex + 1, total: selected.length, status: progress.status }),
      })
      const text = normalizeOcrText(result.text || result.markdown)
      if (!text) { skipped += 1; continue }
      output.push(`${eol}${buildOcrBlock(text, eol)}${eol}`)
      processed += 1
    } catch (error) {
      if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
      failed.push({ source, message: error instanceof Error ? error.message : String(error) })
    }
  }

  return { text: output.join(''), processed, skipped, failed }
}
