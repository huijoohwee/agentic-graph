import { WORKSPACE_ROOT, WORKSPACE_PROJECT_DOCUMENT_PATH } from '@/features/workspace-project/workspaceProjectPaths'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { record, type RunTrace } from './missionControlProjection'
import type { MissionCodebaseIndex } from './useAgentMissionCodebaseIndex'

const segment = (value: unknown) => encodeURIComponent(String(value || 'unobserved'))

/** Session-only navigation over the native archive. Member documents are references, not copied evidence. */
export function agentMissionWorkspace(trace?: RunTrace | null, codebase?: MissionCodebaseIndex) {
  const workflow = record(trace?.profile.workflow), manifest = trace?.workflowManifest
  const id = String(manifest?.value.id ?? trace?.cohortId ?? trace?.runId ?? 'workspace') || 'workspace'
  const root = trace ? `${WORKSPACE_ROOT}/${segment(id)}` : WORKSPACE_ROOT
  const manifestPath = `${root}/${manifest ? 'agent-mission.manifest.json' : 'agent-mission.inspection.json'}`
  const projectPath = WORKSPACE_PROJECT_DOCUMENT_PATH, worktreesPath = `${root}/.worktrees`
  const updatedAtMs = trace?.observedAt ?? 0
  const entry = (path: string, parentPath: string, name: string, kind: WorkspaceEntry['kind']): WorkspaceEntry => ({ path, parentPath, name, kind, updatedAtMs })
  const entries = [entry(WORKSPACE_ROOT, '/', '.workspace', 'folder')]
  if (trace) {
    entries.push(entry(root, WORKSPACE_ROOT, id, 'folder'))
  }
  entries.push(entry(manifestPath, root, manifest ? 'agent-mission.manifest.json' : 'agent-mission.inspection.json', 'file'))
  // The project snapshot belongs to the workspace, independently of a mission.
  entries.push(entry(projectPath, WORKSPACE_ROOT, 'project.json', 'file'))
  const references = new Map<string, Record<string, unknown>>()
  const members = Array.isArray(workflow.members) ? workflow.members.slice(0, 32).map(record) : []
  if (members.length) entries.push(entry(worktreesPath, root, '.worktrees', 'folder'))
  for (const member of members) {
    const memberRoot = `${worktreesPath}/${segment(member.id)}`, referencePath = `${memberRoot}/manifest.ref.json`
    entries.push(entry(memberRoot, worktreesPath, String(member.id), 'folder'), entry(referencePath, memberRoot, 'manifest.ref.json', 'file'))
    references.set(referencePath, { schema: 'agentic-graph/workflow-member-reference/v1', authority: false,
      workflowId: id, memberId: member.id, manifest: member.manifest, digest: member.digest,
      source: member.source, context: member.context, coverage: member.coverage, missing: member.missing })
  }
  if (manifest) {
    const path = `${root}/codebase-index.ref.json`
    entries.push(entry(path, root, 'codebase-index.ref.json', 'file'))
    references.set(path, codebase?.reference?.value ?? { schema: 'agentic-graph-codebase-index-reference/v1',
      authority: false, workflowId: id, status: 'unobserved', path: null, graphId: null, snapshotDigest: null,
      reason: 'No retained native Codebase graph index is linked in this browser workspace.' })
  }
  if (codebase) {
    const indexPath = `${root}/codebase-index.manifest.json`
    entries.push(entry(indexPath, root, 'codebase-index.manifest.json', 'file'))
    references.set(indexPath, codebase.index.value)
  }
  return { id, root, manifestPath, projectPath, entries, references,
    folders: entries.filter(row => row.kind === 'folder').map(row => row.path) }
}

export function resolveAgentMissionSource(trace: RunTrace | null | undefined, source: string | null | undefined,
  codebase?: MissionCodebaseIndex, existing?: ReturnType<typeof agentMissionWorkspace>) {
  if (source === null) return null
  const projection = existing ?? agentMissionWorkspace(trace, codebase)
  return projection.entries.some(row => row.kind === 'file' && row.path === source) ? source!
    : projection.manifestPath
}

/** Resolve only this trace's native virtual documents; archive text is never reconstructed or relabeled. */
export function agentMissionSourceDocument(trace: RunTrace | null | undefined, source: string | null | undefined,
  codebase?: MissionCodebaseIndex): { path: string; text: string; kind: 'manifest' | 'reference' } | null {
  if (!source) return null
  const projection = agentMissionWorkspace(trace, codebase)
  if (source === projection.manifestPath && trace?.workflowManifest)
    return { path: source, text: trace.workflowManifest.text, kind: 'manifest' }
  const reference = projection.references.get(source)
  return reference ? { path: source, text: JSON.stringify(reference, null, 2), kind: 'reference' } : null
}
