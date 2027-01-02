import type { TimelineConfig } from '@agentic-base/views-react/calendar'
import type { WorkspaceDataViewConfig } from './workspaceDataViewConfig'

/** A view that has no timeline settings yet starts from its calendar's dates. */
export function readTimelineSettings(config: WorkspaceDataViewConfig): TimelineConfig {
  const calendar = config.calendar
  return config.timeline ?? {
    startColumnId: calendar?.startColumnId ?? null, endColumnId: calendar?.endColumnId ?? null, groupColumnId: null,
    timeZone: calendar?.timeZone ?? 'UTC', from: `${calendar?.month ?? new Date().toISOString().slice(0, 7)}-01`, scale: 'months',
  }
}
