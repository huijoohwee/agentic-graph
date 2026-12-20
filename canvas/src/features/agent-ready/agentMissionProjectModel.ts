import { record, sourceLink, type RunTrace } from './missionControlProjection'
import type { ProjectWorkspaceSource } from './agentMissionProjectSource'

const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

/** Project facts come only from the current observation's context and source references. */
export function agentMissionProjectModel(trace?: RunTrace | null) {
  const manifest = record(trace?.workflowManifest?.value), workflow = record(trace?.profile.workflow)
  const context = trace?.context
  const plan = context?.plan ?? record(workflow.planning ?? manifest.planning)
  const source = record(workflow.source ?? manifest.source)
  // Group manifests contain references. The observation resolves their source and worktree context.
  const references = Array.isArray(workflow.members) ? workflow.members : Array.isArray(manifest.members) ? manifest.members : []
  const members = references.map(value => {
    const member = record(value), origin = record(member.source), location = record(member.context)
    return { id: text(member.id), repository: text(origin.repository), revision: text(origin.revision),
      worktree: text(location.worktreeId), manifest: text(member.manifest ?? member.file), digest: text(member.digest) }
  })
  return {
    project: text(context?.projectId), goal: text(context?.goalId), task: text(context?.taskId),
    plan: { repository: text(plan.repository), path: text(plan.path), revision: text(plan.revision),
      digest: text(plan.digest), continuity: text(plan.continuityId), url: sourceLink(context ?? null) },
    source: { repository: text(source.repository), revision: text(source.revision), tree: text(source.tree) },
    members,
  }
}

const escape = (value: string | null) => (value ?? 'Unreported').replace(/&/g, '&amp;')
  .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}[\]()|]/g, char => `\\${char}`).replace(/[\r\n]/g, ' ')

export function agentMissionProjectMarkdown(trace?: RunTrace | null, workspaceSource?: ProjectWorkspaceSource | null) {
  if (!trace && workspaceSource) {
    const { title, path, body, header, pinned } = workspaceSource
    const fenceRuns: string[] = header.match(/~+/g) ?? []
    const fence = '~'.repeat(fenceRuns.reduce((length, run) => Math.max(length, run.length + 1), 3))
    return [`# ${escape(title)}`, '', 'Read-only workspace source.', '', `Source document · ${escape(path)}`, '',
      ...(pinned ? [`[Pinned source plan](${pinned.url}) · ${escape(pinned.revision)}`, ''] : []),
      '## Project contents', '', body,
      ...(header ? ['', '## Source metadata', '', `${fence}yaml`, header, fence] : [])].join('\n')
  }
  if (!trace) return '# Project workspace\n\nSelect a workspace document to show its project contents, or open an observed mission.\n'
  const project = agentMissionProjectModel(trace), { plan, source, members } = project
  return [
    `# ${escape(project.project ?? 'Project workspace')}`, '',
    'Read-only project context. This observation grants no execution or release authority.', '',
    '## Project context', '', `- Project: ${escape(project.project)}`, `- Goal: ${escape(project.goal)}`, `- Task: ${escape(project.task)}`, '',
    '## Source plan', '', `- Repository: ${escape(plan.repository)}`, `- Path: ${escape(plan.path)}`,
    `- Revision: ${escape(plan.revision)}`, `- Digest: ${escape(plan.digest)}`, `- Continuity: ${escape(plan.continuity)}`, '',
    '## Source repository', '', `- Repository: ${escape(source.repository)}`, `- Revision: ${escape(source.revision)}`,
    `- Tree: ${escape(source.tree)}`, '', '## Worktrees', '',
    ...(members.length ? members.map(member => `- ${escape(member.worktree ?? member.id)} · ${escape(member.repository)} · ${escape(member.revision)}`) : ['No worktree references reported.']),
  ].join('\n')
}
