import React from 'react'
import { TreeScope } from 'agentic-design-system/react/tree'
import { UI_COPY } from '@/lib/config'
import type { VisibleMarkdownSourceFileTreeNode } from './markdownSourceFileTree'
import { MarkdownSourceFilesTreeRow, type MarkdownSourceFilesTreeRowProps } from './MarkdownSourceFilesTreeRow'

export function MarkdownSourceFilesTree(props: {
  visible: ReadonlyArray<VisibleMarkdownSourceFileTreeNode>
  onSelectAncestor: (path: string) => void
  buildRowProps: (node: VisibleMarkdownSourceFileTreeNode) => MarkdownSourceFilesTreeRowProps
}) {
  const { visible, buildRowProps, onSelectAncestor } = props
  const rowProps = visible.map(buildRowProps)
  const rows = visible.map(node => ({ key: node.key, depth: node.depth - 1 }))
  const selected = rowProps.find(row => row.node.active) || rowProps.find(row => row.isSelectedFolder)
  const selectAncestor = (key: string) => onSelectAncestor(key.slice('folder:'.length))
  return (
    <nav aria-label="Source Files tree" className="min-h-0">
      <ul className="flex flex-col" role="tree" aria-label={UI_COPY.markdownPreviewSourceFilesLabel}>
        <TreeScope rows={rows} selectedKey={selected?.node.key}>
          {rowProps.map(row => <MarkdownSourceFilesTreeRow key={row.node.key} {...row} onSelectAncestor={selectAncestor} />)}
        </TreeScope>
      </ul>
    </nav>
  )
}
