import React from 'react'
import { FloatingPanelCatalogHeader, floatingPanelCatalogBodyClassName, floatingPanelCatalogSurfaceClassName } from '@/lib/ui/floatingPanelCatalogLayout'
import { useGraphStore } from '@/hooks/useGraphStore'
import { normalizeComposedSourcePath } from '@/features/source-files/composedSourceSelection'
import { getWorkspaceFs } from '@/features/workspace-fs/workspaceFs'
import { readWorkspaceImportMarkdownSourceUrl } from '@/features/markdown-workspace/workspaceImport/sourceUrlIdentity'
import { loadWorkspaceSourceIndex, type WorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import { openFloatingPanelChatWithSeedWhenReady } from '@/features/chat/floatingPanelChat/floatingPanelChatOpenSeed'
import { loadPromptPresetInvocation } from '@/features/chat/promptPresetInvocation'
import {
  APP_BUILDER_MAX_BRIEF_BYTES, APP_BUILDER_MAX_SOURCE_BYTES, APP_BUILDER_REQUEST_DEADLINE_MS,
  AppBuilderRequestError, assertAppBuilderRequestActive, appBuilderRequestKey, digestText, toAppBuilderFailure, utf8ByteLength,
  type AppBuilderDraft, type AppBuilderFailure, type AppBuilderPreviewReceipt, type AppBuilderRequestContext,
  type AppBuilderSourceRef,
} from './appBuilderTypes'
import { buildAppBuilderDraft } from './appBuilderDraft'
import { buildAppBuilderFullDiff, buildAppBuilderPreviewSrcDoc } from './appBuilderReview'
import { downloadAppBuilderDraft } from './appBuilderArchive'
import { applyAppBuilderDraft, captureAppBuilderDiagramRef, readBoundAppBuilderInputs } from './appBuilderWorkspace'

type ReviewTab = 'preview' | 'diff'
type ActiveRequest = { controller: AbortController; timer: number; context: AppBuilderRequestContext }

const textFile = (name: string): boolean => /\.(?:md|markdown|mdown|txt)$/i.test(name)

export function AppBuilderFloatingPanelView() {
  const markdownDocumentName = useGraphStore(state => state.markdownDocumentName || '')
  const markdownDocumentText = useGraphStore(state => state.markdownDocumentText || '')
  const [brief, setBrief] = React.useState('')
  const [entries, setEntries] = React.useState<Array<{ path: string; name: string; sourceUrl: string }>>([])
  const [sourcePath, setSourcePath] = React.useState('')
  const [sourceRef, setSourceRef] = React.useState<AppBuilderSourceRef | undefined>()
  const [diagramRef, setDiagramRef] = React.useState<AppBuilderDraft['inputs']['diagramRef']>()
  const [draft, setDraft] = React.useState<AppBuilderDraft | null>(null)
  const [previewReceipt, setPreviewReceipt] = React.useState<AppBuilderPreviewReceipt | null>(null)
  const [reviewTab, setReviewTab] = React.useState<ReviewTab>('preview')
  const [reviewedDraftDigest, setReviewedDraftDigest] = React.useState('')
  const [visitedReviewTabs, setVisitedReviewTabs] = React.useState<ReadonlySet<ReviewTab>>(() => new Set(['preview']))
  const [busy, setBusy] = React.useState(false)
  const [requestActive, setRequestActive] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const [error, setError] = React.useState('')
  const [failure, setFailure] = React.useState<AppBuilderFailure | null>(null)
  const [appliedPath, setAppliedPath] = React.useState('')
  const inputRevision = React.useRef(0)
  const activeRequest = React.useRef<ActiveRequest | null>(null)
  const activeDraftRequestKey = React.useRef('')
  const briefBytes = utf8ByteLength(brief)
  const activeMapPath = normalizeComposedSourcePath(markdownDocumentName)

  const refreshPages = React.useCallback(async () => {
    setError('')
    try {
      const fs = await getWorkspaceFs()
      const rows = await fs.listEntries()
      const sources = loadWorkspaceSourceIndex()
      setEntries(rows.filter(row => row.kind === 'file' && textFile(row.name)).map(row => {
        const text = String(row.text || '')
        const source = sources[row.path] as WorkspaceEntrySource | undefined
        return { path: row.path, name: row.name, sourceUrl: readWorkspaceImportMarkdownSourceUrl(text) || (source?.kind === 'url' ? source.url : '') }
      }).sort((a, b) => a.path.localeCompare(b.path)))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  React.useEffect(() => { void refreshPages() }, [refreshPages])

  const startRequest = (): ActiveRequest | null => {
    if (activeRequest.current) return null
    const controller = new AbortController()
    const context = { signal: controller.signal, deadlineAt: Date.now() + APP_BUILDER_REQUEST_DEADLINE_MS }
    const request = { controller, context, timer: window.setTimeout(() => controller.abort(), APP_BUILDER_REQUEST_DEADLINE_MS) }
    activeRequest.current = request
    setRequestActive(true)
    setFailure(null)
    return request
  }

  const finishRequest = (request: ActiveRequest) => {
    window.clearTimeout(request.timer)
    if (activeRequest.current === request) {
      activeRequest.current = null
      setRequestActive(false)
    }
  }

  const cancelRequest = () => activeRequest.current?.controller.abort()

  React.useEffect(() => () => {
    if (activeRequest.current) {
      window.clearTimeout(activeRequest.current.timer)
      activeRequest.current.controller.abort()
    }
  }, [])

  const changeBrief = (value: string) => {
    cancelRequest()
    inputRevision.current += 1
    activeDraftRequestKey.current = ''
    setBrief(value)
    setDraft(null)
    setPreviewReceipt(null)
    setReviewedDraftDigest('')
    setAppliedPath('')
    setError('')
    setFailure(null)
  }

  const openProcessPreset = async () => {
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await loadPromptPresetInvocation('canvas-process')
      if ('error' in result) throw new Error(result.error)
      const suffix = brief.trim() ? `\n\nAdapt this editable process map to the app brief below. Keep it as a flow diagram; do not generate app source.\nBrief: ${brief.trim()}` : '\n\nUse this process map as the starting point for an app flow. Keep it editable; do not generate app source.'
      if (!openFloatingPanelChatWithSeedWhenReady({ text: `${result.prompt}${suffix}`, mode: 'replace', delivery: 'queuedHandoff', submit: false })) throw new Error('Unable to open the existing Canvas Chat route.')
      setMessage('Process-map preset is ready in Chat. Review it and press Send when you choose.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }

  const openProviderFreePath = () => {
    const label = brief.trim().replace(/[\r\n:]/g, ' ').slice(0, 60) || 'App flow'
    const prompt = `/canvas.project @canvas #canvas Diagram Brief → ${label} → Map → Draft → Review`
    if (!openFloatingPanelChatWithSeedWhenReady({ text: prompt, mode: 'replace', delivery: 'queuedHandoff', submit: false })) {
      setError('Unable to open Canvas Chat.')
      return
    }
    setMessage('Provider-free flow syntax is ready in Chat. Review it and press Send to draw locally.')
    setError('')
  }

  const acceptSource = async () => {
    if (!sourcePath) { cancelRequest(); inputRevision.current += 1; activeDraftRequestKey.current = ''; setSourceRef(undefined); setError(''); setDraft(null); setPreviewReceipt(null); setReviewedDraftDigest(''); return }
    const revision = inputRevision.current
    const selectedPath = sourcePath
    setBusy(true); setError(''); setMessage('')
    try {
      const fs = await getWorkspaceFs()
      const text = await fs.readFileText(selectedPath)
      if (text === null) throw new Error('Selected workspace page is no longer available.')
      if (utf8ByteLength(text) > APP_BUILDER_MAX_SOURCE_BYTES) throw new Error('Selected page exceeds the 480,000 byte intake limit.')
      const sources = loadWorkspaceSourceIndex()
      const current = entries.find(entry => entry.path === selectedPath)
      const ref: AppBuilderSourceRef = { workspacePath: selectedPath, sourceUrl: current?.sourceUrl || '', digest: await digestText(text) }
      if (revision !== inputRevision.current) return
      inputRevision.current += 1
      activeDraftRequestKey.current = ''
      setSourceRef(ref); setDraft(null); setAppliedPath('')
      setPreviewReceipt(null)
      setReviewedDraftDigest('')
      setMessage(`Source page accepted · ${ref.workspacePath} · SHA-256 ${ref.digest.slice(0, 12)}${sources[selectedPath] ? '' : ' · local file'}`)
    } catch (cause) { if (revision === inputRevision.current) setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }

  const acceptDiagram = async () => {
    const revision = inputRevision.current
    const acceptedPath = activeMapPath
    const acceptedText = markdownDocumentText
    setBusy(true); setError(''); setMessage('')
    try {
      if (!acceptedPath) throw new Error('Open a saved Markdown Canvas document first.')
      const captured = await captureAppBuilderDiagramRef(acceptedPath, acceptedText)
      const active = useGraphStore.getState()
      if (revision !== inputRevision.current || normalizeComposedSourcePath(active.markdownDocumentName) !== acceptedPath || active.markdownDocumentText !== acceptedText) return
      inputRevision.current += 1
      activeDraftRequestKey.current = ''
      setDiagramRef({ workspacePath: captured.path, digest: captured.digest })
      setDraft(null); setAppliedPath('')
      setPreviewReceipt(null)
      setReviewedDraftDigest('')
      setMessage(`Canvas map accepted · ${captured.path} · SHA-256 ${captured.digest.slice(0, 12)}`)
    } catch (cause) { if (revision === inputRevision.current) setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }

  const buildDraft = async () => {
    if (!diagramRef || activeRequest.current) return
    const revision = inputRevision.current
    const request = startRequest()
    if (!request) return
    let requestKey: string | undefined
    setBusy(true); setError(''); setMessage('')
    try {
      requestKey = await appBuilderRequestKey({ brief: brief.trim(), diagramRef, sourceRef })
      assertAppBuilderRequestActive(request.context)
      const input = await readBoundAppBuilderInputs({ brief, diagramRef, sourceRef }, request.context)
      if (revision !== inputRevision.current) return
      const result = await buildAppBuilderDraft(input, request.context)
      if (revision !== inputRevision.current) return
      if (result.ok === false) {
        activeDraftRequestKey.current = ''
        setDraft(null); setFailure(result.failure); setError(result.failure.message)
        return
      }
      assertAppBuilderRequestActive(request.context)
      const next = result.value
      const current = await readBoundAppBuilderInputs({ brief, diagramRef, sourceRef }, request.context)
      assertAppBuilderRequestActive(request.context)
      if (await appBuilderRequestKey(current) !== requestKey) throw new AppBuilderRequestError('input-stale', 'The accepted brief, source page, or Canvas map changed while the draft was being built.')
      assertAppBuilderRequestActive(request.context)
      activeDraftRequestKey.current = next.requestKey
      setDraft(next); setReviewTab('preview'); setVisitedReviewTabs(new Set(['preview'])); setReviewedDraftDigest(''); setAppliedPath('')
      setPreviewReceipt(null)
      setMessage(`Local draft ready · ${next.moduleCount} files · ${next.bytes.toLocaleString()} UTF-8 bytes · 0 provider calls`)
    } catch (cause) {
      if (revision === inputRevision.current) {
        const nextFailure = toAppBuilderFailure(cause, requestKey)
        activeDraftRequestKey.current = ''
        setDraft(null); setFailure(nextFailure); setError(nextFailure.message)
      }
    } finally { finishRequest(request); setBusy(false) }
  }

  const verifyDraftInputs = async (candidate: AppBuilderDraft, context?: AppBuilderRequestContext) => {
    const current = await readBoundAppBuilderInputs({ brief, diagramRef: candidate.inputs.diagramRef, sourceRef: candidate.inputs.sourceRef }, context)
    assertAppBuilderRequestActive(context)
    const requestKey = await appBuilderRequestKey(current)
    assertAppBuilderRequestActive(context)
    if (requestKey !== candidate.requestKey) throw new AppBuilderRequestError('input-stale', 'The brief or accepted source changed. Rebuild the draft before continuing.')
  }

  const exportDraft = async () => {
    if (!draft) return
    if (draft.lifecycleState !== 'reviewed' || reviewedDraftDigest !== draft.digest) { setError('Review the preview and complete source diff before export.'); return }
    if (activeRequest.current) return
    const revision = inputRevision.current
    const request = startRequest()
    if (!request) return
    setBusy(true); setError(''); setMessage('')
    try {
      await verifyDraftInputs(draft, request.context)
      if (revision !== inputRevision.current) throw new AppBuilderRequestError('input-stale', 'The build inputs changed. Rebuild before exporting.')
      assertAppBuilderRequestActive(request.context)
      downloadAppBuilderDraft(draft)
      setDraft({ ...draft, lifecycleState: 'exported' })
      setMessage('Source ZIP exported. Extract index.html to reopen the self-contained app offline.')
    } catch (cause) {
      const nextFailure = toAppBuilderFailure(cause, draft.requestKey)
      if (revision === inputRevision.current) {
        setDraft({ ...draft, lifecycleState: 'failed' }); setReviewedDraftDigest('')
      }
      setFailure(nextFailure); setError(nextFailure.message)
    }
    finally { finishRequest(request); setBusy(false) }
  }

  const applyDraft = async () => {
    if (!draft) return
    if (draft.lifecycleState !== 'reviewed' || reviewedDraftDigest !== draft.digest) { setError('Review the preview and complete source diff before apply.'); return }
    if (activeRequest.current) return
    const revision = inputRevision.current
    const request = startRequest()
    if (!request) return
    setBusy(true); setError(''); setMessage('')
    try {
      await verifyDraftInputs(draft, request.context)
      const path = await applyAppBuilderDraft(draft, async () => {
        if (revision !== inputRevision.current) throw new AppBuilderRequestError('input-stale', 'The build inputs changed. Rebuild before applying.')
        await verifyDraftInputs(draft, request.context)
        if (revision !== inputRevision.current) throw new AppBuilderRequestError('input-stale', 'The build inputs changed. Rebuild before applying.')
      }, request.context)
      setAppliedPath(path)
      setDraft({ ...draft, lifecycleState: 'applied' })
      setMessage(`Applied to local WorkspaceFs · ${path}`)
      await refreshPages()
    } catch (cause) {
      const nextFailure = toAppBuilderFailure(cause, draft.requestKey)
      if (revision === inputRevision.current) {
        setDraft({ ...draft, lifecycleState: 'failed' }); setReviewedDraftDigest('')
      }
      setFailure(nextFailure); setError(nextFailure.message)
    }
    finally { finishRequest(request); setBusy(false) }
  }

  const draftLocked = !brief.trim() || briefBytes > APP_BUILDER_MAX_BRIEF_BYTES || !diagramRef || busy
  return (
    <section aria-label="Build app" className={floatingPanelCatalogSurfaceClassName()}>
      <FloatingPanelCatalogHeader title="Build app" subtitle="Local static PWA · provider off · no deployment" actionsLabel="App builder controls" />
      <div className={floatingPanelCatalogBodyClassName()}>
        <p className="text-xs text-muted-foreground">Use the existing Canvas map, review a bounded draft, then explicitly apply or export it. Imported content stays untrusted reference text.</p>
        <label className="mt-3 block text-sm font-medium" htmlFor="app-builder-brief">App brief</label>
        <textarea id="app-builder-brief" value={brief} onChange={event => changeBrief(event.target.value)} maxLength={APP_BUILDER_MAX_BRIEF_BYTES}
          className="mt-1 min-h-24 w-full rounded border bg-background p-2 text-sm" placeholder="What should the app help someone do?" />
        <p className="text-right text-xs text-muted-foreground">{briefBytes.toLocaleString()} / {APP_BUILDER_MAX_BRIEF_BYTES} UTF-8 bytes</p>

        <section className="mt-4 rounded border p-3" aria-label="Optional source page">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Optional source page</h3>
            <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => void refreshPages()} disabled={busy}>Refresh workspace</button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <select aria-label="Select an optional local source page" className="min-w-0 flex-1 rounded border bg-background p-2 text-sm" value={sourcePath}
              onChange={event => { cancelRequest(); inputRevision.current += 1; activeDraftRequestKey.current = ''; setSourcePath(event.target.value); setSourceRef(undefined); setDraft(null); setPreviewReceipt(null); setReviewedDraftDigest(''); setAppliedPath('') }}>
              <option value="">No source page</option>
              {entries.map(entry => <option key={entry.path} value={entry.path}>{entry.path}{entry.sourceUrl ? ' · imported URL' : ''}</option>)}
            </select>
            <button type="button" className="rounded border px-3 py-2 text-sm" onClick={() => void acceptSource()} disabled={busy || !sourcePath}>Accept page</button>
          </div>
          {sourceRef && <p className="mt-2 break-all text-xs text-muted-foreground">Bound: {sourceRef.workspacePath} · SHA-256 {sourceRef.digest.slice(0, 12)}{sourceRef.sourceUrl ? ` · ${sourceRef.sourceUrl}` : ' · local source'}</p>}
        </section>

        <section className="mt-4 rounded border p-3" aria-label="Canvas app map">
          <h3 className="text-sm font-semibold">Editable app map</h3>
          <p className="mt-1 break-all text-xs text-muted-foreground">Current Canvas document: {activeMapPath || 'none open'}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="rounded border px-3 py-2 text-sm" onClick={openProcessPreset} disabled={busy}>Open process-map preset in Chat</button>
            <button type="button" className="rounded border px-3 py-2 text-sm" onClick={openProviderFreePath} disabled={busy}>Open provider-free flow in Chat</button>
            <button type="button" className="rounded border px-3 py-2 text-sm" onClick={() => void acceptDiagram()} disabled={busy || !activeMapPath}>Accept current map</button>
          </div>
          {diagramRef && <p className="mt-2 break-all text-xs text-muted-foreground">Bound: {diagramRef.workspacePath} · SHA-256 {diagramRef.digest.slice(0, 12)}</p>}
          <p className="mt-2 text-xs text-muted-foreground">Chat opens with a catalog preset or connector-based local flow ready. It never auto-sends; the local flow is parsed on-device without a provider call.</p>
        </section>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="rounded bg-emerald-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void buildDraft()} disabled={draftLocked}>{busy ? 'Working…' : 'Build local draft'}</button>
          {requestActive && <button type="button" className="rounded border px-3 py-2 text-sm" onClick={cancelRequest}>Cancel request</button>}
          <span className="text-xs text-muted-foreground">0 tokens · $0 · ≤8 files · ≤80,000 bytes</span>
        </div>

        {message && <p role="status" className="mt-3 break-words text-sm text-emerald-800">{message}</p>}
        {error && <p role="alert" className="mt-3 break-words text-sm text-red-700">{error}</p>}
        {failure && <p className="mt-1 break-all text-xs text-muted-foreground">Failure: <code>{failure.code}</code>{failure.requestKey ? ` · request ${failure.requestKey}` : ''}{failure.retryable ? ' · retry allowed for the same request' : ''}</p>}

        {draft && <section className="mt-5 rounded border p-3" aria-label="Review generated app">
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div><h3 className="text-sm font-semibold">Review: {draft.title}</h3><p className="text-xs text-muted-foreground">{draft.moduleCount} modules · {draft.bytes.toLocaleString()} bytes · SHA-256 {draft.digest.slice(0, 12)}</p></div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="rounded border px-3 py-2 text-sm" onClick={() => void exportDraft().catch(cause => setError(cause instanceof Error ? cause.message : String(cause)))} disabled={busy || draft.lifecycleState !== 'reviewed' || reviewedDraftDigest !== draft.digest}>Export source ZIP</button>
              <button type="button" className="rounded border px-3 py-2 text-sm" onClick={() => void applyDraft()} disabled={busy || draft.lifecycleState !== 'reviewed' || reviewedDraftDigest !== draft.digest}>Apply to local workspace</button>
            </div>
          </header>
          <p className="mt-2 text-xs text-muted-foreground">Every output file is shown below as an addition. Preview runs in a sandboxed opaque-origin frame with network, forms, workers and storage disabled.</p>
          <nav className="mt-3 flex gap-2" aria-label="App source review">
            <button type="button" className="rounded border px-3 py-1.5 text-sm" aria-pressed={reviewTab === 'preview'} onClick={() => { setReviewTab('preview'); setVisitedReviewTabs(previous => new Set([...previous, 'preview'])) }}>360 px preview</button>
            <button type="button" className="rounded border px-3 py-1.5 text-sm" aria-pressed={reviewTab === 'diff'} onClick={() => { setReviewTab('diff'); setVisitedReviewTabs(previous => new Set([...previous, 'diff'])) }}>Full source diff</button>
          </nav>
          <button type="button" className="mt-3 rounded border px-3 py-2 text-sm" disabled={busy || !visitedReviewTabs.has('preview') || !visitedReviewTabs.has('diff') || previewReceipt?.requestKey !== draft.requestKey || previewReceipt?.draftDigest !== draft.digest || draft.lifecycleState === 'applied' || draft.lifecycleState === 'exported'}
            onClick={() => { setDraft({ ...draft, lifecycleState: 'reviewed' }); setReviewedDraftDigest(draft.digest) }}>
            {draft.lifecycleState === 'reviewed' ? 'Review confirmed' : 'Confirm preview and full diff review'}
          </button>
          {previewReceipt?.requestKey === draft.requestKey && previewReceipt.draftDigest === draft.digest && <p role="status" className="mt-2 text-xs text-muted-foreground">Preview receipt · {previewReceipt.viewportWidthCssPx} CSS px · opaque origin · network denied · {previewReceipt.renderedAt}</p>}
          {reviewTab === 'preview' ? <div className="mx-auto mt-3 max-w-full overflow-x-auto rounded-xl border bg-white">
            <iframe title="Sandboxed local app preview" sandbox="allow-scripts" referrerPolicy="no-referrer"
              srcDoc={buildAppBuilderPreviewSrcDoc(draft.files.find(file => file.path === 'index.html')?.text || '')}
              onLoad={() => { if (activeDraftRequestKey.current === draft.requestKey) setPreviewReceipt({ requestKey: draft.requestKey, draftDigest: draft.digest, viewportWidthCssPx: 360, origin: 'opaque', networkPolicy: 'deny-all', renderedAt: new Date().toISOString() }) }}
              className="block h-[620px] w-[360px] border-0" />
          </div> : <pre className="mt-3 max-h-[28rem] overflow-auto rounded bg-slate-950 p-3 text-xs leading-5 text-slate-100" aria-label="Complete generated source diff">{buildAppBuilderFullDiff(draft)}</pre>}
          {appliedPath && <p className="mt-3 text-sm">Local project: <code>{appliedPath}</code></p>}
        </section>}
      </div>
    </section>
  )
}
