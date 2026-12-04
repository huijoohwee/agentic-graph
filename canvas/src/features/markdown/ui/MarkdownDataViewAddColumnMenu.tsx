import React from 'react'
import { SemanticSelect } from 'agentic-design-system/react/dropdown'
import { Plus } from 'lucide-react'
import { DetailsMenu } from '@/components/ui/DetailsMenu'
import {
  MARKDOWN_DATA_VIEW_COLUMN_TYPE_OPTIONS,
  isColumnTypeEditable,
  type MarkdownDataViewColumnType,
} from './markdownDataViewColumnType'

export function MarkdownDataViewAddColumnMenu(props: {
  ariaLabel: string
  nextColumnNumber: number
  canMutate: boolean
  onAddColumn?: (args: { name: string; columnType: MarkdownDataViewColumnType }) => void
  summaryClassName: string
  summaryContent?: React.ReactNode
  menuPositionClassName: string
}) {
  const nameId = React.useId()
  const [name, setName] = React.useState('')
  const [type, setType] = React.useState<MarkdownDataViewColumnType>('text')

  if (!props.canMutate || !props.onAddColumn) return null

  return <DetailsMenu
    ariaLabel={props.ariaLabel}
    triggerElement="button"
    onSummaryClick={(_, menu) => menu.toggle()}
    summaryClassName={`agentic-toolbar-item ${props.summaryClassName}`}
    summary={props.summaryContent ?? <Plus className="agentic-icon" aria-hidden="true" />}
    portal
    portalPlacement="bottom-end"
    menu={({ close }) => (
      <dialog open aria-label="New column" className="agentic-menu static m-0 w-full max-w-none">
        <form className="grid min-w-40 gap-2 p-2" onSubmit={event => {
          event.preventDefault()
          props.onAddColumn?.({ name: name.trim() || `Column ${props.nextColumnNumber}`, columnType: type })
          setName('')
          setType('text')
          close()
        }}>
          <strong>New column</strong>
          <label htmlFor={nameId}>Name</label>
          <input id={nameId} className="agentic-form-control" value={name}
            onChange={event => setName(event.target.value)} placeholder={`Column ${props.nextColumnNumber}`} />
          <SemanticSelect aria-label="Select column type" value={type} onValueChange={value => {
            const option = MARKDOWN_DATA_VIEW_COLUMN_TYPE_OPTIONS.find(entry => entry.key === value)
            if (option) setType(option.key)
          }}>
            {MARKDOWN_DATA_VIEW_COLUMN_TYPE_OPTIONS.map(option =>
              <option key={option.key} value={option.key} disabled={!isColumnTypeEditable(option.key)}>{option.label}</option>
            )}
          </SemanticSelect>
          <button type="submit" className="agentic-toolbar-item">Add</button>
        </form>
      </dialog>
    )}
  />
}
