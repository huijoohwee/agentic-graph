import React from 'react'
import { FloatingPanelShell, type FloatingPanelShellProps } from 'agentic-design-system/react/panels'

type MainPanelLayoutStyle = NonNullable<FloatingPanelShellProps['panelStyle']>

export default function MainPanelContainer({
  children,
  style,
  ariaLabel,
  minimized = false,
  onHeaderClick,
  onHeaderDoubleClick,
  onHeaderPointerDown,
  header,
}: {
  children: React.ReactNode
  style?: MainPanelLayoutStyle
  ariaLabel: string
  minimized?: boolean
  onHeaderClick?: FloatingPanelShellProps['onHeaderClick']
  onHeaderDoubleClick?: FloatingPanelShellProps['onHeaderDoubleClick']
  onHeaderPointerDown?: FloatingPanelShellProps['onHeaderPointerDown']
  header: React.ReactNode
}) {
  return (
    <FloatingPanelShell
      panelKind="main"
      ariaLabel={ariaLabel}
      selectionTarget="graph-main-panel"
      minimized={minimized}
      panelStyle={style}
      onHeaderClick={onHeaderClick}
      onHeaderDoubleClick={onHeaderDoubleClick}
      onHeaderPointerDown={onHeaderPointerDown}
      header={header}
    >
      {children}
    </FloatingPanelShell>
  )
}
