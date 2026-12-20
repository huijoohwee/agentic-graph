import assert from 'node:assert/strict'
import { agentMissionProjectModel, agentMissionProjectMarkdown } from '@/features/agent-ready/agentMissionProjectModel'
import type { RunTrace } from '@/features/agent-ready/missionControlProjection'

export function testAgentMissionProjectContext() {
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
  assert.match(agentMissionProjectMarkdown(null), /No worktree references reported/)
}
