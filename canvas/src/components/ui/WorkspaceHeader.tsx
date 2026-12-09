import React from 'react'
import { bindStickyCollectionToolbar } from 'agentic-design-system/collection-layout'
import { uiToolbarRowScrollJustifyBetweenClassName } from '@/features/toolbar/ui/toolbarStyles'
import { UI_RESPONSIVE_WORKSPACE_HEADER_ROW_CLASSNAME } from '@/lib/ui/responsiveElementClasses'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'

export type WorkspaceHeaderBorder = 'border' | 'divider'

export function WorkspaceHeader(props: {
  ariaLabel: string
  border?: WorkspaceHeaderBorder
  className?: string
  stickyCollectionToolbar?: boolean
  children: React.ReactNode
}) {
  const borderClass = props.border === 'border' ? UI_THEME_TOKENS.panel.border : UI_THEME_TOKENS.panel.divider
  const ref = React.useRef<HTMLElement>(null)
  React.useLayoutEffect(() => props.stickyCollectionToolbar && ref.current
    ? bindStickyCollectionToolbar(ref.current) : undefined, [props.stickyCollectionToolbar])
  return (
    <header ref={ref} data-agentic-collection-toolbar={props.stickyCollectionToolbar || undefined}
      data-agentic-sticky={props.stickyCollectionToolbar || undefined}
      className={['min-w-0 max-w-full shrink-0 overflow-hidden border-b', borderClass,
        props.stickyCollectionToolbar ? 'agentic-sticky-header' : UI_THEME_TOKENS.panel.bg,
        props.className || ''].join(' ').trim()} aria-label={props.ariaLabel}>
      {props.children}
    </header>
  )
}

export function WorkspaceHeaderRow(props: { ariaLabel?: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={[UI_RESPONSIVE_WORKSPACE_HEADER_ROW_CLASSNAME, uiToolbarRowScrollJustifyBetweenClassName, 'gap-1', props.className || ''].join(' ').trim()} aria-label={props.ariaLabel}>
      {props.children}
    </section>
  )
}
