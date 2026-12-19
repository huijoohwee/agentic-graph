import React from 'react'
import { cycleTasks, taskValue, type SprintCycle, type SprintTask } from './WorkspaceSprintCalendar'

const PlainMermaidDiagram = React.lazy(() => import('@/features/markdown/ui/PlainMermaidDiagram'))
const clean = (value: string) => value.replace(/[:;#\r\n]+/gu, ' ').trim()

// Mermaid gantt text for one cycle: a cycle bar and one bar per task. Tasks have no dates, so each spans the cycle.
export function sprintGanttText(cycle: SprintCycle, tasks: readonly SprintTask[]) {
  const bar = (label: string, i: number) => `    ${clean(label)} :${i === 0 ? 'active, ' : ''}t${i}, ${cycle.start}, ${cycle.end}`
  return ['gantt', '    dateFormat YYYY-MM-DD', `    section ${clean(cycle.id)}`, bar(cycle.id, 0),
    ...cycleTasks(cycle, tasks).map((task, i) => bar(`${task.id} (${taskValue(task, 'status') || 'no status'})`, i + 1))].join('\n')
}

// Read-only: PlainMermaidDiagram only turns the generated text into an SVG. It has no change callback, no document or store write,
// and the text is built here, so the board file cannot be edited from this view.
export function WorkspaceSprintGantt({ cycle, tasks, theme = 'light' }:
  { cycle: SprintCycle | null | undefined; tasks: readonly SprintTask[]; theme?: 'light' | 'dark' }) {
  const code = React.useMemo(() => cycle ? sprintGanttText(cycle, tasks) : '', [cycle, tasks])
  if (!cycle) return null
  return <section aria-label="Sprint timeline" className="min-w-0 overflow-x-auto">
    <React.Suspense fallback={null}><PlainMermaidDiagram code={code} rootThemeMode={theme} /></React.Suspense></section>
}
