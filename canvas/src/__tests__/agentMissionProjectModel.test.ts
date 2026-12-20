import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { agentMissionWorkspace, resolveAgentMissionSource, agentMissionSourceDocument } from '@/features/agent-ready/agentMissionWorkspace'
import { loadWorkspaceTaskSnapshot } from '@/features/workspace-project/workspaceTaskSnapshotClient'

export async function testAgentMissionProjectContext() {
  const workspace = agentMissionWorkspace()
  assert.equal(workspace.projectPath, '/.workspace/project.json')
  assert.equal(resolveAgentMissionSource(null, workspace.projectPath), workspace.projectPath)
  assert.equal(workspace.entries.filter(entry => entry.path === workspace.projectPath).length, 1)
  assert.equal(workspace.entries.some(entry => entry.name === 'project.md'), false)
  assert.equal(agentMissionSourceDocument(null, workspace.projectPath), null, 'Project data comes from the task owner')
  assert.notEqual(workspace.projectPath, workspace.manifestPath, 'Mission inspection remains a distinct source')

  const content = ['## Task Rows', '| id | status | cycle |', '|---|---|---|', '| TASK-1 | ready | cycle-a |',
    '', '## Ledger Projection', ''].join('\n')
  const bytes = Buffer.from(content)
  const native = { schema: 'agentic-os/workspace-kanban-snapshot/v2', status: 'available',
    configRevision: 'a'.repeat(40), sourceRevision: 'b'.repeat(40), baseRevision: 'c'.repeat(40), sourceBlob: 'd'.repeat(40),
    sourcePath: '.todo/docs/kanban.md', contentSha256: createHash('sha256').update(bytes).digest('hex'),
    byteLength: bytes.length, freshness: { status: 'offline-local', remoteRevision: null }, content,
    cycle: { id: 'cycle-a', start: '2026-01-01', end: '2026-01-14' }, grantsAuthority: false }
  const original = globalThis.fetch, requests: string[] = []
  globalThis.fetch = (async (url: string | URL | Request) => {
    requests.push(String(url))
    return new Response(JSON.stringify(String(url).endsWith('/session') ? { token: 'local' } : { ok: true, data: native }))
  }) as typeof fetch
  try {
    const [first, second] = await Promise.all([loadWorkspaceTaskSnapshot(), loadWorkspaceTaskSnapshot()])
    assert.equal(first, second)
    assert.deepEqual(requests, ['/__workspace_project/session', '/__workspace_project/api/kanban/read'])
    assert.deepEqual(JSON.parse(first.snapshot.document), native)
    assert.deepEqual(first.snapshot.tasks.map(task => task.id), ['TASK-1'])
    assert.equal(first.snapshot.cycle?.id, 'cycle-a')
  } finally { globalThis.fetch = original }
}
