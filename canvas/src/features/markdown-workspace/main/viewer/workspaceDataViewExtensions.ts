import type { WorkspaceDataViewConfig } from './workspaceDataViewConfig'
import { validateFilterTree, FILTER_LIMITS } from './workspaceDataViewFilterTree'
import { isValidCalendarTimeZone, parseCalendarDate } from '@agentic-base/views-react/calendar/dates'

export function coerceDataViewExtensions(raw: Record<string, unknown>): Partial<WorkspaceDataViewConfig> {
  if (raw.v !== 3) return { sortSemantics: 'legacy' }
  if (raw.layout !== 'kanban' && raw.layout !== 'table' && raw.layout !== 'calendar' && raw.layout !== 'timeline') throw new Error('Unsupported view layout.')
  if (!Array.isArray(raw.sortRules) || raw.sortRules.length > FILTER_LIMITS.sorts) throw new Error('A view allows up to 16 sort fields.')
  for (const rule of raw.sortRules) {
    if (!rule || typeof rule.id !== 'string' || typeof rule.columnId !== 'string' || !['asc', 'desc'].includes(rule.direction)) throw new Error('Invalid sort rule.')
  }
  const result: Partial<WorkspaceDataViewConfig> = {
    sortSemantics: raw.sortSemantics === 'typed' ? 'typed' : 'legacy',
    filterTree: raw.filterTree === undefined ? undefined : validateFilterTree(raw.filterTree),
    hiddenGroupIds: Array.isArray(raw.hiddenGroupIds) ? raw.hiddenGroupIds.filter((id): id is string => typeof id === 'string') : [],
    hideEmptyGroups: raw.hideEmptyGroups === true,
  }
  if (raw.calendar !== undefined) {
    const c = raw.calendar as WorkspaceDataViewConfig['calendar']
    if (!c || !isValidCalendarTimeZone(c.timeZone) || !/^\d{4}-\d{2}$/.test(c.month) || !parseCalendarDate(`${c.month}-01`) ||
      (c.startColumnId !== null && typeof c.startColumnId !== 'string') || (c.endColumnId !== null && typeof c.endColumnId !== 'string')) throw new Error('Invalid Calendar settings. Original settings were preserved.')
    result.calendar = { ...c }
  }
  if (raw.timeline !== undefined) {
    const t = raw.timeline as WorkspaceDataViewConfig['timeline']
    if (!t || !isValidCalendarTimeZone(t.timeZone) || !parseCalendarDate(t.from) || !['weeks', 'months', 'year'].includes(t.scale) ||
      [t.startColumnId, t.endColumnId, t.groupColumnId].some(id => id !== null && typeof id !== 'string')) throw new Error('Invalid Timeline settings. Original settings were preserved.')
    result.timeline = { ...t }
  }
  return result
}
