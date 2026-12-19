import React from 'react'
import { DashboardCanvasLayout, DashboardCardGrid, DashboardPrimitive } from 'agentic-design-system/react/dashboard'
import { parseWorkspaceTaskSnapshot } from './workspaceTaskSnapshot.mjs'
import { WorkspaceSprintCalendar } from './WorkspaceSprintCalendar'
import { WorkspaceSprintGantt } from './WorkspaceSprintGantt'

import { ImportedMarkdownTableContext } from '@/features/markdown-workspace/main/viewer/useSavedWorkspaceDataView'
const MarkdownPreview = React.lazy(() => import('@/features/markdown/ui/MarkdownPreview'))

type TaskSnapshot = Awaited<ReturnType<typeof parseWorkspaceTaskSnapshot>> & { content?: string }
type Task = TaskSnapshot['tasks'][number]
type TaskPatch = { status: string } | { priority: number }
const ENDPOINT = '/__workspace_project'
const STATUSES = ['triage', 'backlog', 'ready', 'doing', 'blocked', 'review', 'done']

function taskField(task: Task, name: string) { return task.fields.find(([field]) => field === name)?.[1] ?? '' }

async function jsonRequest(url: string, token: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-workspace-token': token }, body: JSON.stringify(body) })
  const result = await response.json()
  if (!response.ok || !result.ok) throw new Error(result.error?.message || 'Local task operation failed.')
  return result.data
}

async function readSnapshot(token: string, signal?: AbortSignal): Promise<TaskSnapshot> {
  const data = await jsonRequest(`${ENDPOINT}/api/kanban/read`, token, {}, signal)
  return { ...await parseWorkspaceTaskSnapshot(JSON.stringify(data)), content: data.content }
}

// Read-only: no onReplaceLineRange, so the Markdown data views cannot append rows or edit cells; no store sync keeps the open document untouched.
// The imported-table context opens the board's 13-column table as a data view (the default candidate rule stops at 12 columns).
export function WorkspaceTaskBoardViews({ content, path }: { content: string; path: string }) {
  return <React.Suspense fallback={null}><ImportedMarkdownTableContext.Provider value><section aria-label="Task board views" className="min-w-0 text-sm">
    <MarkdownPreview markdownText={content} activeDocumentPath={path} markdownTokenStoreSync={false} highlightedLineRange={null}
      markdownWordWrap markdownPresentationMode={false} markdownTextHighlight={false} uiPanelTextFontClass="font-sans"
      uiPanelMonospaceTextClass="font-mono text-xs" previewOverlayScope="container" previewOverlayPortalTarget={null}
      previewScrollable={false} showSidebar={false} markdownViewerWidthMode="wide" contentClassName="w-full max-w-none mx-0 min-w-0 px-0"
      markdownCardPreviewMode />
  </section></ImportedMarkdownTableContext.Provider></React.Suspense>
}

export function WorkspaceTaskSnapshotCards({ snapshot, writable = false, busyTask = '', onUpdate = () => {} }:
  { snapshot: TaskSnapshot; writable?: boolean; busyTask?: string; onUpdate?: (task: Task, patch: TaskPatch) => void }) {
  return <DashboardCardGrid ariaLabel="Project task snapshot" headingLevel={3} cards={[{
    id: 'task-snapshot', accent: 'primary', eyebrow: writable ? 'LOCAL TASKS' : 'SNAPSHOT', title: `${snapshot.tasks.length} tasks`,
    description: `${snapshot.sourcePath} · ${snapshot.freshness} · ${snapshot.sourceRevision}`,
    content: <ul className="grid gap-3">{snapshot.tasks.map(task => <li key={task.id} className="rounded border p-3">
      <h3 className="font-semibold">{task.id}{taskField(task, 'title') && ` · ${taskField(task, 'title')}`}</h3><dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-2">
        {task.fields.filter(([name, value]) => name !== 'title' && (name !== 'cycle' || value) && !(writable && ['status', 'priority'].includes(name)))
          .map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-xs font-medium">{name.replaceAll('_', ' ')}</dt>
            <dd className="break-words">{value || '—'}</dd></div>)}
      </dl>{writable && <div className="mt-3 flex flex-wrap gap-4">
        <label className="grid gap-1">Status
          <select aria-label={`Status for ${task.id}`} value={taskField(task, 'status')}
            disabled={Boolean(busyTask) || !STATUSES.includes(taskField(task, 'status'))}
            onChange={event => onUpdate(task, { status: event.target.value })}>
            {STATUSES.map(status => <option key={status} value={status}>{status}</option>)}
          </select>
        </label>
        <label className="grid gap-1">Priority
          <select aria-label={`Priority for ${task.id}`} value={taskField(task, 'priority')}
            disabled={Boolean(busyTask) || !/^[0-5]$/u.test(taskField(task, 'priority'))}
            onChange={event => onUpdate(task, { priority: Number(event.target.value) })}>
            {[0, 1, 2, 3, 4, 5].map(priority => <option key={priority} value={priority}>{priority}</option>)}
          </select>
        </label>
      </div>}</li>)}</ul>,
  }]} />
}

export default function WorkspaceTaskSnapshotView() {
  const [raw, setRaw] = React.useState(''), [snapshot, setSnapshot] = React.useState<TaskSnapshot | null>(null)
  const [token, setToken] = React.useState(''), [live, setLive] = React.useState(false)
  const [error, setError] = React.useState(''), [message, setMessage] = React.useState('')
  const [loading, setLoading] = React.useState(false), [busyTask, setBusyTask] = React.useState('')
  React.useEffect(() => {
    const controller = new AbortController(); let active = true
    void (async () => {
      setLoading(true)
      try {
        const response = await fetch(`${ENDPOINT}/session`, { signal: controller.signal, cache: 'no-store', credentials: 'same-origin' })
        const session = await response.json()
        if (!response.ok || typeof session.token !== 'string') throw new Error(session.error?.message || 'Local task session is unavailable.')
        if (!active) return
        setToken(session.token)
        const next = await readSnapshot(session.token, controller.signal)
        if (!active) return
        setSnapshot(next); setLive(true); setMessage('Loaded from the local task owner.'); setError('')
      } catch (caught) {
        if (active && !controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Local task board is unavailable.')
      } finally { if (active) setLoading(false) }
    })()
    return () => { active = false; controller.abort() }
  }, [])
  const refresh = async () => {
    if (!token) return
    setLoading(true); setError('')
    try { setSnapshot(await readSnapshot(token)); setLive(true); setMessage('Refreshed from the local task owner.') }
    catch (caught) { setLive(false); setError(caught instanceof Error ? caught.message : 'Local task board is unavailable.') }
    finally { setLoading(false) }
  }
  const writable = live && !loading && !busyTask && snapshot?.schema === 'agentic-os/workspace-kanban-snapshot/v2'
    && ['offline-local', 'local-unpublished'].includes(snapshot.freshness)
  const update = async (task: Task, patch: TaskPatch) => {
    if (!writable || !token || busyTask) return
    setBusyTask(task.id); setError(''); setMessage('')
    let saved = false
    try {
      await jsonRequest(`${ENDPOINT}/api/kanban/task`, token, { operation: 'update', id: task.id,
        expectedSourceRevision: snapshot.sourceRevision, expectedRowRevision: task.rowRevision,
        patch, idempotencyKey: crypto.randomUUID() })
      saved = true
      setSnapshot(await readSnapshot(token)); setLive(true); setMessage('Task update saved locally.')
    } catch (caught) {
      if (saved) {
        setLive(false); setMessage('Update saved locally; refresh to load the latest snapshot.')
      } else {
        setError(caught instanceof Error ? caught.message : 'Task update failed.')
        try { setSnapshot(await readSnapshot(token)); setLive(true) } catch { setLive(false) }
      }
    } finally { setBusyTask('') }
  }
  const load = async (event: React.FormEvent) => {
    event.preventDefault(); setSnapshot(null); setError(''); setLoading(true)
    try { setSnapshot(await parseWorkspaceTaskSnapshot(raw)); setLive(false); setMessage('Snapshot loaded for inspection; editing requires the live local owner.') }
    catch (caught) { setError(caught instanceof Error ? `Snapshot rejected: ${caught.message}` : 'Snapshot rejected.') }
    finally { setLoading(false) }
  }
  return <DashboardCanvasLayout ariaLabel="Project task snapshot"
    title={<DashboardPrimitive kind="heading" level={2}>Task snapshot</DashboardPrimitive>}
    description={<DashboardPrimitive kind="text">Local task status and priority edits use the task owner’s source and row revisions.</DashboardPrimitive>}
    overview={<div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3"><button type="button" onClick={() => void refresh()} disabled={loading || Boolean(busyTask) || !token}>
        {loading ? 'Loading…' : 'Refresh tasks'}</button>
        {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
      </div>
      {snapshot && <p>{snapshot.tasks.length} tasks · SHA-256 {snapshot.contentSha256.slice(0, 16)}… · {snapshot.freshness}
        {!writable && ' · editing unavailable for this snapshot'}</p>}
      {snapshot?.freshness === 'stale-local' && <p role="status">This local board is based on an older source revision. Resolve it in the task owner before editing.</p>}
      <details><summary>Inspect a pasted snapshot</summary><form className="grid gap-2" onSubmit={load}>
        <label htmlFor="workspace-task-snapshot">Paste the local workspace snapshot</label>
        <textarea id="workspace-task-snapshot" rows={5} maxLength={160 * 1024} value={raw}
          onChange={event => { setRaw(event.target.value); setError('') }}
          placeholder="Paste `workspace {...}` output or snapshot JSON" />
        <button type="submit" disabled={loading || !raw.trim()}>Load snapshot</button>
      </form></details>
    </div>}
    sections={snapshot ? <><WorkspaceTaskSnapshotCards snapshot={snapshot} writable={Boolean(writable)} busyTask={busyTask}
      onUpdate={(task, patch) => void update(task, patch)} />
      <WorkspaceSprintCalendar cycle={snapshot.cycle} cycleError={snapshot.cycleError} tasks={snapshot.tasks} /><WorkspaceSprintGantt cycle={snapshot.cycle} tasks={snapshot.tasks} />
      {snapshot.content && <WorkspaceTaskBoardViews content={snapshot.content} path={snapshot.sourcePath} />}</>
      : <DashboardPrimitive kind="text">No local task snapshot is available.</DashboardPrimitive>} />
}
