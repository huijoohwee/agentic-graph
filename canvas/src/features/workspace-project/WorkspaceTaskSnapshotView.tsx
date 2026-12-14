import React from 'react'
import { DashboardCanvasLayout, DashboardCardGrid, DashboardPrimitive } from 'agentic-design-system/react/dashboard'
import { parseWorkspaceTaskSnapshot } from './workspaceTaskSnapshot.mjs'

type TaskSnapshot = Awaited<ReturnType<typeof parseWorkspaceTaskSnapshot>>

export function WorkspaceTaskSnapshotCards({ snapshot }: { snapshot: TaskSnapshot }) {
  return <DashboardCardGrid ariaLabel="Project task snapshot" headingLevel={3} cards={[{
    id: 'task-snapshot', accent: 'primary', eyebrow: 'READ ONLY', title: `${snapshot.tasks.length} tasks`,
    description: `${snapshot.sourcePath} · ${snapshot.freshness} · ${snapshot.sourceRevision}`,
    content: <ul className="grid gap-3">{snapshot.tasks.map(task => <li key={task.id} className="rounded border p-3">
      <h3 className="font-semibold">{task.id}</h3><dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-2">
        {task.fields.map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-xs font-medium">{name.replaceAll('_', ' ')}</dt>
          <dd className="break-words">{value || '—'}</dd></div>)}
      </dl></li>)}</ul>,
  }]} />
}

export default function WorkspaceTaskSnapshotView() {
  const [raw, setRaw] = React.useState(''), [snapshot, setSnapshot] = React.useState<TaskSnapshot | null>(null)
  const [error, setError] = React.useState(''), [loading, setLoading] = React.useState(false)
  const load = async (event: React.FormEvent) => {
    event.preventDefault(); setSnapshot(null); setError(''); setLoading(true)
    try { setSnapshot(await parseWorkspaceTaskSnapshot(raw)) }
    catch (caught) { setError(caught instanceof Error ? `Snapshot rejected: ${caught.message}` : 'Snapshot rejected.') }
    finally { setLoading(false) }
  }
  return <DashboardCanvasLayout ariaLabel="Project task snapshot"
    title={<DashboardPrimitive kind="heading" level={2}>Task snapshot</DashboardPrimitive>}
    description={<DashboardPrimitive kind="text">Read-only snapshot. This view does not write task data.</DashboardPrimitive>}
    overview={<form className="grid gap-2" onSubmit={load}>
      <label htmlFor="workspace-task-snapshot">Paste the local workspace snapshot</label>
      <textarea id="workspace-task-snapshot" rows={7} maxLength={160 * 1024} value={raw}
        onChange={event => { setRaw(event.target.value); setSnapshot(null); setError('') }}
        placeholder="Paste `workspace {...}` output or snapshot JSON" />
      <button type="submit" disabled={loading || !raw.trim()}>{loading ? 'Checking…' : 'Load snapshot'}</button>
      {error && <p role="alert">{error}</p>}
      {snapshot && <p role="status">{snapshot.tasks.length} tasks · SHA-256 {snapshot.contentSha256}</p>}
    </form>}
    sections={snapshot ? <WorkspaceTaskSnapshotCards snapshot={snapshot} />
      : <DashboardPrimitive kind="text">No snapshot loaded. This view does not save or refresh task data.</DashboardPrimitive>} />
}
