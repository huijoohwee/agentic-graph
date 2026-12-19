import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseWorkspaceTaskSnapshot } from '../workspaceTaskSnapshot.mjs'

const HEADER = '| id | type | status | priority | owner_profile | worker_process | target_profile | context_refs | acceptance | evidence | next_action |'
const SEPARATOR = '|---|---|---|---:|---|---|---|---|---|---|---|'
const row = id => `| ${id} | handoff | done | 1 | codex | none | operator | \`todo/${id}.md\` | Accepted | Evidence | Next |`

function snapshot(content) {
  const bytes = Buffer.from(content)
  return `workspace ${JSON.stringify({ schema: 'agentic-os/workspace-kanban-snapshot/v2', status: 'available',
    configRevision: 'a'.repeat(40), sourceRevision: 'b'.repeat(40), baseRevision: 'c'.repeat(40), sourceBlob: 'd'.repeat(40),
    sourcePath: '.todo/docs/kanban.md', contentSha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length,
    freshness: { status: 'offline-local', remoteRevision: null }, content, grantsAuthority: false })}`
}
const board = gap => ['## Task Rows', ...gap, HEADER, SEPARATOR, row('T-1'), row('T-2'), '', '## Ledger Projection', ''].join('\n')

for (const [name, gap] of [['no blank line', []], ['one blank line (real board layout)', ['']], ['several blank lines', ['', '', '']]]) {
  test(`task rows parse with ${name} after the heading, each task once`, async () => {
    const { tasks } = await parseWorkspaceTaskSnapshot(snapshot(board(gap)))
    assert.deepEqual(tasks.map(task => task.id), ['T-1', 'T-2'])
  })
}

test('a missing task table still fails loud', async () => {
  await assert.rejects(parseWorkspaceTaskSnapshot(snapshot('## Task Rows\n\nno table here\n\n## Ledger Projection\n')), /snapshot-task-header/u)
  await assert.rejects(parseWorkspaceTaskSnapshot(snapshot('## Task Rows\n\n## Ledger Projection\n| id |\n|---|\n')), /snapshot-task-header/u)
})

test('only blank lines may precede the header; prose before the table fails loud', async () => {
  await assert.rejects(parseWorkspaceTaskSnapshot(snapshot(board(['', 'see a | b note', '']))), /snapshot-task-header/u)
  await assert.rejects(parseWorkspaceTaskSnapshot(snapshot(board(['note: edit rows below']))), /snapshot-task-header/u)
})

test('a malformed table still fails loud', async () => {
  const noSeparator = ['## Task Rows', '', HEADER, row('T-1'), '', '## Ledger Projection', ''].join('\n')
  await assert.rejects(parseWorkspaceTaskSnapshot(snapshot(noSeparator)), /snapshot-task-header/u)
})
