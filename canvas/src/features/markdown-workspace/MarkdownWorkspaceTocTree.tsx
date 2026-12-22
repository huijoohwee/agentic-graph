import React from 'react'
import { TreeScope } from 'agentic-design-system/react/tree'
import type { TocItem } from '@/features/markdown/ui/markdownSectionUtils'
import type { MarkdownTocDropPosition } from '@/features/markdown/ui/useMarkdownTocDragAndDrop'
import { MarkdownWorkspaceTocTreeItem } from './MarkdownWorkspaceTocTreeItem'

type MarkdownWorkspaceTocTreeProps = {
  items: TocItem[]
  collapsedIds: ReadonlySet<string>
  activeItemId: string
  headingNumbersById: ReadonlyMap<string, string>
  baseDepth: number
  onToggleExpanded: (id: string) => void
  onSelect: (id: string) => void
  onReorder: (sourceId: string, targetId: string, position: MarkdownTocDropPosition) => void
}

export function MarkdownWorkspaceTocTree(props: MarkdownWorkspaceTocTreeProps) {
  const {
    items,
    collapsedIds,
    activeItemId,
    headingNumbersById,
    baseDepth,
    onToggleExpanded,
    onSelect,
    onReorder,
  } = props

  const renderNode = React.useCallback(
    (item: TocItem): React.ReactNode => {
      const isCollapsed = collapsedIds.has(item.id)
      const isExpanded = !isCollapsed
      const hasChildren = item.children.length > 0
      const headingNumber = headingNumbersById.get(item.id) || ''

      return (
        <li key={item.id} className="list-none">
          <MarkdownWorkspaceTocTreeItem
            item={item}
            headingNumber={headingNumber}
            isExpanded={isExpanded}
            isActive={!!activeItemId && activeItemId === item.id}
            onToggleExpanded={onToggleExpanded}
            onSelect={onSelect}
            onSelectAncestor={onSelect}
            onReorder={onReorder}
          />
          {hasChildren && isExpanded ? (
            <ul className="list-none m-0 p-0">{item.children.map(child => renderNode(child))}</ul>
          ) : null}
        </li>
      )
    },
    [
      activeItemId,
      collapsedIds,
      headingNumbersById,
      onReorder,
      onSelect,
      onToggleExpanded,
    ],
  )

  const rows = React.useMemo(() => {
    const result: { key: string; depth: number }[] = []
    const visit = (item: TocItem) => {
      const depth = Number.isFinite(item.depth) ? Math.max(0, Math.min(6, Math.max(1, item.depth)) - baseDepth) : 0
      result.push({ key: item.id, depth })
      if (!collapsedIds.has(item.id)) item.children.forEach(visit)
    }
    items.forEach(visit)
    return result
  }, [items, baseDepth, collapsedIds])
  return <TreeScope rows={rows} selectedKey={activeItemId}>{items.map(item => renderNode(item))}</TreeScope>
}
