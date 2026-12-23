import React from 'react'
import 'agentic-design-system/toolbar.css'
import { TreeSectionHeader } from 'agentic-design-system/react/tree'
import {
  UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_BODY_CLASSNAME,
  UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_CLASSNAME,
  UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_SCROLL_PRIMARY_CLASSNAME,
  UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_SCROLL_SECONDARY_CLASSNAME,
} from '@/lib/ui/responsiveElementClasses'

export type MarkdownExplorerSectionScrollMode = 'auto' | 'primary' | 'secondary'

export function MarkdownExplorerSection(props: {
  title: string
  collapsed: boolean
  setCollapsed: (next: boolean) => void
  sectionRef?: React.Ref<HTMLElement>
  sectionStyle?: React.CSSProperties
  scrollMode?: MarkdownExplorerSectionScrollMode
  resizeAfter?: boolean
  right?: React.ReactNode
  children: React.ReactNode
}) {
  const { title, collapsed, setCollapsed, sectionRef, sectionStyle, scrollMode = 'auto', right, children } = props
  const sectionScrollClassName = collapsed
    ? ''
    : scrollMode === 'primary'
      ? UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_SCROLL_PRIMARY_CLASSNAME
      : scrollMode === 'secondary'
        ? UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_SCROLL_SECONDARY_CLASSNAME
        : ''

  return (
    <section
      ref={sectionRef}
      className={`${UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_CLASSNAME} ${sectionScrollClassName}`}
      style={sectionStyle}
      aria-label={title}
    >
      <TreeSectionHeader title={title} expanded={!collapsed} onToggle={() => setCollapsed(!collapsed)} actions={right} />
      {!collapsed ? (
        <section className={`${UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_SECTION_BODY_CLASSNAME} pb-1`} aria-label={`${title} content`}>
          {children}
        </section>
      ) : null}
    </section>
  )
}
