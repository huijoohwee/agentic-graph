import React from 'react'
import { CalendarView, type CalendarConfig } from '@agentic-base/views-react/calendar'

export type SprintCycle = { id: string; start: string; end: string }
export type SprintTask = { id: string; fields: ReadonlyArray<readonly [string, string]> }

export const taskValue = (task: SprintTask, name: string) => task.fields.find(([field]) => field === name)?.[1] ?? ''
export const cycleTasks = (cycle: SprintCycle, tasks: readonly SprintTask[]) => tasks.filter(task => taskValue(task, 'cycle') === cycle.id)

// Read-only: one row per cycle on the existing CalendarView. canMutate is false and no new-record callback is passed, so rows cannot be added or edited.
// The cycle comes from snapshot.cycle; the board header is never parsed here.
export function WorkspaceSprintCalendar({ cycle, tasks, cycleError }: { cycle: SprintCycle | null | undefined; tasks: readonly SprintTask[]; cycleError?: string | null }) {
  const [config, setConfig] = React.useState<CalendarConfig>(() => ({
    startColumnId: 'start', endColumnId: 'end', timeZone: 'UTC', month: cycle?.start.slice(0, 7) ?? '' }))
  const view = React.useMemo(() => cycle && ({
    columns: ['title', 'start', 'end'].map(id => ({ id, name: id, kind: 'text' as const })),
    rows: [{ id: cycle.id, cells: [cycle.id, cycle.start, cycle.end] }], titleColumnId: 'title', groupByColumnId: null }), [cycle])
  const detail = React.useCallback(() => <ul aria-label={`Tasks in ${cycle?.id}`} className="m-0 grid gap-1 p-0 text-sm">
    {cycle && cycleTasks(cycle, tasks).map(task => <li key={task.id} className="list-none">
      {task.id} · {taskValue(task, 'title')} · {taskValue(task, 'status')}</li>)}</ul>, [cycle, tasks])
  if (cycleError) return <p role="alert">Sprint dates unavailable: {cycleError}. The calendar and timeline are hidden until the board header is fixed.</p>
  if (!cycle || !view) return null
  return <section aria-label="Sprint calendar" className="min-w-0">
    <CalendarView view={view} config={config} canMutate={false} onChangeConfig={setConfig} renderRecordDetail={detail} />
  </section>
}
