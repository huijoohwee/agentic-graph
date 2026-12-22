import React from 'react'
import { TreeRow, TreeDisclosure, TreeFileButton, TreeLabel } from 'agentic-design-system/react/tree'
import { Trash2 } from 'lucide-react'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import type { VisibleMarkdownSourceFileTreeNode } from './markdownSourceFileTree'

export type MarkdownSourceFilesTreeRowProps = {
  node: VisibleMarkdownSourceFileTreeNode
  expanded: boolean
  isSelectedFolder: boolean
  dragOverSourceFileId: string | null
  iconClassName: string
  canWrite: boolean
  onSelectFolder: (path: string) => void
  onSelectFile: (args: { fileId: string; path: string }) => void
  onSelectAncestor?: (key: string) => void
  onDeleteFile?: (path: string) => void | Promise<void>
  onDragStart: React.DragEventHandler<HTMLButtonElement>
  onDragOver: React.DragEventHandler<HTMLButtonElement>
  onDrop: React.DragEventHandler<HTMLButtonElement>
  onDragEnd: React.DragEventHandler<HTMLButtonElement>
  onDragLeave: React.DragEventHandler<HTMLButtonElement>
}

export function MarkdownSourceFilesTreeRow(props: MarkdownSourceFilesTreeRowProps) {
  const { node, expanded, isSelectedFolder, dragOverSourceFileId, canWrite, onSelectFolder, onSelectFile,
    onSelectAncestor, onDeleteFile, onDragStart, onDragOver, onDrop, onDragEnd, onDragLeave } = props
  const folder = node.kind === 'folder'
  const selected = folder ? isSelectedFolder : !!node.active
  const select = () => {
    if (folder) onSelectFolder(node.path)
    else if (node.fileId) onSelectFile({ fileId: node.fileId, path: node.path })
  }
  const versions = Math.max(0, Math.floor(node.versionCount || 0))
  return <li role="none">
    <TreeRow rowKey={node.key} label={node.label} onSelectAncestor={onSelectAncestor}>
      {folder
        ? <TreeDisclosure name={node.label} expanded={expanded} onToggle={select} />
        : <TreeFileButton name={node.label} selected={selected} onSelect={select} />}
      <TreeLabel role="treeitem" aria-selected={selected} aria-expanded={folder ? expanded : undefined}
        title={node.path} onClick={select} draggable={!folder}
        data-drag-over={!folder && dragOverSourceFileId === node.fileId || undefined}
        onDragStart={onDragStart} onDragOver={onDragOver} onDrop={onDrop}
        onDragEnd={onDragEnd} onDragLeave={onDragLeave}>
        <span className="min-w-0 flex-1 truncate">{node.label}</span>
        {versions > 0 && <span data-kg-source-file-version-count={versions} title={`${versions} document versions`}>v{versions}</span>}
      </TreeLabel>
      {!folder && canWrite && node.fileId && onDeleteFile && <button type="button" aria-label="Delete file" title="Delete file"
        className={`inline-flex items-center rounded ${UI_THEME_TOKENS.button.text} ${UI_THEME_TOKENS.button.hoverBg}`}
        onClick={() => { if (window.confirm(`Delete ${node.path}?`)) void onDeleteFile(node.path) }}>
        <Trash2 className={props.iconClassName} aria-hidden="true" />
      </button>}
    </TreeRow>
  </li>
}
