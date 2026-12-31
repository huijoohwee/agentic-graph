import React from 'react'
import { WORKSPACE_ROOT, WORKSPACE_PROJECT_DOCUMENT_PATH } from './workspaceProjectPaths'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { useAgentRunWorkspace } from '@/features/agent-ready/agentRunInspectionStore'

const root = `${WORKSPACE_ROOT}/projects`
type Selection = { path: string; projectId?: string; filePath?: string }
let selection: Selection | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const read = () => selection
export const useWorkspaceProjectSelection = () => React.useSyncExternalStore(subscribe, read, () => null)
export function selectWorkspaceProject(next: Selection | null) {
  if (selection === next) return
  selection = next
  for (const listener of listeners) listener()
}

export const openWorkspaceProjectHome = () => selectWorkspaceProject({ path: root })

type Inventory = { id: string; version: string; files: string[]; loaded: boolean }
type Session = { rootDir: string; token: string }
async function session(signal: AbortSignal): Promise<Session> {
  const response = await fetch('/__workspace_project/session', { signal, cache: 'no-store' })
  const value = await response.json()
  if (!response.ok || typeof value.rootDir !== 'string' || typeof value.token !== 'string') throw Error('Local project storage is unavailable.')
  return value
}
async function plan(session: Session, operation: 'project-list' | 'project-inspect', path: string, signal: AbortSignal) {
  const response = await fetch('/__workspace_project/api/plan', { signal, method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'x-workspace-token': session.token },
    body: JSON.stringify({ operation, workspaceRoot: session.rootDir, path }) })
  const value = await response.json()
  if (!response.ok || !value.ok) throw Error(value.error?.message || 'Local project inventory is unavailable.')
  return value.data
}
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id)
const validPath = (path: unknown): path is string => typeof path === 'string' && path.length > 0 && path.length <= 1024
  && !/[\\\u0000-\u001f\u007f]/u.test(path) && path.split('/').every(part => part && !['.', '..', '.git'].includes(part.toLowerCase()))

/** Project file paths are projected under one workspace root without copying file content. */
export function buildWorkspaceProjectSource(projects: Inventory[] | null) {
  const entries: WorkspaceEntry[] = []
  const add = (path: string, parentPath: string, name: string, kind: 'file' | 'folder') =>
    entries.push({ path, parentPath, name, kind, updatedAtMs: 0 })
  const targets = new Map<string, Selection>()
  if (projects) {
    add('/.workspace', '/', '.workspace', 'folder')
    add(root, '/.workspace', 'projects', 'folder')
    targets.set(root, { path: root })
    for (const project of projects) {
      const folder = root + '/' + project.id
      add(folder, root, project.id, 'folder'); targets.set(folder, { path: folder, projectId: project.id })
      const folders = new Set<string>()
      for (const file of project.files) {
        const parts = file.split('/')
        let parent = folder
        for (const part of parts.slice(0, -1)) {
          const child = parent + '/' + encodeURIComponent(part)
          if (!folders.has(child)) { add(child, parent, part, 'folder'); folders.add(child) }
          parent = child
        }
        const name = parts.at(-1)!, path = parent + '/' + encodeURIComponent(name)
        add(path, parent, name, 'file'); targets.set(path, { path, projectId: project.id, filePath: file })
      }
    }
  }
  return { entries, targets }
}

/** Read the existing local project inventory. File contents and edits remain with the project owner. */
export function useWorkspaceProjectSource() {
  const [projects, setProjects] = React.useState<Inventory[] | null>(null)
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set([root]))
  const [error, setError] = React.useState('')
  const connection = React.useRef<Session | null>(null)
  const lifetime = React.useRef<AbortController | null>(null)
  const loading = React.useRef(new Set<string>())
  React.useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    const refresh = async () => {
      try {
        const current = await session(controller.signal)
        const result = await plan(current, 'project-list', '_', controller.signal)
        if (controller.signal.aborted) return
        connection.current = current; setError('')
        setProjects(previous => (Array.isArray(result.projects) ? result.projects : []).filter((p: { id: unknown }) => validId(p.id))
          .map((p: { id: string; version: string }) => {
            const prior = previous?.find(item => item.id === p.id && item.version === p.version)
            return prior ?? { id: p.id, version: p.version, files: [], loaded: false }
          }))
      } catch (caught) {
        if (!controller.signal.aborted) { connection.current = null; setError(caught instanceof Error ? caught.message : 'Local projects unavailable.') }
      }
    }
    void refresh()
    window.addEventListener('workspace-project:changed', refresh)
    return () => { controller.abort(); lifetime.current = null; window.removeEventListener('workspace-project:changed', refresh) }
  }, [])
  const load = React.useCallback((id: string) => {
    const current = connection.current, signal = lifetime.current?.signal
    if (!current || !signal || loading.current.has(id)) return
    loading.current.add(id)
    void plan(current, 'project-inspect', id, signal).then(result => {
      if (signal.aborted) return
      const files: string[] = (Array.isArray(result.files) ? result.files : []).map((file: { path: unknown }) => file.path).filter(validPath)
      setProjects(previous => previous?.map(project => project.id === id && project.version === result.version ? { ...project, files, loaded: true } : project) ?? previous)
      setError('')
    }).catch(caught => { if (!signal.aborted) setError(caught instanceof Error ? caught.message : 'Project unavailable.') })
      .finally(() => loading.current.delete(id))
  }, [])
  React.useEffect(() => {
    for (const project of projects ?? []) {
      if (!project.loaded && expanded.has(root + '/' + project.id)) load(project.id)
    }
  }, [projects, expanded, load])
  const { entries, targets } = buildWorkspaceProjectSource(projects)
  const toggle = (path: string) => {
    const target = targets.get(path)
    if (target?.projectId && !target.filePath && !expanded.has(path)) load(target.projectId)
    setExpanded(previous => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next })
  }
  const open = (path: string) => {
    const target = targets.get(path)
    if (!target) { toggle(path); return }
    if (!target.filePath) {
      if (target.projectId) load(target.projectId)
      setExpanded(previous => previous.has(path) ? previous : new Set([...previous, path]))
    }
    selectWorkspaceProject(target)
  }
  return { entries, expanded, toggle, open, owns: (path: string) => targets.has(path) || path.startsWith(root + '/'),
    error, root }
}

const WorkspaceProjectPanel = React.lazy(() => import('./WorkspaceProjectPanel'))
const DashboardSurface = React.lazy(() => import('@/components/DashboardCanvas/Surface'))

export function useWorkspaceProjectSurface(missionPath: string | null) {
  const project = useWorkspaceProjectSelection()
  const workspace = useAgentRunWorkspace()
  // A default run inspection can use the Markdown preview. An explicit project
  // selection opens the dashboard in the document area.
  return { localProject: project && !missionPath ? project : null,
    showMissionDashboard: !!missionPath && workspace?.source === missionPath && missionPath === WORKSPACE_PROJECT_DOCUMENT_PATH }
}

export function useResetWorkspaceProjectOnPathChange(path: string | null) {
  const previous = React.useRef(path)
  React.useEffect(() => {
    if (previous.current !== path) selectWorkspaceProject(null)
    previous.current = path
  }, [path])
}

export function WorkspaceProjectDocumentSurface({ project, showMissionDashboard, children }: {
  project: Selection | null; showMissionDashboard: boolean; children: React.ReactNode
}) {
  if (project) return <section className="min-w-0 min-h-0 flex-1 overflow-auto">
    <React.Suspense fallback={<p role="status">Loading workspace project…</p>}>
      <WorkspaceProjectPanel key={project.path} projectId={project.projectId} filePath={project.filePath} />
    </React.Suspense>
  </section>
  if (showMissionDashboard) return <section className="relative min-w-0 min-h-0 flex-1" aria-label="Agent Mission Manifest Dashboard">
    <React.Suspense fallback={<p role="status">Loading mission dashboard…</p>}><DashboardSurface missionDocument /></React.Suspense>
  </section>
  return <section className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">{children}</section>
}
