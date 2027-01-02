import React from 'react'
import { TimelineView, type TimelineConfig } from '@agentic-base/views-react/calendar'
import type { MarkdownDataViewCalendarViewProps } from './MarkdownDataViewCalendarView'
import { MarkdownDataViewTableView } from './MarkdownDataViewTableView'
import { readTimelineSettings } from '@/features/markdown-workspace/main/viewer/workspaceDataViewTimelineDefaults'
import { calendarActionClassName, calendarInputClassName } from './markdownDataViewDateClasses'

export function MarkdownDataViewTimelineView(props: MarkdownDataViewCalendarViewProps) {
  const [openRowId, setOpenRowId] = React.useState<string | null>(null)
  const openRow = props.view.rows.find(row => row.id === openRowId)
  const onChangeConfig = React.useCallback((timeline: TimelineConfig) => {
    props.onChangeConfig({ ...props.config, v: 3, timeline })
  }, [props.config, props.onChangeConfig])

  return <>
    <TimelineView view={props.view} config={readTimelineSettings(props.config)} columnTypesById={props.config.columnTypesById}
      canMutate={props.canMutate} onChangeConfig={onChangeConfig} onNewRecord={props.onNewRecord} onMoveRecord={props.onUpdateCells}
      onActivateRow={setOpenRowId} actionClassName={calendarActionClassName} inputClassName={calendarInputClassName} />
    {openRow && <section aria-label="Record detail">
      <button type="button" className={calendarActionClassName} onClick={() => setOpenRowId(null)}>Close record</button>
      <MarkdownDataViewTableView view={{ ...props.view, rows: [openRow] }} canMutate={props.canMutate} onUpdateCell={props.onUpdateCell}
        onNewRecord={() => props.onNewRecord()} visibleColumnIds={props.config.visibleColumnIds} columnTypesById={props.config.columnTypesById} />
    </section>}
  </>
}

export default MarkdownDataViewTimelineView
