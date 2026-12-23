import React from 'react'
import { Link2 } from 'lucide-react'
import { TreeFileButton, TreeLabel } from 'agentic-design-system/react/tree'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import type { WorkspaceBacklink, WorkspacePath } from '@/features/workspace-fs/types'

type MarkdownWorkspaceBacklinkRowProps = {
  backlink: WorkspaceBacklink
  onOpenBacklink: (args: { path: WorkspacePath; line: number }) => void
}

export function MarkdownWorkspaceBacklinkRow(props: MarkdownWorkspaceBacklinkRowProps) {
  const { backlink, onOpenBacklink } = props

  return (
    <>
      <TreeFileButton name={backlink.fromPath} selected={false} title={`Open backlink at line ${backlink.line}`}
        icon={<Link2 className="agentic-icon" aria-hidden="true" />}
        onSelect={() => onOpenBacklink({ path: backlink.fromPath, line: backlink.line })} />
      <TreeLabel
        onClick={() => onOpenBacklink({ path: backlink.fromPath, line: backlink.line })}
        aria-label={`Backlink from ${backlink.fromPath}`}
      >
        <span className="min-w-0">
          <span className="block truncate">{backlink.fromPath}</span>
          <span className={`block truncate ${UI_THEME_TOKENS.text.secondary}`}>
            L{backlink.line}: {backlink.lineText}
          </span>
        </span>
      </TreeLabel>
    </>
  )
}
