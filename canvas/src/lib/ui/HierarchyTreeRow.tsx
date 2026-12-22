import type React from 'react'
import { TreeRow } from 'agentic-design-system/react/tree'
import { uiSelectedRowStateClassName } from 'grph-shared/ui/selectedRowClasses'

/** Span and program data share the design-system hierarchy geometry. */
export function HierarchyTreeRow(props: {
  rowKey: string; depth: number; selected: boolean; focused: boolean; expanded?: boolean; hasChildren: boolean
  label: string; description?: string; gridTemplateColumns?: string
  onSelectAncestor: (key: string) => void
  onClick: () => void
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>
  primary: React.ReactNode; columns?: React.ReactNode
}) {
  const indent = 'calc(var(--agentic-tree-depth, 0) * var(--agentic-tree-indent))'
  return <TreeRow rowKey={props.rowKey} label={props.label} onSelectAncestor={props.onSelectAncestor}>
    <div role="treeitem" tabIndex={props.focused ? 0 : -1}
      aria-label={props.label} aria-description={props.description}
      aria-selected={props.selected} aria-level={props.depth + 1}
      aria-expanded={props.hasChildren ? props.expanded : undefined}
      onClick={event => { if (!(event.target as Element).closest('button')) props.onClick() }}
      onKeyDown={event => { if (event.target === event.currentTarget) props.onKeyDown(event) }}
      className={`grid w-full min-w-0 cursor-pointer items-center gap-3 border border-transparent px-3 text-left h-[60px] py-3 ${props.selected ? 'agentic-selection-outline' : ''} ${uiSelectedRowStateClassName(props.selected)}`}
      style={{ gridTemplateColumns: props.gridTemplateColumns || 'minmax(0, 1fr)',
        ...(props.gridTemplateColumns ? { width: `calc(100% + ${indent})`, marginInlineStart: `calc(-1 * ${indent})` } : {}) }}>
      <span className="flex min-w-0 items-center gap-3" style={props.gridTemplateColumns ? { paddingInlineStart: indent } : undefined}>{props.primary}</span>
      {props.columns}
    </div>
  </TreeRow>
}
