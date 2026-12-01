import type React from 'react'
import { uiSelectedRowStateClassName } from 'grph-shared/ui/selectedRowClasses'

/** The native hierarchy guides shared by run spans and program blocks. */
export function HierarchyGuides(props: {
  depth: number; visibleDepths: readonly number[]; index: number
  hasChildren: boolean; expanded?: boolean; origin?: number; step?: number; span?: boolean; maxDepth?: number
}) {
  const guides = Math.min(props.depth, props.maxDepth ?? 8)
  const origin = props.origin ?? 62, step = props.step ?? 24
  return <>
    {Array.from({ length: guides }, (_, level) => {
      const last = props.visibleDepths.slice(props.index + 1).find(depth => depth <= level + 1) !== level + 1
      const branch = level === guides - 1
      return <span key={level} aria-hidden="true" data-hierarchy-guide="" {...(props.span ? { 'data-span-guide': '' } : {})}
        className="pointer-events-none absolute top-0 border-l"
        style={{ left: origin + level * step, height: branch && last ? '50%' : '100%', borderColor: '#a8a29e', opacity: branch || !last ? 1 : 0 }}>
        {branch && <span className="absolute left-0 w-3 border-b" style={{ top: last ? '100%' : '50%', borderColor: '#a8a29e' }} />}
      </span>
    })}
    {props.hasChildren && props.expanded && <span aria-hidden="true" className="pointer-events-none absolute bottom-0 h-1/2 border-l"
      style={{ left: origin + guides * step, borderColor: '#a8a29e' }} />}
  </>
}

/** Shared, data-neutral hierarchy row for run spans and program statements. */
export function HierarchyTreeRow(props: {
  depth: number
  visibleDepths: readonly number[]
  index: number
  selected: boolean
  focused: boolean
  expanded?: boolean
  hasChildren: boolean
  label: string
  description?: string
  gridTemplateColumns?: string
  variant?: 'span' | 'program'
  onClick: () => void
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>
  primary: React.ReactNode
  columns?: React.ReactNode
}) {
  const guides = Math.min(props.depth, 8)
  const span = props.variant !== 'program'
  return <div role="treeitem" tabIndex={props.focused ? 0 : -1}
    aria-label={props.label} aria-description={props.description}
    aria-selected={props.selected} aria-level={props.depth + 1}
    aria-expanded={props.hasChildren ? props.expanded : undefined}
    onClick={props.onClick} onKeyDown={props.onKeyDown}
    className={`relative grid w-full min-w-0 cursor-pointer items-center gap-3 border border-transparent px-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${span ? 'h-[60px] py-3' : 'min-h-14 py-2'} ${span && props.selected ? 'agentic-selection-outline' : ''} ${uiSelectedRowStateClassName(props.selected)}`}
    style={{ gridTemplateColumns: props.gridTemplateColumns || 'minmax(0, 1fr)' }}>
    <HierarchyGuides depth={props.depth} visibleDepths={props.visibleDepths} index={props.index}
      hasChildren={props.hasChildren} expanded={props.expanded} span={span} />
    <span className="relative flex min-w-0 items-center gap-3" style={{ paddingLeft: guides * 24 }}>{props.primary}</span>
    {props.columns}
  </div>
}
