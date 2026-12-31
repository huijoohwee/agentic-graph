import React from 'react'
import { Copy, Download, LayoutDashboard, Loader2, ScanText, Square, X } from 'lucide-react'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { isRasterImageSource } from '@/lib/ocr/ocrSource'
import type { OcrEngineKind, OcrProgress, OcrResult } from '@/lib/ocr/ocrTypes'

const ACTION_CLASS = 'inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50'

export const MarkdownImageOcr = (args: {
  children: React.ReactElement
  src: string
  alt: string
  enabled: boolean
}): React.ReactNode => {
  const [open, setOpen] = React.useState(false)
  const [busy, setBusy] = React.useState<OcrEngineKind | null>(null)
  const [progress, setProgress] = React.useState<OcrProgress | null>(null)
  const [result, setResult] = React.useState<OcrResult | null>(null)
  const [error, setError] = React.useState('')
  const controllerRef = React.useRef<AbortController | null>(null)

  React.useEffect(() => () => controllerRef.current?.abort(), [])

  if (!args.enabled || !isRasterImageSource(args.src)) return args.children

  const run = async (engine: OcrEngineKind) => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setBusy(engine)
    setError('')
    setResult(null)
    setProgress({ status: engine === 'browser' ? 'Preparing browser OCR…' : 'Connecting to local layout OCR…', progress: 0 })
    try {
      const next = engine === 'browser'
        ? await (await import('@/lib/ocr/browserOcr')).recognizeRasterImageInBrowser({ source: args.src, signal: controller.signal, onProgress: setProgress })
        : await (await import('@/lib/ocr/layoutOcrClient')).recognizeRasterImageWithLayout({ source: args.src, signal: controller.signal, onProgress: setProgress })
      if (!controller.signal.aborted) setResult(next)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'OCR failed.')
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        setBusy(null)
        setProgress(null)
      }
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.markdown)
    } catch {
      setError('Clipboard access is unavailable. Select the Markdown below to copy it.')
    }
  }

  const download = () => {
    if (!result) return
    const name = (args.alt || 'image').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'image'
    const url = URL.createObjectURL(new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${name}.ocr.md`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <span className="relative inline-block max-w-full align-middle">
      {args.children}
      <button
        type="button"
        className={`absolute left-1 top-1 z-20 inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium shadow-[var(--kg-shadow-raised)] ${UI_THEME_TOKENS.panel.border} ${UI_THEME_TOKENS.panel.bg} ${UI_THEME_TOKENS.text.primary}`}
        title="Extract text locally"
        aria-label="Extract text from image"
        onClick={event => {
          event.preventDefault()
          event.stopPropagation()
          setOpen(value => !value)
        }}
      >
        <ScanText className="h-3.5 w-3.5" aria-hidden="true" />
        OCR
      </button>
      {open ? (
        <span
          className={`absolute left-0 top-full z-50 mt-2 block w-[min(38rem,85vw)] rounded-lg border p-3 text-left shadow-[var(--kg-shadow-overlay)] ${UI_THEME_TOKENS.panel.border} ${UI_THEME_TOKENS.panel.bg} ${UI_THEME_TOKENS.text.primary}`}
          onClick={event => event.stopPropagation()}
        >
          <span className="mb-2 flex items-center justify-between gap-3">
            <span className="text-xs font-semibold">Image to Markdown</span>
            <button type="button" aria-label="Close OCR panel" onClick={() => setOpen(false)}>
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </span>
          <span className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" className={`${ACTION_CLASS} ${UI_THEME_TOKENS.panel.border}`} disabled={Boolean(busy)} onClick={() => void run('browser')}>
              {busy === 'browser' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <ScanText className="h-3.5 w-3.5" aria-hidden="true" />}
              Extract text
            </button>
            <button type="button" className={`${ACTION_CLASS} ${UI_THEME_TOKENS.panel.border}`} disabled={Boolean(busy)} onClick={() => void run('layout')} title="Optional local PaddleOCR PP-StructureV3 sidecar">
              {busy === 'layout' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />}
              Layout OCR
            </button>
            {busy ? (
              <button type="button" className={ACTION_CLASS} onClick={() => controllerRef.current?.abort()}>
                <Square className="h-3 w-3" aria-hidden="true" />
                Cancel
              </button>
            ) : null}
          </span>
          <span className="mb-3 block text-xs leading-relaxed opacity-75">
            Default OCR runs in this browser. First use downloads the pinned OCR engine and English data; image bytes are not sent to an OCR service. Layout OCR uses an optional loopback PaddleOCR sidecar.
          </span>
          {progress ? (
            <span className="mb-3 block text-xs" role="status">
              <span className="mb-1 block">{progress.status}</span>
              <span className="block h-1 overflow-hidden rounded bg-black/10 dark:bg-white/10">
                <span className="block h-full bg-current transition-[width]" style={{ width: `${Math.round((progress.progress || 0) * 100)}%` }} />
              </span>
            </span>
          ) : null}
          {error ? <span className="mb-3 block rounded border border-red-500/40 p-2 text-xs text-red-600 dark:text-red-400" role="alert">{error}</span> : null}
          {result ? (
            <span className="grid gap-2">
              <span className="flex flex-wrap items-center justify-between gap-2 text-xs opacity-75">
                <span data-ocr-engine={result.engine}>{result.engine === 'browser' ? 'Browser OCR' : 'Layout OCR'} · {(result.durationMs / 1000).toFixed(1)}s</span>
                <span className="flex gap-2">
                  <button type="button" className={ACTION_CLASS} onClick={() => void copy()}><Copy className="h-3.5 w-3.5" aria-hidden="true" />Copy Markdown</button>
                  <button type="button" className={ACTION_CLASS} onClick={download}><Download className="h-3.5 w-3.5" aria-hidden="true" />Download .md</button>
                </span>
              </span>
              <textarea
                aria-label="OCR Markdown result"
                className="h-56 w-full resize-y rounded border bg-transparent p-2 font-mono text-xs leading-relaxed"
                value={result.markdown}
                readOnly
              />
              {!result.text ? <span className="text-xs opacity-75">No text was detected. The source image is unchanged.</span> : null}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  )
}
