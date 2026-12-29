import React from 'react'
import { createRoot } from 'react-dom/client'
import { useGraphStore } from '@/hooks/useGraphStore'
import { runCanvasAuthoringTurn } from './canvasAuthoringTurn'
import { ImageSketchPreview, sketchButton as button } from './ImageSketchPreview'
import { initialReview, readSource, stageImageSketch, suggestLabels, traceCanvas, traceSubject, type Draft, type SketchReview } from './imageSketch'

type Input = { source?: string | Blob; onCreate?: () => void }
let active: HTMLDialogElement | null = null

export function openImageSketch(input: Input = {}) {
  if (active) { active.focus(); return }
  const dialog = document.createElement('dialog')
  active = dialog
  dialog.setAttribute('aria-label', 'Image to Sketch')
  dialog.className = 'm-auto w-[min(96vw,72rem)] max-h-[94dvh] overflow-auto rounded-xl border border-[var(--kg-border)] bg-[var(--kg-panel-bg)] p-4 text-[var(--kg-text-primary)] backdrop:bg-black/60'
  document.body.append(dialog)
  const root = createRoot(dialog)
  const controller = new AbortController()
  dialog.onclose = () => {
    controller.abort()
    root.unmount()
    dialog.remove()
    active = null
  }
  root.render(<Review {...input} dialog={dialog} controller={controller} />)
  dialog.showModal()
}

// The full image and its cut-out are separate traces, so each keeps its own edits.
type View = { draft?: Draft; review: SketchReview; selected: number; status: string }
function Review({ source, onCreate, dialog, controller }: Input & { dialog: HTMLDialogElement; controller: AbortController }) {
  const [page] = React.useState(() => location.href)
  const [initial] = React.useState(() => useGraphStore.getState())
  const [image, setImage] = React.useState<HTMLCanvasElement>()
  const [cutout, setCutout] = React.useState(false)
  const otherView = React.useRef<View | null>(null)
  const [draft, setDraft] = React.useState<Draft>()
  const [review, setReview] = React.useState(initialReview)
  const [selected, select] = React.useState(0)
  const [status, setStatus] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [fileName, setFileName] = React.useState('')
  const [dropping, setDropping] = React.useState(false)
  const job = React.useRef<AbortController | null>(null)
  const applying = React.useRef(false)
  const load = React.useCallback(async (input: Blob | string) => {
    if (applying.current) return
    job.current?.abort()
    const task = job.current = new AbortController()
    const signal = AbortSignal.any([controller.signal, task.signal, AbortSignal.timeout(30000)])
    setBusy('Tracing…'); setDraft(undefined); setStatus('')
    setImage(undefined); setCutout(false); otherView.current = null
    setFileName(input instanceof File ? input.name : '')
    try {
      const canvas = await readSource(input, signal)
      signal.throwIfAborted()
      setImage(canvas); select(0); setReview(initialReview())
      try { setDraft(traceCanvas(canvas)) }
      catch (e) { setStatus(String(e) + ' For a photo or illustration, try Remove background.') }
    } catch (e) { if (!task.signal.aborted) setStatus(String(e)) }
    finally { if (job.current === task) setBusy('') }
  }, [controller])
  React.useEffect(() => {
    if (source) void load(source)
    const paste = (e: ClipboardEvent) => {
      const file = e.clipboardData?.files[0]
      if (file && file.type.startsWith('image/')) { e.preventDefault(); void load(file) }
    }
    // Accept a drop anywhere in the dialog, and never let the browser open the file instead.
    const over = (e: DragEvent) => { e.preventDefault(); setDropping(true) }
    const leave = (e: DragEvent) => { if (!dialog.contains(e.relatedTarget as Node | null)) setDropping(false) }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDropping(false)
      const file = Array.from(e.dataTransfer?.files ?? []).find(f => f.type.startsWith('image/'))
      if (file) void load(file)
      else setStatus('Drop a PNG, JPEG, WebP, AVIF or GIF image.')
    }
    dialog.addEventListener('dragover', over)
    dialog.addEventListener('dragleave', leave)
    dialog.addEventListener('drop', drop)
    dialog.addEventListener('paste', paste)
    dialog.oncancel = e => { if (applying.current) e.preventDefault() }
    return () => {
      dialog.removeEventListener('dragover', over)
      dialog.removeEventListener('dragleave', leave)
      dialog.removeEventListener('drop', drop)
      dialog.removeEventListener('paste', paste)
      job.current?.abort()
    }
  }, [source, load, dialog])
  async function toggleBackground() {
    if (!image || busy || applying.current) return
    const task = job.current!
    const current: View = { draft, review, selected, status }
    let next = otherView.current
    if (!next) {
      setBusy('Finding the main subject…'); setStatus('')
      try {
        next = { draft: await traceSubject(image, AbortSignal.any([task.signal, controller.signal, AbortSignal.timeout(60000)])),
          review: initialReview(), selected: 0, status: 'Background removed. Check the edges before applying.' }
      } catch (e) {
        if (job.current === task) setStatus('Background kept. ' + (e instanceof Error ? e.message : String(e)))
      } finally { if (job.current === task) setBusy('') }
      if (!next || job.current !== task || controller.signal.aborted) return
    }
    otherView.current = current
    setCutout(!cutout)
    setDraft(next.draft); setReview(next.review); select(next.selected); setStatus(next.status)
  }
  async function ocr() {
    if (!draft || busy) return
    setBusy('Reading labels…')
    const task = job.current
    try {
      const found = await suggestLabels(draft.canvas, draft.trace, AbortSignal.any([task!.signal, controller.signal]))
      if (job.current !== task) return
      setReview({ ...review, labels: new Map([...found, ...review.labels]) })
      if (found.size) select(found.keys().next().value!)
      setStatus(found.size + ' suggested labels. Check spelling and numbers before applying.')
    } catch (e) { if (job.current === task) setStatus('OCR unavailable. Edit labels manually. ' + String(e)) }
    finally { if (job.current === task) setBusy('') }
  }
  async function apply(create: boolean) {
    if (busy || !draft || applying.current) return
    applying.current = true
    setBusy('Applying…')
    try {
      if (create) {
        const { activateImageSketchDocument } = await import('@/features/agentic-os/activateLiveCanvasHeroDemo')
        const current = useGraphStore.getState()
        // Home creates a fresh file, independently of the background bootstrap document.
        if (location.href !== page || (!onCreate && (current.markdownDocumentName !== initial.markdownDocumentName || current.markdownDocumentText !== initial.markdownDocumentText)))
          throw new Error('The destination changed. Reopen the preview.')
        const blank = { ...initial, graphData: null, markdownDocumentName: null, markdownDocumentText: '', documentStructureBaselineLock: false }
        await activateImageSketchDocument(stageImageSketch(blank, draft.trace, review).text)
        onCreate?.()
      } else {
        // A demo can finish projecting while the modal opens. Bind the turn to
        // the current projection only if the document source is still identical.
        const current = useGraphStore.getState()
        if (current.markdownDocumentName !== initial.markdownDocumentName ||
            current.markdownDocumentText !== initial.markdownDocumentText)
          throw new Error('The document changed. Reopen the preview.')
        await runCanvasAuthoringTurn(current, controller, 'Image to Sketch', async state => stageImageSketch(state, draft.trace, review))
      }
      const state = useGraphStore.getState()
      state.setFloatingPanelOpen(false)
      state.setBottomSurfaceCollapsed(true)
      state.setCanvasRenderMode('2d')
      state.setCanvas2dRenderer('d3')
      state.setWorkspaceViewMode('canvas')
      const last = state.graphData?.nodes.at(-1)?.id
      if (last) fitWhenDrawn(last, state.markdownDocumentName)
      if (create) {
        const { useMarkdownExplorerStore } = await import('@/features/markdown-explorer/store')
        const { openMarkdownWorkspacePathInExplorer } = await import('@/features/markdown-workspace/openMarkdownWorkspacePathInExplorer')
        const path = useMarkdownExplorerStore.getState().activePath
        if (!path || !openMarkdownWorkspacePathInExplorer(path))
          throw new Error('The sketch was created, but Source Files could not open its path.')
      }
      dialog.close()
    } catch (e) {
      setStatus(String(e).includes('staging limit') && !onCreate ? 'This drawing exceeds the document limit. Choose Create sketch to use a separate document.' : String(e))
      setBusy('')
      applying.current = false
    }
  }
  const empty = draft && review.excluded.size === draft.trace.regions.length
  const primary = ' bg-[var(--kg-accent-strong-bg)] text-[color:var(--kg-accent-contrast)]'
  return <section className="grid min-w-0 gap-3 text-sm" aria-label="Image to Sketch review" data-selection-target="image-to-sketch">
    <header className="flex items-center justify-between"><h2 className="text-lg font-semibold">Image to Sketch</h2>
      <button className={button} disabled={applying.current} onClick={() => dialog.close()}>Cancel</button></header>
    <label className={'flex cursor-pointer flex-wrap items-center gap-2 rounded-lg border border-dashed p-3 focus-within:border-[var(--kg-accent)] ' +
      (dropping ? 'border-[var(--kg-accent)] bg-[var(--kg-accent-soft-bg)]' : 'border-[var(--kg-border)]')}>
      <span className={button + ' inline-flex items-center' + (draft || busy ? '' : primary)}>{draft ? 'Replace image' : 'Choose image'}</span>
      <span className="min-w-0 break-words">{fileName ? fileName + ' ·' : 'Choose, drop or paste a diagram.'} The original stays unchanged.</span>
      <input className="sr-only" type="file" aria-label="Choose image" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" disabled={!!busy} onChange={e => {
        const file = e.target.files?.[0]
        if (file) void load(file)
        e.target.value = ''
      }} /></label>
    {image && <label className="flex flex-wrap items-center gap-x-2"><input type="checkbox" checked={cutout} disabled={!!busy} onChange={toggleBackground} />
      Remove background <span className="text-[color:var(--kg-text-secondary)]">Best for a photo or illustration with one clear subject.</span></label>}
    {draft && <>
      <ImageSketchPreview key={cutout ? 'cutout' : 'full'} draft={draft} review={review} update={setReview} selected={selected} select={select} busy={!!busy} />
      {empty && <p role="alert">Restore at least one region to continue.</p>}
      <div className="flex flex-wrap justify-between gap-2">
        <button className={button} disabled={!!busy} onClick={ocr}>Suggest labels with OCR</button>
        <button className={button + (onCreate ? primary : '')} disabled={!!busy || empty} onClick={() => apply(true)}>Create sketch</button>
        {!onCreate && <button className={button + primary} disabled={!!busy || empty} onClick={() => apply(false)}>Apply to Canvas</button>}
      </div>
      <small>Loaded images are traced on this device, including when you remove a background. Optional browser OCR may download language and engine files.</small>
    </>}
    <p role="status" className="break-words">{busy || status}</p>
  </section>
}

// A view change can mount the SVG after the store commit. Fit the new layer once.
function fitWhenDrawn(id: string, documentName: string | null) {
  const observer = new MutationObserver(check)
  const timeout = setTimeout(() => observer.disconnect(), 5000)
  function check() {
    const state = useGraphStore.getState()
    if (state.markdownDocumentName !== documentName) {
      observer.disconnect()
      clearTimeout(timeout)
      return
    }
    if (!document.querySelector('[data-kg-layer="nodes"] [data-node-id="' + CSS.escape(id) + '"]')) return
    observer.disconnect()
    clearTimeout(timeout)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const current = useGraphStore.getState()
      if (current.markdownDocumentName === documentName && current.graphData?.nodes.some(n => n.id === id)) {
        current.requestZoom('fit', { intent: 'fitToView' })
      }
    }))
  }
  observer.observe(document.body, { childList: true, subtree: true })
  check()
}
