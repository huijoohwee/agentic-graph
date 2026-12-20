import assert from 'node:assert/strict'
import { agentMissionProjectModel, agentMissionProjectMarkdown } from '@/features/agent-ready/agentMissionProjectModel'
import type { RunTrace } from '@/features/agent-ready/missionControlProjection'
import { projectWorkspaceSource } from '@/features/agent-ready/agentMissionProjectSource'

export function testAgentMissionProjectContext() {
  const document = '---\ntitle: Example project\npinned_source:\n  repository: example/project\n  path: docs/plan.md\n  commit: ' + 'a'.repeat(40)
    + '\n  content_sha256: ' + 'b'.repeat(64) + '\n---\n\n# Plan\n\nActual project content.\n'
  const source = projectWorkspaceSource('/docs/example.md', 'docs/example.md', document)
  assert.equal(source?.title, 'Example project')
  assert.equal(source?.pinned?.url, 'https://github.com/example/project/blob/' + 'a'.repeat(40) + '/docs/plan.md')
  assert.match(agentMissionProjectMarkdown(null, source), /Actual project content/)
  assert.equal(source?.text, document)
  assert.match(agentMissionProjectMarkdown(null, source), /Source metadata[\s\S]*content_sha256/)
  assert.equal(projectWorkspaceSource('/docs/other.md', 'docs/example.md', document), null)
  assert.equal(projectWorkspaceSource('/.workspace/project.md', '.workspace/project.md', document), null)
  const trace = {
    runId: 'unrelated-run', status: 'failed',
    workflowManifest: { value: { source: { repository: 'github.com/example/source' },
      members: [{ id: 'device-a', file: 'a.json', digest: 'member-digest' }] } },
    context: { projectId: 'project-a', goalId: 'goal-a', taskId: 'task-a',
      plan: { repository: 'github.com/example/plans', path: 'docs/a.md', revision: 'a'.repeat(40), digest: 'plan-digest', continuityId: 'continuity' } },
    profile: { workflow: { source: { repository: 'github.com/example/source', revision: 'b'.repeat(40), tree: 'tree-a' },
      members: [{ id: 'device-a', context: { worktreeId: 'worktree-a' }, source: { repository: 'github.com/example/source', revision: 'b'.repeat(40) }, manifest: 'a.json', digest: 'member-digest' }] } },
    spans: [{ operation: 'unrelated-span' }],
  } as unknown as RunTrace
  const project = agentMissionProjectModel(trace), markdown = agentMissionProjectMarkdown(trace)
  assert.equal(project.project, 'project-a')
  assert.equal(project.plan.url, 'https://github.com/example/plans/blob/' + 'a'.repeat(40) + '/docs/a.md')
  assert.equal(project.members[0]?.worktree, 'worktree-a')
  assert.match(markdown, /project-a/)
  assert.match(markdown, /worktree-a/)
  assert.doesNotMatch(markdown, /unrelated-run|unrelated-span|Observed spans|failed/)
  const next = agentMissionProjectModel({ ...trace, context: null, profile: { workflow: {
    source: { repository: 'github.com/example/other' }, members: [],
  } } })
  assert.equal(next.project, null)
  assert.equal(next.source.repository, 'github.com/example/other')
  assert.deepEqual(next.members, [])
  assert.equal(agentMissionProjectModel(null).plan.url, null)
  assert.match(agentMissionProjectMarkdown(null), /Select a workspace document/)
}
