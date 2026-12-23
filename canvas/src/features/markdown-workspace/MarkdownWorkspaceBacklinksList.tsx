import React from 'react'
import { TreeRow, TreeScope } from 'agentic-design-system/react/tree'
import type { WorkspaceBacklink, WorkspacePath } from '@/features/workspace-fs/types'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import {
  UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_EMPTY_STATE_CLASSNAME,
  UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_LIST_CLASSNAME,
} from '@/lib/ui/responsiveElementClasses'
import { MarkdownWorkspaceBacklinkRow } from './MarkdownWorkspaceBacklinkRow'

type MarkdownWorkspaceBacklinksListProps = {
  activePath: WorkspacePath | null
  backlinks: WorkspaceBacklink[]
  panelTextClass: string
  onOpenBacklink: (args: { path: WorkspacePath; line: number }) => void
}

export function MarkdownWorkspaceBacklinksList(props: MarkdownWorkspaceBacklinksListProps) {
  const { activePath, backlinks, panelTextClass, onOpenBacklink } = props

  if (activePath && backlinks.length === 0) {
    return <p className={`${UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_EMPTY_STATE_CLASSNAME} px-2 py-1 ${panelTextClass} ${UI_THEME_TOKENS.text.secondary}`}>No backlinks.</p>
  }

  const rows = backlinks.slice(0, 50).map((backlink, index) => ({
    backlink, key: `${backlink.fromPath}:${backlink.line}:${index}`, depth: 0,
  }))
  return (
    <nav className={UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_LIST_CLASSNAME} aria-label="Backlinks">
      <TreeScope rows={rows}>
        <ul className="agentic-tree" aria-label="Backlinks list">
          {rows.map(({ backlink, key }) => (
            <li key={key}>
              <TreeRow rowKey={key} label={`Backlink from ${backlink.fromPath}`}>
                <MarkdownWorkspaceBacklinkRow backlink={backlink} onOpenBacklink={onOpenBacklink} />
              </TreeRow>
            </li>
          ))}
        </ul>
      </TreeScope>
    </nav>
  )
}
