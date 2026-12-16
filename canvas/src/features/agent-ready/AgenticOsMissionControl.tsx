import { PanelSelect } from '@/lib/ui/panelFormControls'
import type { MissionDashboardSnapshot } from './agentMissionDashboardSnapshot'
import type { AgentRunView } from './agentRunInspectionStore'
import { readWorkspaceObservation } from './workspaceObservation'
import DashboardWidgetFlip from '@/components/DashboardCanvas/DashboardWidgetFlip'
import React from 'react'
import { useDashboardWidgets, widgetSettings } from '@/components/DashboardCanvas/dashboardWidgetConfiguration'
import { DashboardCardView, DashboardMetricGrid } from '@/components/DashboardCanvas/DashboardWidgets'
import { agentRunInspectionJson, importAgentRunFile } from './agentRunImport'
import { AgentRunSpanViews, durationLabel } from './AgentRunSpanViews'
import { AgentRunMetricSelector } from './AgentRunMetricSelector'
import { AgentRunTable } from './AgentRunTable'
import { DEFAULT_SPAN_METRICS, toggleSpanMetric, type SpanMetric } from './agentRunSpanMetric'
import { readValidationObservation, validationTrace, type ValidationObservation } from './validationObservationProjection'
import { openAgentRunInspection, activateAgentRunWorkspace, closeAgentRunInspection, useAgentRunInspection, useAgentRunWorkspace, updateAgentRunInspection, selectAgentRunInspection, filterAgentRunInspection, selectAgentRunView } from './agentRunInspectionStore'
import { AGENT_RUN_CANVAS_VIEWS } from '@/lib/canvas/canvasViewInvocationContract.mjs'
import type { ObservationListener } from './durableRunStream'
import type { RunOperation } from 'agentic-os/agents/invocation'
import { GraphDataTableDomTableView } from '@/features/graph-data-table/ui/GraphDataTableDomTableView'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { invokeDurableRun, clearDurableRunSession } from './durableRunTransport'
import { readRunIndex, readRunTrace, runRows, RUN_COLUMNS, visibleSpanTree, traceGraph, spanNodeId,
  numberLabel, resourceLabels, traceResources, known, record, sourceLink, workflowSourceLink, comparable, type RunIndex, type RunTrace } from './missionControlProjection'

const GraphCanvasInspection = React.lazy(() => import('@/components/GraphCanvas/GraphCanvasInspection'))
const views = Object.entries<string>(AGENT_RUN_CANVAS_VIEWS).map(([key, label]) => ({ key, label }))
export const evaluationScopeNotice = 'Results apply only to this suite, cohort, and recorded revisions. They are not a general safety certification or release approval.'
export function shouldRenderSubjectEvaluationPanel(retainedSnapshot: boolean, workspace: boolean, view: string): boolean {
  return !retainedSnapshot && (!workspace || view === 'evidence' || view === 'comparison')
}
const button = `${UI_THEME_TOKENS.control.singleLine} inline-block rounded border text-sm disabled:opacity-50 ${UI_THEME_TOKENS.button.neutralMuted}`
const inputStyle = { minWidth: 0, maxWidth: '100%', border: '1px solid var(--kg-border)', borderRadius: 6,
  background: 'var(--kg-panel-bg)', color: 'var(--kg-text-primary)' } as const
type Selection = { runId: string | null; spanId: string | null }
const emptySelection: Selection = { runId: null, spanId: null }

export default function AgenticOsMissionControl({ onOpenWorkspace, workspace = false, preview = false, retained, retainedSpanId, onRetainedSpan, retainedView, onRetainedView }: { onOpenWorkspace?: () => void; workspace?: boolean; preview?: boolean; retained?: MissionDashboardSnapshot; retainedSpanId?: string | null; onRetainedSpan?: (id: string | null) => void; retainedView?: AgentRunView; onRetainedView?: (view: AgentRunView) => void }) {
  const widgetConfig = useDashboardWidgets()
  const viewSettings = widgetSettings(widgetConfig.document, 'mission:tree')
  const inspection = useAgentRunInspection(), workspaceSession = useAgentRunWorkspace(), initial = workspace ? inspection : null
  const inspectionRef = React.useRef(inspection)
  inspectionRef.current = inspection
  const scopeExpiry = React.useRef(initial?.expiresAt ?? 0)
  const [index, setIndex] = React.useState<RunIndex | null>(null), [trace, setTrace] = React.useState<RunTrace | null>(retained?.trace ?? initial?.trace ?? null)
  const [selection, setSelection] = React.useState<Selection>(initial ? { runId: initial.trace.runId, spanId: initial.spanId } : emptySelection), selected = React.useRef(selection)
  selected.current = selection
  const scope = React.useRef<string | null>(initial?.scope ?? null), active = React.useRef<AbortController | null>(null)
  const mutating = React.useRef(false)
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [notice, setNotice] = React.useState('')
  const [topologyDetail, setTopologyDetail] = React.useState<'all' | 'agents'>('agents')
  const [spanMetrics, setSpanMetrics] = React.useState<SpanMetric[]>(DEFAULT_SPAN_METRICS)
  const [localView, setLocalView] = React.useState('tree'), [localSearch, setLocalSearch] = React.useState(''), [live, setLive] = React.useState(false)
  const requestedView = retained ? retainedView ?? 'tree' : workspace ? workspaceSession?.view ?? 'topology' : localView, setView = retained ? (view: string) => onRetainedView?.(view as AgentRunView) : workspace ? selectAgentRunView : setLocalView
  const view = views.some(item => item.key === requestedView) ? requestedView : 'tree'
  const search = workspace ? inspection?.search ?? '' : localSearch, setSearch = workspace ? filterAgentRunInspection : setLocalSearch
  const [online, setOnline] = React.useState(navigator.onLine), [visible, setVisible] = React.useState(!document.hidden)
  const [backoff, setBackoff] = React.useState(5000), [expiry, setExpiry] = React.useState(initial?.expiresAt ?? 0)
  const [query, setQuery] = React.useState<Record<string, unknown>>({ limit: 32 })
  const [baseline, setBaseline] = React.useState<RunTrace | null>(null), [comparison, setComparison] = React.useState<unknown>(null)
  const [localReport, setLocalReport] = React.useState<ValidationObservation | null>(initial?.trace.localObservation ?? null)
  const importAttempt = React.useRef(0)
  const workspaceFeed = Boolean(trace?.workspaceObservation)
  const local = Boolean(retained || trace?.localObservation || trace?.localImport)
  React.useEffect(() => () => { importAttempt.current++ }, [])
  const stop = React.useCallback(() => {
    if (mutating.current && active.current) setNotice('Evaluation may have been accepted. Refresh its evidence before another action.')
    active.current?.abort(); active.current = null; setBusy(false)
  }, [])
  const clear = React.useCallback(() => {
    if (!workspace || inspectionRef.current) closeAgentRunInspection()
    scope.current = null; selected.current = emptySelection
    setLocalReport(null); setIndex(null); setTrace(null); setSelection(emptySelection); setBaseline(null); setComparison(null); setExpiry(0)
  }, [workspace])
  const perform = React.useCallback(async (operation: (signal: AbortSignal) => Promise<void>, mutation = false) => {
    if (retained || active.current || !navigator.onLine || document.hidden) return
    const controller = new AbortController(); active.current = controller; mutating.current = mutation; setBusy(true); setError('')
    try {
      await operation(controller.signal)
      if (!controller.signal.aborted) setBackoff(5000)
    } catch (failure) {
      if (controller.signal.aborted) return
      const cause = failure as Error & { denied?: boolean; uncertain?: boolean; observationInvalid?: boolean }
      if (cause.denied || cause.observationInvalid) { clear(); clearDurableRunSession() }
      setError(cause.message || 'Runtime unavailable.'); setBackoff(delay => Math.min(60000, delay * 2))
      if (mutation || cause.uncertain) setNotice('Refresh to inspect the evaluation outcome. An uncertain request is never retried automatically.')
    } finally {
      if (active.current === controller) { active.current = null; mutating.current = false; setBusy(false) }
    }
  }, [clear, retained])
  const call = async (operation: RunOperation, input: Record<string, unknown>, signal: AbortSignal, observe?: ObservationListener) => {
    const result = await invokeDurableRun(operation, input, signal, value => { signal.throwIfAborted(); observe?.(value) }); signal.throwIfAborted()
    const value = record(result)
    if (value.status === 'blocked' || value.httpStatus === 401 || value.httpStatus === 403 || value.writeResultUnknown)
      throw Object.assign(Error(String(value.reasonCode || value.code || 'Runtime unavailable.')), {
        denied: value.httpStatus === 401 || value.httpStatus === 403 || ['principal_expired', 'run_forbidden', 'toolkit_denied'].includes(String(value.reasonCode)),
        uncertain: value.writeResultUnknown === true,
      })
    return result
  }
  const loadTrace = async (runId: string, signal: AbortSignal, cursor?: string) => {
    let streamed = false
    const accept = (value: unknown) => {
      const result = readRunTrace(value, runId)
      if (selected.current.runId !== runId) return
      streamed = true; setTrace(result)
      const expiresAt = Math.min(scopeExpiry.current, result.observedAt + 60000, result.expiresAt)
      setExpiry(expiresAt)
      if (workspace && scope.current) updateAgentRunInspection({ trace: result, scope: scope.current,
        expiresAt, spanId: selected.current.spanId })
    }
    const result = await call('trace', { runId, limit: 32, ...(cursor ? { cursor } : {}) }, signal, accept)
    if (!streamed) accept(result)
  }
  const refresh = React.useCallback((cursor?: string) => perform(async signal => {
    const localTrace = await readWorkspaceObservation(signal)
    if (localTrace) {
      const nextScope = `workspace:${localTrace.runId}`, expiresAt = localTrace.localImport!.importedAt + 60000
      const spanId = localTrace.spans.some(s => s.spanId === selected.current.spanId) ? selected.current.spanId : null
      const first = scope.current !== nextScope
      scope.current = nextScope; scopeExpiry.current = expiresAt; selected.current = { runId: localTrace.runId, spanId }
      setTrace(localTrace); setSelection(selected.current); setExpiry(expiresAt); setIndex(null); setLocalReport(null)
      if (first) { setLive(true); setBaseline(null); setComparison(null) }
      if (workspace) {
        if (first) openAgentRunInspection({ trace: localTrace, scope: nextScope, expiresAt, spanId, search: '', view: 'tree' })
        else updateAgentRunInspection({ trace: localTrace, scope: nextScope, expiresAt, spanId })
      }
      setNotice('Streaming the selected .workspace archive · read only · source receipts retain their original revisions.')
      return
    }
    if (scope.current?.startsWith('workspace:')) throw Error('The .workspace source was removed. Select a valid native manifest to resume.')
    const result = readRunIndex(await call('query', { ...query, ...(cursor ? { cursor } : {}) }, signal))
    const changed = scope.current !== null && scope.current !== result.access.scope
    if (changed) { clear(); setNotice('The authenticated scope changed. Select a run from the new snapshot.') }
    scope.current = result.access.scope; setIndex(result)
    scopeExpiry.current = Math.min(result.observedAt + 60000, result.access.expiresAt); setExpiry(scopeExpiry.current)
    const id = selected.current.runId
    if (!changed && id && result.items.some(r => r.runId === id)) await loadTrace(id, signal)
    else { if (workspace && selected.current.runId) closeAgentRunInspection(); selected.current = emptySelection; setSelection(emptySelection); setTrace(null) }
  }), [query, perform, clear])
  // A Launch import can replace an already mounted live workspace without remounting its panes.
  React.useEffect(() => {
    if (!workspace || !inspection || scope.current === inspection.scope) return
    stop(); scope.current = inspection.scope; scopeExpiry.current = inspection.expiresAt
    selected.current = { runId: inspection.trace.runId, spanId: inspection.spanId }
    setTrace(inspection.trace); setSelection(selected.current); setExpiry(inspection.expiresAt)
    setLocalReport(inspection.trace.localObservation ?? null); setIndex(null); setBaseline(null); setComparison(null)
    setLive(false); setError(''); setNotice('')
  }, [workspace, inspection?.scope, stop])
  // Existing evidence opens without fetching; explicit empty activation discovers authorized runs.
  React.useEffect(() => { if (!retained && !preview && (!workspace || !initial)) { stop(); clear(); void refresh() } }, [query, workspace, preview])
  React.useEffect(() => {
    if (retained) return
    const change = () => {
      setOnline(navigator.onLine); setVisible(!document.hidden)
      if (!navigator.onLine || document.hidden) stop()
    }
    const authority = () => { stop(); clear(); clearDurableRunSession(); setNotice('Authority changed. Refresh to obtain a new snapshot.') }
    window.addEventListener('online', change); window.addEventListener('offline', change)
    document.addEventListener('visibilitychange', change); window.addEventListener('agentic-os:authority-change', authority)
    return () => {
      active.current?.abort(); active.current = null; scope.current = null; clearDurableRunSession()
      window.removeEventListener('online', change); window.removeEventListener('offline', change)
      document.removeEventListener('visibilitychange', change); window.removeEventListener('agentic-os:authority-change', authority)
    }
  }, [stop, clear])
  React.useEffect(() => {
    if (preview || local && !workspaceFeed || !live || !online || !visible || busy) return
    const timer = window.setTimeout(() => { void refresh() }, workspaceFeed ? Math.max(15000, backoff) : backoff)
    return () => window.clearTimeout(timer)
  }, [preview, local, workspaceFeed, live, online, visible, busy, backoff, refresh])
  React.useEffect(() => {
    if (retained || !expiry) return
    const timer = window.setTimeout(() => { stop(); clear(); setNotice('Snapshot expired. Refresh to reauthorize inspection.') }, Math.max(0, expiry - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expiry, stop, clear])
  const chooseRun = (runId: string) => {
    if (busy || !navigator.onLine || !index?.items.some(r => r.runId === runId)) return
    selected.current = { runId, spanId: null }; setSelection(selected.current); setTrace(null); setComparison(null)
    void perform(signal => loadTrace(runId, signal))
  }
  const chooseSpan = (spanId: string | null) => {
    if (retained) onRetainedSpan?.(spanId); else if (workspace) selectAgentRunInspection(spanId)
    setSelection(current => ({ ...current, spanId }))
  }
  React.useEffect(() => {
    if (workspace && inspection?.trace.runId === selected.current.runId)
      setSelection(current => current.spanId === inspection.spanId ? current : { ...current, spanId: inspection.spanId })
  }, [workspace, inspection?.spanId, inspection?.trace.runId])
  React.useEffect(() => { if (retained) setSelection({ runId: retained.trace.runId, spanId: retainedSpanId ?? null }) }, [retained, retainedSpanId])
  const spans = React.useMemo(() => visibleSpanTree(trace?.spans ?? [], search), [trace, search])
  const topology = React.useMemo(() => trace ? traceGraph(trace, search, topologyDetail) : null, [trace, search, topologyDetail])
  const span = trace?.spans.find(s => s.spanId === selection.spanId) ?? null
  const subjectDigest = selection.spanId ? span?.subjectDigest : trace?.subjectDigest
  const evaluated = selection.spanId ? span?.evaluation : trace?.evaluation
  const mayWrite = !local && online && visible && !busy && expiry > Date.now()
  const evaluate = () => {
    if (!trace || !subjectDigest || !mayWrite || selection.spanId && !span) return
    const request = { runId: trace.runId, ...(span ? { spanId: span.spanId } : {}), subjectDigest,
      operationId: crypto.randomUUID(), evidence: { id: `subject-${subjectDigest}`, digest: subjectDigest } }
    void perform(async signal => {
      const result = record(await call('evaluate', request, signal))
      if (result.writeResultUnknown || result.status === 'blocked') throw Error(String(result.reasonCode || 'Evaluation unavailable.'))
      setNotice('Evaluation observed. Scores do not authorize a release or payment.')
      await loadTrace(trace.runId, signal)
    }, true)
  }
  const compare = () => {
    if (!trace || !baseline || !comparable(baseline, trace)) return
    void perform(async signal => setComparison(await call('compare', {
      cohortId: trace.cohortId, baseline: baseline.candidate, candidate: trace.candidate,
    }, signal)))
  }
  const exportMetadata = () => {
    if (!trace || !retained && expiry <= Date.now()) return
    const url = URL.createObjectURL(new Blob([trace.localObservation ? JSON.stringify(trace.localObservation, null, 2) : agentRunInspectionJson(trace, selection.spanId, expiry)], { type: 'application/json' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = trace.localObservation ? 'validation-observation.json' : 'agent-run-metadata.json'; anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  const openWorkspace = () => {
    if (!trace || !scope.current || expiry <= Date.now()) return
    try {
      activateAgentRunWorkspace('topology', 'editor')
      openAgentRunInspection({ trace, scope: scope.current, expiresAt: expiry, spanId: selection.spanId, search })
      onOpenWorkspace?.()
    } catch (failure) { setError((failure as Error).message) }
  }
  const showLocalReport = (report: ValidationObservation, offset = 0) => {
    const result = validationTrace(report, offset), expiresAt = result.expiresAt
    scope.current = `local:${result.runId}`; scopeExpiry.current = expiresAt
    selected.current = { runId: result.runId, spanId: null }
    setSelection(selected.current); setTrace(result); setIndex(null); setExpiry(expiresAt)
    setBaseline(null); setComparison(null); setError(''); setLive(false); setLocalReport(report)
    if (workspace) openAgentRunInspection({ trace: result, scope: scope.current, expiresAt, spanId: null, search: '', view: workspaceSession?.view ?? 'tree' })
    setNotice('Local validation observation · read only · retained in memory for 60 seconds. No provider authority.')
  }
  const importReport = async (file: File | undefined) => {
    if (!file) return
    stop(); const attempt = ++importAttempt.current
    try {
      if (file.size > 128000) throw Error('Validation observation exceeds 128 KB.')
      const contents = await file.text()
      if (attempt !== importAttempt.current) return
      showLocalReport(readValidationObservation(contents))
    } catch (failure) { if (attempt === importAttempt.current) setError((failure as Error).message) }
  }
  const workflow = record(trace?.profile.workflow), workflowUrl = trace ? workflowSourceLink(trace) : null
  const context = trace?.context, planUrl = sourceLink(context ?? null), resources = trace?.resources
  const sourceConfiguration = <>
    <section aria-label="Run source" className="space-y-2"><h4 className="font-semibold">Run source</h4>
    <header className="flex flex-wrap items-center justify-between gap-2 pb-3">

      <label className={button}>Import local file<input type="file" accept=".json,application/json" className="sr-only" aria-label="Import local file"
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importAgentRunFile(file, onOpenWorkspace, preview || workspace ? 'canvas' : 'editor').then(handled => {
          if (!handled) setError('Choose a native run trace or exported inspection JSON file. Validation reports use Import validation report.')
        }) }} /></label>
      <button type="button" className={button} disabled={local && !workspaceFeed || busy || !online} onClick={() => {
        if (preview) { activateAgentRunWorkspace('tree'); onOpenWorkspace?.() } else void refresh()
      }}>{preview ? 'Connect runtime' : 'Refresh runs'}</button>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={preview || local && !workspaceFeed} checked={live} onChange={e => setLive(e.target.checked)} />Live · ≥5 s</label>
      <label className={button}>Import validation report<input type="file" accept=".json,application/json" className="sr-only"
        aria-label="Import validation report" onChange={event => { void importReport(event.target.files?.[0]); event.target.value = '' }} /></label>
      {local && <button className={button} onClick={() => { stop(); clear() }}>Close local report</button>}
    </header>
    <p role="status" className="pb-2 text-xs">{preview ? 'Import a local observation to begin · no runtime connection' : workspaceFeed ? (!online ? '.workspace · offline' : !visible ? '.workspace · paused while hidden' : live ? '.workspace · SSE snapshots every 15 s' : '.workspace · stream paused') : local ? 'Local file · read only · no polling' : !online ? trace || index ? 'Offline · cached inspection only' : 'Offline · connect to read authorized runs' : !visible ? 'Paused while hidden' : busy ? index ? 'Reading runtime…' : 'Connecting to runtime…' : live ? `Live · next refresh after ${backoff / 1000} s` : 'Manual refresh'}
      {index ? ` · observed ${new Date(index.observedAt).toLocaleTimeString()} · snapshot expires ${new Date(expiry).toLocaleTimeString()}` : ''}</p>
    {trace?.localImport && <p className="py-2 text-xs">Imported local trace: {trace.localImport.fileName} · read-only · original observation {new Date(trace.observedAt).toLocaleString()} · runtime actions disabled</p>}
    {error && <div role="alert" className="rounded border p-2"><p>{local ? "Observation unavailable" : "Runtime unavailable"} · {error}</p><p className="text-xs">Check the existing runtime connection and signed session, then refresh. No run data is inferred.</p></div>}
    {workspace && !trace && <p className="pb-3 text-sm">Select an authorized run to inspect spans, timing, source, allocation and evaluation. JSON, Markdown and Viewer open from the selected evidence.</p>}
    {notice && <p className="py-2 text-xs">{notice}</p>}
    {!preview && (!workspace || !trace) && <form aria-label="Run filters" className="flex flex-wrap items-end gap-2 py-2" onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget), next: Record<string, unknown> = { limit: 32 }
      for (const key of ['projectId', 'agentId', 'status']) { const value = String(data.get(key) ?? '').trim(); if (value) next[key] = value }
      if (data.get('window') === '15') { next.to = Date.now(); next.from = Number(next.to) - 900000 }
      setQuery(next)
    }}>
      <label className="grid min-w-0 flex-1 text-xs">Project<input name="projectId" maxLength={128} className={UI_THEME_TOKENS.control.singleLine} style={inputStyle} /></label>
      <label className="grid min-w-0 flex-1 text-xs">Agent<input name="agentId" maxLength={128} className={UI_THEME_TOKENS.control.singleLine} style={inputStyle} /></label>
      <label className="grid text-xs">State<PanelSelect name="status" className={UI_THEME_TOKENS.control.singleLine} style={inputStyle}>
        <option value="">All</option>{['running', 'completed', 'failed', 'canceled'].map(s => <option key={s}>{s}</option>)}
      </PanelSelect></label>
      <label className="grid text-xs">Window<PanelSelect name="window" className={UI_THEME_TOKENS.control.singleLine} style={inputStyle}><option value="retained">Retention window</option><option value="15">Last 15 minutes</option></PanelSelect></label>
      <button className={button} disabled={busy || !online}>Apply filters</button>
    </form>}
    {index && <>
      <p className="text-xs">{index.items.length} rows · {index.total} retained matches · {index.partial ? 'Partial retention or trace coverage' : 'Retained snapshot; full historical population unknown'}</p>
      <div className="max-h-64 overflow-auto" aria-label="Agent runs">
        <GraphDataTableDomTableView tableId="nodes" columns={RUN_COLUMNS} rows={runRows(index)} selectedRowIds={selection.runId ? [selection.runId] : []}
          columnVisibilityById={{}} filterMatch="all" filterClauses={[]} groupBy="" sortRules={[]} rowHeightPreset="comfortable" columnWidthsPxById={{}}
          onRowClicked={chooseRun} onSelectionChanged={ids => { if (ids.length) chooseRun(ids.at(-1)!); else { setSelection(emptySelection); setTrace(null) } }} />
      </div>
      {!index.items.length && <p>No runs in this authorized snapshot. Clear filters or complete an agent task through the existing execution workflow, then refresh. Opening observability does not start a run.</p>}
      {index.offset > 0 && <button className={button} disabled={busy || !online} onClick={() => { void refresh() }}>First run page</button>}
      {index.nextCursor && <button className={button} disabled={busy || !online} onClick={() => { void refresh(index.nextCursor!) }}>Next run page</button>}
    </>}
    </section>
  </>
  if (viewSettings.visible === false) return null
  return <section aria-label="Agent Mission" data-agent-mission-mode={preview ? 'preview' : workspace ? 'workspace' : 'panel'} className="min-w-0" style={{ overflowWrap: 'anywhere' }}>
    <DashboardWidgetFlip widgetId="mission:tree" template="tree" title={viewSettings.title ?? 'Span tree'} defaults={viewSettings} configuration={retained ? <p className="text-xs">Historical report. Data comes from its saved input snapshot.</p> : sourceConfiguration}>
    <DashboardCardView card={{ id: 'agent-tree', title: viewSettings.title ?? 'Span tree', subtitle: viewSettings.subtitle ?? 'Agent Mission · selected run', footnote: viewSettings.footnote, kind: 'table', tone: viewSettings.tone ?? 'blue', series: [], rows: [] }}>

    {!trace && <section aria-label="Observation dashboard" className="py-3 text-sm">
      {busy ? 'Loading observations…' : error || `${index ? `${index.items.length} runs available. ` : 'No observation selected. '}Select this card, then Flip to configure its run source.`}
    </section>}
    {trace && <section aria-label="Selected run evidence" className="min-w-0">

      {retained && <p className="pb-2 text-xs" role="status">Saved observation · read only · offline</p>}
      {!retained && workspaceFeed && <p className="pb-2 text-xs" role="status">.workspace stream · {!online ? 'offline' : !visible ? 'paused while hidden' : error ? 'refresh unavailable' : live ? 'live' : 'paused'}</p>}
      <h3 className="font-semibold">Run {trace.runId}</h3>
      <p className="text-xs">Selected span: {selection.spanId || "Whole run"}</p>
      <p className="text-xs">Observed state: {trace.status} · {trace.spans.length}/{trace.total} retained spans on this page · expected {numberLabel(trace.expected)} · dropped {numberLabel(trace.dropped)}{trace.partial ? ' · Partial trace' : ''}</p>
      <p className="py-2 text-sm">{trace.localObservation ? 'Local validation · selected owner checks' : workflowUrl ? 'Local workflow · source-bound phase receipts' : context ? `${context.taskId} → ${context.projectId} → ${context.goalId}` : 'Legacy run · no plan context recorded'}</p>
      <details className="my-2"><summary className="cursor-pointer text-xs">Run measurements</summary>
      {trace.localObservation && <section aria-label="Validation economics" className="my-3 rounded border p-3">
        <div className="grid grid-cols-2 gap-3 text-sm"><div>Wall time<strong className="block text-xl">{durationLabel(trace.localObservation.elapsedMs)}</strong></div>
          <div>Observed output<strong className="block text-xl">{numberLabel(trace.localObservation.resources.observedOutputBytes, ' bytes')}</strong></div>
          <div>Emitted diagnostics<strong className="block">{numberLabel(trace.localObservation.resources.emittedDiagnosticBytes, ' bytes')}</strong></div>
          </div>
        <p className="pt-2 text-xs">Captured {new Date(trace.localObservation.exportedAt).toLocaleString()} · {trace.localObservation.source.dirty === null ? 'Historical working state unknown' : trace.localObservation.source.dirty ? 'Working tree had changes' : 'Clean source observation'} · process outcomes are not release approval.</p>
        <a className="text-xs underline" target="_blank" rel="noreferrer" href={`https://${trace.localObservation.source.repository}/tree/${trace.localObservation.source.revision}`}>Source revision {trace.localObservation.source.revision.slice(0, 12)}</a>
        <details className="pt-2 text-xs"><summary>Stage output and reuse</summary><ul>{trace.localObservation.stages.slice(trace.offset, trace.offset + 32).map(stage => <li key={stage.id} className="py-1">{stage.id} · {stage.status} · {numberLabel(stage.observedOutputBytes, ' output bytes')}{stage.outputTruncated ? ' · bounded log tail' : ''}</li>)}</ul></details>
      </section>}
      <section aria-label="Observed resources" className="min-w-0">
        {!span && trace.profile.workflow && <p className="pb-2 text-xs">Reported usage across loaded evidence · unmeasured phases excluded · nested measurements counted once</p>}
        {span && <p className="pb-2 text-xs">{span.status === 'reused' ? 'Original check measurements · excluded from current consumption' : 'Selected span measurements'} · Model: {span.model || 'Not recorded by source'}</p>}
        <DashboardMetricGrid metrics={Object.entries(resourceLabels(traceResources(trace, span))).map(([label, value]) => ({ id: label, label, value, detail: span ? 'Selected span' : 'Whole run', tone: 'blue' }))} />
        <p className="pt-2 text-xs">Peak process RSS is the maximum observed process peak. Model cost is estimated; actual cash and machine charges are unknown. Reused stages are excluded from current consumption.</p>
        {trace.localObservation?.resources.coverage && <p className="pt-1 text-xs">Measured stages: {Object.entries(trace.localObservation.resources.coverage).filter(([key]) => key !== 'expectedStages').map(([key, count]) => `${key} ${count}/${trace.localObservation?.resources.coverage?.expectedStages}`).join(' · ')}</p>}
        {trace.localObservation?.ci && <p className="pt-2 text-sm">Initial CI wait: {durationLabel(trace.localObservation.ci.queueWaitMs)} · <a className="underline" target="_blank" rel="noreferrer" href={trace.localObservation.ci.url}>Run {trace.localObservation.ci.runId}, attempt {trace.localObservation.ci.attempt}</a></p>}
        {trace.localObservation?.reuseEvidence && <p className="pt-2 text-sm">Recorded source-check reuse · <a className="underline" target="_blank" rel="noreferrer" href={trace.localObservation.reuseEvidence.runUrl}>Original run {trace.localObservation.reuseEvidence.runId}, attempt {trace.localObservation.reuseEvidence.runAttempt}</a>. Historical resource usage is excluded from current consumption.</p>}
        {trace.localObservation?.feedbackUnavailable && <p role="status" className="pt-2 text-xs">Feedback capture unavailable; execution observations remain intact.</p>}
        {trace.localObservation?.feedback && <details className="pt-2 text-xs" open><summary>Optimization feedback</summary>
          <p>Ranked observed stage cost; required checks and budgets remain unchanged. New observations refresh the baseline.</p>
          <ol>{trace.localObservation.feedback.ranking.map(row => <li className="py-1" key={row.id}>{row.id}: {durationLabel(row.meanMs)} mean · {row.samples} samples · {row.samples < 3 ? 'cold baseline' : 'repeated observations'} · {(row.resourceMeans.queueWaitMs ?? 0) > row.meanMs / 2 ? 'Inspect CI queue' : 'Profile expensive stage'}
            {row.sourceRevision && <a className="ml-1 underline" target="_blank" rel="noreferrer" href={`https://${trace.localObservation!.source.repository}/tree/${row.sourceRevision}`}>Source {row.sourceRevision.slice(0, 12)}</a>}</li>)}</ol>
        </details>}
      </section></details>
      <section aria-label="Span view controls" className="flex min-w-0 flex-wrap items-center gap-2 py-2 text-xs">
        <label className="flex min-w-0 max-w-full items-center gap-1"><span className="shrink-0">Inspect</span> <PanelSelect aria-label="Inspect run details" title={views.find(item => item.key === view)?.label} value={view} onValueChange={selectedValueInput => setView(selectedValueInput)} className={UI_THEME_TOKENS.control.singleLine} style={inputStyle}>{views.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</PanelSelect></label>
        {view === 'tree' && <AgentRunMetricSelector value={spanMetrics} onToggle={metric => setSpanMetrics(current => toggleSpanMetric(current, metric))} />}
        <input aria-label="Search spans by name, kind or status" title={search || "Search spans by name, kind or status"} placeholder="Search spans by name, kind or status" value={search} onChange={event => setSearch(event.target.value)} className={UI_THEME_TOKENS.control.singleLine} style={inputStyle} />
      </section>
      <div id={`agent-run-view-${view}-panel`} role="region" aria-label={views.find(item => item.key === view)!.label} className="min-w-0 py-2">
      {context && ((!workspace && !retained) || view === "source") && <details open={workspace || undefined}><summary>Source ownership</summary><p>{context.plan.continuityId}</p>
        {planUrl ? <a href={planUrl} target="_blank" rel="noreferrer" className="underline">{context.plan.path} @ {context.plan.revision}</a> : <p>{context.plan.repository} / {context.plan.path} @ {context.plan.revision}</p>}
        <p className="text-xs">Digest {context.plan.digest}</p><pre className="overflow-auto text-xs">{JSON.stringify(context.plan.revisions, null, 2)}</pre>
        <p className="text-xs">Receipt reference: {JSON.stringify(context.receipt)}</p>
      </details>}
      {workflowUrl && ((!workspace && !retained) || view === 'source') && <section aria-label="Workflow receipt sources" className="my-3 rounded border p-3">
        <a className="underline" target="_blank" rel="noreferrer" href={workflowUrl}>Workflow source revision</a>
        <p className="text-xs">Receipt coverage is observation only; it grants no release or payment authority.</p>
        <p className="text-xs">Missing phases: {Array.isArray(workflow.missing) && workflow.missing.length ? workflow.missing.map(String).join(', ') : 'None reported'}</p>
        <pre className="max-h-72 overflow-auto text-xs">{JSON.stringify({ phases: workflow.phases, measurementScope: workflow.measurementScope }, null, 2)}</pre>
      </section>}
      {((!workspace && !retained) || view === "allocation") && (resources ? <div aria-label="Resource allocation" className="my-3 rounded border p-3">
        <h4 className="font-semibold">Project allocation · {String(resources.status)}</h4>
        <p className="text-xs">{String(record(resources.policy).windowId)} · zero incremental provider spend required · machine cost unknown</p>
        <GraphDataTableDomTableView tableId="nodes" columns={['Resource', 'Limit', 'Used', 'Reserved', 'Remaining'].map((name, order) => ({ ...RUN_COLUMNS[0]!, pk: `agentic-os/allocation/${name}`, columnId: name, name, order }))}
          rows={['inputTokens', 'outputTokens', 'attempts', 'elapsedMs'].map((unit, order) => ({ id: unit, __order: order + 1, Resource: unit,
            Limit: numberLabel(known(record(record(resources.policy).project)[unit])), Used: numberLabel(known(record(resources.used)[unit])),
            Reserved: numberLabel(known(record(resources.reserved)[unit])), Remaining: numberLabel(known(record(resources.remaining)[unit])) }))}
          selectedRowIds={[]} columnVisibilityById={{}} filterMatch="all" filterClauses={[]} groupBy="" sortRules={[]}
          rowHeightPreset="comfortable" columnWidthsPxById={{}} onRowClicked={() => undefined} onSelectionChanged={() => undefined} />
        <p className="text-xs">{resources.status === 'held' ? 'Usage is uncertain. The host must reconcile it before further execution.' : 'The host rechecks all project, agent and run limits before execution.'}</p>
      </div> : <p className="py-2 text-xs">Allocation unavailable for this observation.</p>)}
        {view === 'table' && <AgentRunTable runId={trace.runId} spans={spans.map(row => row.span)} selectedId={selection.spanId} onSelect={chooseSpan} />}
        {view === 'tree' && <AgentRunSpanViews key={trace.runId} rows={spans} selectedId={selection.spanId} onSelect={chooseSpan} search={search} metrics={spanMetrics} />}
        {view === 'topology' && topology && <><label className="flex items-center gap-2 text-xs">Topology detail<PanelSelect aria-label="Topology detail" className={UI_THEME_TOKENS.control.singleLine} style={inputStyle} value={topologyDetail} onValueChange={selectedValueInput => setTopologyDetail(selectedValueInput as 'all' | 'agents')}><option value="agents">Agents</option><option value="all">All spans</option></PanelSelect></label><p className="py-1 text-xs">Agent view shows containment and direct agent links. Runs without agent spans show all checks.</p><React.Suspense fallback={<p>Loading topology…</p>}><GraphCanvasInspection graph={topology}
          selectedNodeId={selection.spanId ? spanNodeId(trace.runId, selection.spanId) : null}
          onSelect={id => { const item = trace.spans.find(s => spanNodeId(trace.runId, s.spanId) === id); if (item) chooseSpan(item.spanId) }} /></React.Suspense></>}
        {view === 'evidence' && <><p>Candidate: {trace.candidate.id} @ {trace.candidate.revision}</p>
          {evaluated?.suiteSummary && <section aria-label="Evaluation suite summary" className="my-2 rounded border p-3">
            <h4 className="font-semibold">Suite {evaluated.suiteSummary.suiteId} · {evaluated.suiteSummary.status}</h4>
            <p role="note" className="text-xs">{evaluationScopeNotice}</p>
            <p className="text-xs">Snapshot {trace.expiresAt <= Date.now() ? 'stale' : 'within retention'} · {trace.partial ? 'partial trace' : 'complete trace'}</p>
            <p className="text-xs">{evaluated.suiteSummary.coverage.scored}/{evaluated.suiteSummary.caseTotal} cases scored · {evaluated.suiteSummary.trust} · evidence digest {evaluated.suiteSummary.digest}</p>
            <p className="break-all text-xs">Target {evaluated.suiteSummary.targetDigest} · adapter {evaluated.suiteSummary.adapterDigest} · evaluator {evaluated.suiteSummary.evaluatorDigest}</p>
            <p className="break-all text-xs">Dataset {evaluated.suiteSummary.datasetDigest} · metric {evaluated.suiteSummary.metricDigest}</p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 py-2 text-xs sm:grid-cols-4">
              <dt>Passed</dt><dd>{evaluated.suiteSummary.statusCounts.passed}</dd><dt>Failed</dt><dd>{evaluated.suiteSummary.statusCounts.failed}</dd>
              <dt>Blocked</dt><dd>{evaluated.suiteSummary.statusCounts.blocked}</dd><dt>Unscored</dt><dd>{evaluated.suiteSummary.statusCounts.unscored}</dd>
              <dt>Error</dt><dd>{evaluated.suiteSummary.statusCounts.error}</dd><dt>Timeout</dt><dd>{evaluated.suiteSummary.statusCounts.timeout}</dd>
              <dt>Cancelled</dt><dd>{evaluated.suiteSummary.statusCounts.cancelled}</dd>
              <dt>Critical</dt><dd>{evaluated.suiteSummary.severityCounts.critical}</dd><dt>High</dt><dd>{evaluated.suiteSummary.severityCounts.high}</dd>
              <dt>Medium</dt><dd>{evaluated.suiteSummary.severityCounts.medium}</dd><dt>Low</dt><dd>{evaluated.suiteSummary.severityCounts.low}</dd>
              <dt>Info</dt><dd>{evaluated.suiteSummary.severityCounts.info}</dd>
              <dt>Security</dt><dd>{evaluated.suiteSummary.categoryCounts.security}</dd><dt>Quality</dt><dd>{evaluated.suiteSummary.categoryCounts.quality}</dd>
              <dt>Reliability</dt><dd>{evaluated.suiteSummary.categoryCounts.reliability}</dd>
              <dt>Security P/F/B/U/E/T/C</dt><dd>{['passed', 'failed', 'blocked', 'unscored', 'error', 'timeout', 'cancelled'].map(status => evaluated.suiteSummary!.categoryStatusCounts.security[status]).join('/')}</dd>
              <dt>Quality P/F/B/U/E/T/C</dt><dd>{['passed', 'failed', 'blocked', 'unscored', 'error', 'timeout', 'cancelled'].map(status => evaluated.suiteSummary!.categoryStatusCounts.quality[status]).join('/')}</dd>
              <dt>Reliability P/F/B/U/E/T/C</dt><dd>{['passed', 'failed', 'blocked', 'unscored', 'error', 'timeout', 'cancelled'].map(status => evaluated.suiteSummary!.categoryStatusCounts.reliability[status]).join('/')}</dd>
              <dt>Baseline delta</dt><dd>{evaluated.suiteSummary.baselineDelta ?? 'Unknown'}</dd>
              <dt>Actual USD</dt><dd>{evaluated.suiteSummary.actualUsd ?? 'Unknown'}</dd>
            </dl>
            <ol aria-label="Suite case outcomes" className="space-y-2 py-2 text-xs">
              {evaluated.suiteSummary.cases.map(item => <li key={item.caseId} className="rounded border p-2">
                <strong>{item.caseId}</strong> · {item.category} · {item.severity} · {item.status} · {item.observedClass}
                {item.reasonCode && <span> · {item.reasonCode}</span>}
                <span> · metric {item.metricStatus}{item.metricStatus === 'reported' && item.score !== null ? ` (${item.score})` : ''}</span>
                {item.evidenceDigest && <span className="break-all"> · evidence {item.evidenceDigest}</span>}
              </li>)}
            </ol>
          </section>}
          <pre className="max-h-72 overflow-auto text-xs">{JSON.stringify({ profile: trace.profile, subjectDigest, evaluation: evaluated, component: span?.component, links: span?.links, timing: span?.timing, usage: span?.cost, resources: span?.resources }, null, 2)}</pre></>}
      </div>

      <div className="flex flex-wrap gap-2 py-2">
        {!local && trace.offset > 0 && <button className={button} disabled={!mayWrite} onClick={() => { void perform(signal => loadTrace(trace.runId, signal)) }}>First span page</button>}
        {trace.nextCursor && <button className={button} disabled={!mayWrite} onClick={() => { void perform(signal => loadTrace(trace.runId, signal, trace.nextCursor!)) }}>Next span page</button>}
        {localReport && trace.offset > 0 && <button className={button} onClick={() => showLocalReport(localReport, trace.offset - 32)}>Previous stage page</button>}
        {localReport && trace.offset + 32 < trace.total && <button className={button} onClick={() => showLocalReport(localReport, trace.offset + 32)}>Next stage page</button>}
        <button className={button} title="Select whole run" onClick={() => chooseSpan(null)}>Select whole run</button>
        <button className={button} onClick={exportMetadata}>Export metadata</button>
        {!workspace && !retained && <button className={button} disabled={expiry <= Date.now()} onClick={openWorkspace}>Open in Editor Workspace</button>}
      </div>
      {shouldRenderSubjectEvaluationPanel(Boolean(retained), workspace, view) && <section aria-label="Subject evaluation" className="rounded border p-3">
        <h4 className="font-semibold">{selection.spanId ? `Span ${selection.spanId}` : 'Whole run'} · {evaluated?.status ?? 'unevaluated'}</h4>
        <p className="text-xs">{selection.spanId && !span ? 'Selected span is outside this page; return to its page to evaluate.' : `Score: ${evaluated?.score ?? 'Unknown'} ${evaluated?.reason ?? ''}`}</p>
        <div className="flex flex-wrap gap-2 py-2">
          <button className={button} disabled={!mayWrite || !subjectDigest || ['running', 'in_doubt', 'reported'].includes(evaluated?.status ?? '')} onClick={evaluate}>Evaluate selected subject</button>
          <button className={button} disabled={!trace.subjectDigest} onClick={() => { setBaseline(trace); setComparison(null) }}>Use run as baseline</button>
          <button className={button} disabled={!mayWrite || !comparable(baseline, trace)} onClick={compare}>Compare candidate</button>
        </div>
        <p className="text-xs">{baseline ? `Baseline ${baseline.candidate.revision}. Select a different candidate with the same cohort and profile.` : 'Select a completed run as baseline, then a different candidate.'}</p>
        {comparison !== null && <pre className="max-h-72 overflow-auto text-xs" aria-label="Comparison evidence">{JSON.stringify(comparison, null, 2)}</pre>}
      </section>}
    </section>}
    </DashboardCardView>
    </DashboardWidgetFlip>
  </section>
}
