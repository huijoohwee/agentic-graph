import React from 'react'
import { CalendarView, defaultCalendarConfig, type CalendarConfig } from '@agentic-base/views-react/calendar'
import type { MarkdownDataView, MarkdownDataViewRow } from './markdownDataViewModel'
import type { WorkspaceDataViewConfig } from '@/features/markdown-workspace/main/viewer/workspaceDataViewConfig'
import { MarkdownDataViewTableView } from './MarkdownDataViewTableView'
import { calendarActionClassName, calendarInputClassName } from './markdownDataViewDateClasses'

export type MarkdownDataViewCalendarViewProps = {
  view: MarkdownDataView
  config: WorkspaceDataViewConfig
  onChangeConfig: (next: WorkspaceDataViewConfig) => void
  canMutate: boolean
  onNewRecord: (seed?: Partial<Record<string, string>>) => void
  onUpdateCell: (args: { rowId: string; columnId: string; nextValue: string }) => void
  /** Saves every changed date of a moved record as one source edit. */
  onUpdateCells: (args: { rowId: string; values: Readonly<Record<string, string>> }) => void
}

export function MarkdownDataViewCalendarView(props: MarkdownDataViewCalendarViewProps) {
  const config = props.config.calendar ?? defaultCalendarConfig()
  const onChangeConfig = React.useCallback((calendar: CalendarConfig) => {
    props.onChangeConfig({ ...props.config, calendar })
  }, [props.config, props.onChangeConfig])
  const renderRecordDetail = React.useCallback((row: MarkdownDataViewRow) => <MarkdownDataViewTableView
    view={{ ...props.view, rows: [row] }} canMutate={props.canMutate} onUpdateCell={props.onUpdateCell}
    onNewRecord={() => props.onNewRecord()} visibleColumnIds={props.config.visibleColumnIds}
    columnTypesById={props.config.columnTypesById} />,
  [props.canMutate, props.config.columnTypesById, props.config.visibleColumnIds, props.onNewRecord, props.onUpdateCell, props.view])

  return <CalendarView view={props.view} config={config} columnTypesById={props.config.columnTypesById}
    canMutate={props.canMutate} onChangeConfig={onChangeConfig} onNewRecord={props.onNewRecord} onMoveRecord={props.onUpdateCells}
    renderRecordDetail={renderRecordDetail} actionClassName={calendarActionClassName} inputClassName={calendarInputClassName} />
}

export default MarkdownDataViewCalendarView
