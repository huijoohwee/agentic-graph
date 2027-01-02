import React from 'react'
import type { WorkspaceDataViewFloatingBinding } from './workspaceDataViewFloatingStore'
import { PanelSelect, PanelTextInput } from '@/lib/ui/panelFormControls'
import { isValidCalendarTimeZone } from '@agentic-base/views-react/calendar/dates'
import { readTimelineSettings } from './workspaceDataViewTimelineDefaults'

export function WorkspaceDataViewSettingsTimelineSection(props: Pick<WorkspaceDataViewFloatingBinding, 'columns' | 'viewConfig' | 'setViewConfig'>) {
  const timeline = readTimelineSettings(props.viewConfig)
  const [zone, setZone] = React.useState(timeline.timeZone)
  React.useEffect(() => setZone(timeline.timeZone), [timeline.timeZone])
  const patch = (change: Partial<typeof timeline>) => props.setViewConfig({ ...props.viewConfig, v: 3, timeline: { ...timeline, ...change } })
  const dateColumns = props.columns.filter(column => ['date', 'created-time'].includes(props.viewConfig.columnTypesById?.[column.id] || column.kind))
  const columnSelect = (label: string, name: string, key: 'startColumnId' | 'endColumnId' | 'groupColumnId', empty: string, columns: typeof dateColumns) =>
    <label className="block text-xs">{label}<PanelSelect aria-label={name} className="w-full" value={timeline[key] || ''} onValueChange={value => patch({ [key]: value || null })}><option value="">{empty}</option>{columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</PanelSelect></label>
  return <fieldset className="space-y-2 rounded border p-2"><legend>Timeline</legend>
    {columnSelect('Start date', 'Timeline start date', 'startColumnId', 'Choose date property', dateColumns)}
    {columnSelect('End date', 'Timeline end date', 'endColumnId', 'None', dateColumns)}
    {columnSelect('Group by', 'Timeline group by', 'groupColumnId', 'None', [...props.columns])}
    {!dateColumns.length && <p className="text-xs">Set a property's type to Date in Properties, then choose it here.</p>}
    <label className="block text-xs">Display timezone<PanelTextInput aria-label="Timeline display timezone" className="w-full" value={zone} onChange={event => { const value = event.target.value; setZone(value); if (isValidCalendarTimeZone(value)) patch({ timeZone: value }) }} /></label>
    {!isValidCalendarTimeZone(zone) && <p role="alert" className="text-xs">Enter a valid IANA timezone, such as UTC. The previous zone remains active.</p>}
  </fieldset>
}
