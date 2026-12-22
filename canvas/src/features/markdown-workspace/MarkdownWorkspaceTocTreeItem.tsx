import React from 'react'
import type { TocItem } from '@/features/markdown/ui/markdownSectionUtils'
import { useMarkdownTocDragAndDrop, type MarkdownTocDropPosition } from '@/features/markdown/ui/useMarkdownTocDragAndDrop'
import { MarkdownTocTreeRow } from './MarkdownTocTreeRow'
import { TreeRow } from 'agentic-design-system/react/tree'

type MarkdownWorkspaceTocTreeItemProps = {
  item: TocItem
  headingNumber: string
  isExpanded: boolean
  isActive: boolean
  onToggleExpanded: (id: string) => void
  onSelect: (id: string) => void
  onSelectAncestor: (id: string) => void
  onReorder: (sourceId: string, targetId: string, position: MarkdownTocDropPosition) => void
}

export function MarkdownWorkspaceTocTreeItem(props: MarkdownWorkspaceTocTreeItemProps) {
  const {
    item,
    headingNumber,
    isExpanded,
    isActive,
    onToggleExpanded,
    onSelect,
    onSelectAncestor,
    onReorder,
  } = props
  const { dragState, handleDragStart, handleDragEnd, handleDragOver, handleDragLeave, handleDrop } =
    useMarkdownTocDragAndDrop({
      itemId: item.id,
      onReorder,
    })

  const hasChildren = item.children.length > 0

  return (
    <TreeRow rowKey={item.id} label={hasChildren ? `Heading ${item.text}` : `Heading leaf ${item.text}`}
      onSelectAncestor={onSelectAncestor} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
      <MarkdownTocTreeRow
        itemId={item.id}
        text={item.text}
        headingNumber={headingNumber}
        hasChildren={hasChildren}
        isExpanded={isExpanded}
        isActive={isActive}
        dragState={dragState}
        onClick={() => {
          onSelect(item.id)
          if (hasChildren) onToggleExpanded(item.id)
        }}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      />
    </TreeRow>
  )
}
