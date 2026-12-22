import React from 'react'
import { TreeLabel } from 'agentic-design-system/react/tree'

type MarkdownFileTreeRowButtonProps = {
  ariaLabel: string
  title?: string
  isActive: boolean
  ariaExpanded?: boolean
  onClick: React.MouseEventHandler<HTMLButtonElement>
  onContextMenu: (event: React.MouseEvent<HTMLButtonElement> | React.KeyboardEvent<HTMLButtonElement>) => void
  children: React.ReactNode
}

export function MarkdownFileTreeRowButton(props: MarkdownFileTreeRowButtonProps) {
  const { ariaLabel, title, isActive, ariaExpanded, onClick, onContextMenu, children } = props
  const rowRef = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    if (isActive) rowRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [isActive])

  return (
    <TreeLabel
      ref={rowRef}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onKeyDown={event => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) onContextMenu(event)
      }}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      aria-current={isActive ? 'page' : undefined}
      title={title || ariaLabel}
    >
      {children}
    </TreeLabel>
  )
}
