import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { parseWorkspaceTaskSnapshot } from '../workspaceTaskSnapshot.mjs'

const { register } = await import('node:module')
register(`data:text/javascript,${encodeURIComponent(`export function load(url, context, nextLoad) {
  if (url.startsWith('file:') && new URL(url).pathname.endsWith('.css')) return { format: 'module', shortCircuit: true, source: 'export {};' }
  return nextLoad(url, context)
}`)}`, import.meta.url)
const { initJsdomHarness } = await import('@/tests/lib/jsdomHarness')
const { useGraphStore } = await import('@/hooks/useGraphStore')
const { WorkspaceSprintCalendar } = await import('../WorkspaceSprintCalendar')
const { WorkspaceSprintGantt, sprintGanttText } = await import('../WorkspaceSprintGantt')

// Real board shape (.workspace .todo/docs/kanban.md): 15 older rows with no cycle, 5 rows in sprint-1, dates only in the header.
const COLUMNS = 'id | title | type | status | priority | owner_profile | worker_process | target_profile | context_refs | acceptance | evidence | next_action | cycle'
const row = (id: string, status: string, cycle: string) => `| ${id} | Title of ${id} | task | ${status} | 2 | codex | none | none | \`@diff\` | Done. | none | none | ${cycle} |`
const older = Array.from({ length: 15 }, (_, i) => row(`OLD-${i + 1}`, i % 2 ? 'done' : 'blocked', ''))
const sprint = [['POI-CHIP-ROW-20261219', 'done'], ['POI-REGISTRY-20261219', 'done'], ['POI-PRD-SCOPE-20261219', 'done'],
  ['POI-CHIP-BROWSER-20261219', 'ready'], ['POI-VENUE-SOURCE-20261219', 'backlog']].map(([id, status]) => row(id, status, 'sprint-1'))
const board = ['# Workspace Kanban', '', 'cycle: sprint-1', 'cycle_start: 2026-12-19', 'cycle_end: 2027-01-01', '', '## Task Rows', '',
  `| ${COLUMNS} |`, `|${'---|'.repeat(13)}`, ...older, ...sprint, '', '## Ledger Projection', ''].join('\n')
const CYCLE = { id: 'sprint-1', start: '2026-12-19', end: '2027-01-01' }

function snapshotJson(content: string, cycle?: unknown) {
  const bytes = Buffer.from(content)
  return JSON.stringify({ schema: 'agentic-os/workspace-kanban-snapshot/v2', status: 'available', configRevision: 'a'.repeat(40),
    sourceRevision: 'b'.repeat(40), baseRevision: 'c'.repeat(40), sourceBlob: 'd'.repeat(40), sourcePath: '.todo/docs/kanban.md',
    contentSha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length,
    freshness: { status: 'offline-local', remoteRevision: null }, content, grantsAuthority: false, ...(cycle === undefined ? {} : { cycle }) })
}

// One jsdom for the whole file; each mount unmounts and lets React settle before the next.
const harness = initJsdomHarness()
test.after(() => harness.restore())
async function mount(element: React.ReactElement, settle: (html: string) => boolean = () => true) {
  const container = harness.dom.window.document.createElement('div')
  harness.dom.window.document.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  root.render(element)
  for (let i = 0; i < 200 && !settle(container.innerHTML); i++) await new Promise(resolve => setTimeout(resolve, 25))
  return { container, done: async () => { root.unmount(); await new Promise(resolve => setTimeout(resolve, 50)) } }
}
const dayRecords = (container: Element, day: string) => container.querySelectorAll(`ol[aria-label="Day preview ${day}"] button`).length

test('the snapshot carries cycle through, treats null or absent as none, and rejects a malformed cycle', async () => {
  assert.deepEqual((await parseWorkspaceTaskSnapshot(snapshotJson(board, CYCLE))).cycle, CYCLE)
  assert.equal((await parseWorkspaceTaskSnapshot(snapshotJson(board, null))).cycle, null)
  assert.equal((await parseWorkspaceTaskSnapshot(snapshotJson(board))).cycle, null)
  for (const bad of [{ id: 'x', start: '2027-01-02', end: '2027-01-01' }, { id: '', start: CYCLE.start, end: CYCLE.end }, { id: 'x', start: '2026-02-30', end: '2026-03-01' }, 'sprint-1'])
    await assert.rejects(parseWorkspaceTaskSnapshot(snapshotJson(board, bad)), /snapshot-cycle/u)
})

test('the sprint band shows on the calendar when the cycle is set, and nothing when it is null', async () => {
  const { tasks } = await parseWorkspaceTaskSnapshot(snapshotJson(board, CYCLE))
  assert.equal(tasks.length, 20)
  const shown = await mount(<WorkspaceSprintCalendar cycle={CYCLE} tasks={tasks} />, html => html.includes('Day preview'))
  try {
    assert.equal(dayRecords(shown.container, '2026-12-18'), 0)
    for (const day of ['2026-12-19', '2026-12-25', '2026-12-31']) assert.equal(dayRecords(shown.container, day), 1, day)
  } finally { await shown.done() }
  for (const cycle of [null, undefined]) {
    const none = await mount(<WorkspaceSprintCalendar cycle={cycle} tasks={tasks} />)
    try { assert.equal(none.container.innerHTML, '') } finally { await none.done() }
  }
})

test('the band crosses the month boundary: Dec 2026 and Jan 2027 both show it', async () => {
  const { tasks } = await parseWorkspaceTaskSnapshot(snapshotJson(board, CYCLE))
  const shown = await mount(<WorkspaceSprintCalendar cycle={CYCLE} tasks={tasks} />, html => html.includes('Day preview'))
  try {
    assert.match(shown.container.textContent ?? '', /December 2026/u)
    ;(shown.container.querySelector('button[aria-label="Next month"]') as HTMLButtonElement).click()
    for (let i = 0; i < 40 && !shown.container.textContent?.includes('January 2027'); i++) await new Promise(resolve => setTimeout(resolve, 25))
    assert.match(shown.container.textContent ?? '', /January 2027/u)
    assert.equal(dayRecords(shown.container, '2027-01-01'), 1)
    assert.equal(dayRecords(shown.container, '2027-01-02'), 0)
  } finally { await shown.done() }
})

test('the calendar band cannot add or edit rows', async () => {
  const { tasks } = await parseWorkspaceTaskSnapshot(snapshotJson(board, CYCLE))
  const shown = await mount(<WorkspaceSprintCalendar cycle={CYCLE} tasks={tasks} />, html => html.includes('Day preview'))
  try {
    const labels = [...shown.container.querySelectorAll('button,[role="button"]')].map(node => `${node.getAttribute('aria-label') ?? ''} ${node.textContent ?? ''}`.toLowerCase())
    assert.deepEqual(labels.filter(label => /\b(new record|add record|delete|duplicate|rename)\b/u.test(label)), [])
    assert.equal(shown.container.querySelectorAll('input:not([type="month"]),textarea,[contenteditable="true"]').length, 0)
  } finally { await shown.done() }
  const source = readFileSync(new URL('../WorkspaceSprintCalendar.tsx', import.meta.url), 'utf8')
  assert.match(source, /canMutate=\{false\}/u)
  assert.doesNotMatch(source, /onNewRecord|onUpdateCell|onReplaceLineRange/u)
})

test('gantt text is built from the real board shape: one cycle bar plus one bar per sprint task, labelled with status', async () => {
  const { tasks } = await parseWorkspaceTaskSnapshot(snapshotJson(board, CYCLE))
  const lines = sprintGanttText(CYCLE, tasks).split('\n')
  assert.equal(lines[0], 'gantt')
  assert.ok(lines.includes('    inclusiveEndDates'))
  assert.ok(lines.includes('    axisFormat %m/%d'))
  assert.ok(lines.includes('    tickInterval 1week'))
  assert.match(sprintGanttText({ ...CYCLE, end: CYCLE.start }, []), /tickInterval 1day/u)
  assert.equal(lines.filter(line => line.startsWith('    section ')).length, 1)
  assert.match(sprintGanttText({ ...CYCLE, end: '2027-09-30' }, []), /tickInterval 2month/u)
  const bars = lines.filter(line => line.includes(' :'))
  assert.equal(bars.length, 6, 'cycle bar and 5 sprint tasks; the 15 older rows are excluded')
  assert.ok(bars.every(bar => bar.endsWith('2026-12-19, 2027-01-01')))
  assert.ok(bars.some(bar => bar.includes('POI-CHIP-BROWSER-20261219 (ready)')))
  assert.ok(bars.some(bar => bar.includes('POI-VENUE-SOURCE-20261219 (backlog)')))
  assert.ok(!lines.some(line => line.includes('OLD-')))
})

test('a cycleError shows a visible error in place of the calendar band and gantt', async () => {
  const snap = await parseWorkspaceTaskSnapshot(snapshotJson(board, null).replace('"grantsAuthority":false', '"cycleError":"blocked-workspace-kanban-task-cycle","grantsAuthority":false'))
  assert.equal(snap.cycle, null); assert.equal(snap.cycleError, 'blocked-workspace-kanban-task-cycle')
  const shown = await mount(<><WorkspaceSprintCalendar cycle={snap.cycle} cycleError={snap.cycleError} tasks={snap.tasks} /><WorkspaceSprintGantt cycle={snap.cycle} tasks={snap.tasks} /></>, html => html.includes('role="alert"'))
  try {
    assert.match(shown.container.querySelector('[role="alert"]')?.textContent ?? '', /blocked-workspace-kanban-task-cycle/u)
    assert.equal(shown.container.querySelector('table'), null)
  } finally { await shown.done() }
  assert.equal((await parseWorkspaceTaskSnapshot(snapshotJson(board, CYCLE))).cycleError, null)
})

test('the gantt is read-only: it renders without touching the open document, and imports no writer', async () => {
  const { tasks } = await parseWorkspaceTaskSnapshot(snapshotJson(board, CYCLE))
  const before = useGraphStore.getState().markdownDocumentText
  const shown = await mount(<WorkspaceSprintGantt cycle={CYCLE} tasks={tasks} />)
  try {
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.deepEqual(Array.from(shown.container.querySelectorAll('time'), (el: Element) => el.textContent), [CYCLE.start, CYCLE.end])
    assert.equal(shown.container.querySelectorAll('input,textarea,button,[contenteditable="true"],[draggable="true"]').length, 0)
    assert.equal(useGraphStore.getState().markdownDocumentText, before)
  } finally { await shown.done() }
  const none = await mount(<WorkspaceSprintGantt cycle={null} tasks={tasks} />)
  try { assert.equal(none.container.innerHTML, '') } finally { await none.done() }
  const source = readFileSync(new URL('../WorkspaceSprintGantt.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /MermaidGanttCanvas|mermaidGanttBarInteraction|replaceFirstMermaidGanttFrontmatterCode|useGraphStore|setMarkdown/u)
})
