import React from 'react'
import { MarkdownFileTree } from '@/features/markdown-workspace/MarkdownFileTree'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { activateAgentRunWorkspace, selectAgentRunFolder, selectAgentRunSource, useAgentRunInspection, useAgentRunWorkspace } from './agentRunInspectionStore'
import { agentMissionWorkspace } from './agentMissionWorkspace'
import { useAgentMissionCodebaseIndex, type MissionCodebaseIndex } from './useAgentMissionCodebaseIndex'
import { record } from './missionControlProjection'
import { selectWorkspaceProject, useWorkspaceProjectSelection, useWorkspaceProjectSource } from '@/features/workspace-project/WorkspaceProjectSource'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'

const button = `rounded border px-3 py-2 text-xs disabled:opacity-50 ${UI_THEME_TOKENS.button.neutralMuted}`

export const matchesAgentMissionSource = (search = '') =>
  '.workspace .worktrees project.json agent-mission manifest.json inspection.json manifest.ref.json'.includes(search.trim().toLowerCase())

/** A discoverable session source, never a persisted copy of private run evidence. */
export function AgentMissionSourceFile({ search = '', activePath, renderEntryLeading }: {
  search?: string
  activePath: string | null
  renderEntryLeading?: (entry: WorkspaceEntry) => React.ReactNode
}) {
  const inspection = useAgentRunInspection(), workspace = useAgentRunWorkspace()
  const projects = useWorkspaceProjectSource(), project = useWorkspaceProjectSelection()
  const codebase = useAgentMissionCodebaseIndex(inspection?.trace)
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set())
  const projection = React.useMemo(() => agentMissionWorkspace(inspection?.trace, codebase.data), [inspection?.trace, codebase.data])
  const entries = [...projection.entries, ...projects.entries.filter(row => !projection.entries.some(entry => entry.path === row.path))]
  const projectMatches = !search.trim() || entries.some(row => row.name.toLowerCase().includes(search.trim().toLowerCase()))
  if (!matchesAgentMissionSource(search) && !projectMatches) return null
  return <><MarkdownFileTree entries={entries} readOnly
    renderEntryLeading={renderEntryLeading}
    expandedPaths={new Set(['/', ...projection.folders.filter(path => search || !collapsed.has(path)), ...projects.expanded])}
    toggleExpanded={path => {
      if (projects.owns(path) || path === projects.root) { projects.toggle(path); return }
      setCollapsed(previous => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next })
    }} activePath={project?.path ?? activePath}
    onSelectFolder={path => {
      if (projects.owns(path)) { selectAgentRunSource(null); projects.open(path) }
      else selectAgentRunFolder(path)
    }}
    onSelectFile={path => {
      if (projects.owns(path)) { selectAgentRunSource(null); projects.open(path) }
      else { selectWorkspaceProject(null); activateAgentRunWorkspace(workspace?.view ?? 'tree', 'editor', path) }
    }} />
    {codebase.error ? <p role="status">{codebase.error}</p> : null}</>
}

export function AgentMissionCodebaseGraphButton({ codebase }: { codebase: MissionCodebaseIndex }) {
  const [error, setError] = React.useState(''), [busy, setBusy] = React.useState(false)
  return <><button type="button" className={button} disabled={busy} onClick={() => {
    if (busy) return
    const { value } = codebase.index
    setBusy(true); setError('')
    void import('@/features/agent-graph/agentGraphWorkspaceArtifact').then(owner =>
      owner.reopenAgentGraphWorkspaceProjection(String(record(value.projection).path),
        { graphId: String(value.graphId), snapshotDigest: String(value.snapshotDigest) }))
      .catch(() => setError('Retained graph unavailable. Inspect the linked index reference.'))
      .finally(() => setBusy(false))
  }}>Open codebase graph · D3</button>{error && <p role="status">{error}</p>}</>
}
