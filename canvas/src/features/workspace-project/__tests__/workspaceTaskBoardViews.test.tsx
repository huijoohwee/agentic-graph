import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { createHash } from 'node:crypto'
import { parseWorkspaceTaskSnapshot } from '../workspaceTaskSnapshot.mjs'

// Register the stylesheet loader before the view's design-system imports load.
const { register } = await import('node:module')
register(`data:text/javascript,${encodeURIComponent(`export function load(url, context, nextLoad) {
  if (url.startsWith('file:') && new URL(url).pathname.endsWith('.css')) return { format: 'module', shortCircuit: true, source: 'export {};' }
  return nextLoad(url, context)
}`)}`, import.meta.url)
const { initJsdomHarness } = await import('@/tests/lib/jsdomHarness')
const { useGraphStore } = await import('@/hooks/useGraphStore')
const { WorkspaceTaskBoardViews, WorkspaceTaskSnapshotCards } = await import('../WorkspaceTaskSnapshotView')

const row = (id: string, title: string, status: string, cycle: string) =>
  `| ${id} | ${title} | handoff | ${status} | 1 | codex | none | operator | \`todo/${id}.md\` | Accepted | Evidence | Next | ${cycle} |`
// The migrated board layout: a blank line after the heading, then title first and cycle last.
const board = [
  '---', 'title: "Workspace Kanban"', '---', '', '# Workspace Kanban', '', '## Task Rows', '',
  '| id | title | type | status | priority | owner_profile | worker_process | target_profile | context_refs | acceptance | evidence | next_action | cycle |',
  '|---|---|---|---|---:|---|---|---|---|---|---|---|---|',
  row('TASK-A', 'Triage me', 'triage', ''), row('TASK-B', 'In flight', 'doing', '2026-12'), '', '## Ledger Projection', '',
].join('\n')

function snapshotJson(content: string) {
  const bytes = Buffer.from(content)
  return JSON.stringify({ schema: 'agentic-os/workspace-kanban-snapshot/v2', status: 'available',
    configRevision: 'a'.repeat(40), sourceRevision: 'b'.repeat(40), baseRevision: 'c'.repeat(40), sourceBlob: 'd'.repeat(40),
    sourcePath: '.todo/docs/kanban.md', contentSha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length,
    freshness: { status: 'offline-local', remoteRevision: null }, content, grantsAuthority: false })
}

// The shared dropdown renders only its trigger until opened. It is disabled when the value is not an offered status.
const statusTrigger = (html: string, id: string) => html.match(new RegExp(`<button[^>]*aria-label="Status for ${id}"[^>]*>`, 'u'))?.[0] ?? ''

test('task cards accept triage, show the title, and show the cycle only when it is set', async () => {
  const snapshot = await parseWorkspaceTaskSnapshot(snapshotJson(board))
  const html = renderToStaticMarkup(<WorkspaceTaskSnapshotCards snapshot={snapshot} writable />)
  assert.match(statusTrigger(html, 'TASK-A'), /data-value="triage"/u)
  assert.doesNotMatch(statusTrigger(html, 'TASK-A'), / disabled=""/u)
  assert.match(html, /TASK-A · Triage me/u)
  assert.equal(html.match(/>cycle</gu)?.length, 1)
  assert.match(html, />2026-12</u)
  assert.equal(html.match(/Triage me/gu)?.length, 1, 'the title shows once')
})

test('an old board without title and cycle columns shows plain id cards', async () => {
  const old = ['## Task Rows', '', '| id | type | status | priority |', '|---|---|---|---:|', '| OLD-1 | task | ready | 2 |', '', '## Ledger Projection', ''].join('\n')
  const html = renderToStaticMarkup(<WorkspaceTaskSnapshotCards snapshot={await parseWorkspaceTaskSnapshot(snapshotJson(old))} writable />)
  assert.match(html, /<h3 class="font-semibold">OLD-1<\/h3>/u)
  assert.doesNotMatch(html, />(title|cycle)</u)
  assert.match(statusTrigger(html, 'OLD-1'), /data-value="ready"/u)
  assert.doesNotMatch(statusTrigger(html, 'OLD-1'), / disabled=""/u)
})

test('board views render the task table read-only and leave the open document store untouched', async () => {
  const before = useGraphStore.getState().markdownDocumentText
  const { dom, restore } = initJsdomHarness()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  try {
    root.render(<WorkspaceTaskBoardViews content={board} path=".todo/docs/kanban.md" />)
    for (let i = 0; i < 200 && !container.textContent?.includes('TASK-B'); i++) await new Promise(resolve => setTimeout(resolve, 25))
    const cells = [...container.querySelectorAll('td,[role="gridcell"],[role="cell"]')].filter(cell => cell.textContent?.trim() === 'TASK-A')
    assert.equal(cells.length, 1, 'each task shows once')
    assert.match(container.textContent ?? '', /Triage me/u)
    const labels = [...container.querySelectorAll('button,[role="button"],[role="menuitem"]')]
      .map(node => `${node.getAttribute('aria-label') ?? ''} ${node.textContent ?? ''}`.toLowerCase())
    assert.deepEqual(labels.filter(label => /\b(new|delete|duplicate|rename)\b/u.test(label)), [], 'no record, delete, duplicate or rename controls')
    cells[0].dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(container.querySelectorAll('input,textarea,[contenteditable="true"]').length, 0, 'cells cannot be edited')
    assert.equal(useGraphStore.getState().markdownDocumentText, before)
  } finally { root.unmount(); restore() }
})
