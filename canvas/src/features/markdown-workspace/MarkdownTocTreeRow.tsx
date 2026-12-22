import React from 'react'
import { DesignIcon, TreeDisclosure, TreeSlot, TreeLabel } from 'agentic-design-system/react/tree'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { MarkdownTocDropMarkers, MarkdownTocReorderHandle } from '@/features/markdown/ui/MarkdownTocChrome'
import { readMarkdownSigilDisplayText } from '@/lib/markdown/markdownSigil'
import { UI_RESPONSIVE_COMPACT_GLYPH_CLASSNAME } from '@/lib/ui/responsiveElementClasses'
import { renderMarkdownSigilInlineText } from '@/lib/ui/MarkdownSigilText'

type MarkdownTocTreeRowProps = {
  itemId: string
  text: string
  headingNumber: string
  hasChildren: boolean
  isExpanded: boolean
  isActive: boolean
  dragState: 'none' | 'top' | 'bottom'
  onClick: () => void
  onDragStart: React.DragEventHandler<HTMLButtonElement>
  onDragEnd: React.DragEventHandler<HTMLButtonElement>
}

export function MarkdownTocTreeRow(props: MarkdownTocTreeRowProps) {
  const {
    itemId,
    text,
    headingNumber,
    hasChildren,
    isExpanded,
    isActive,
    dragState,
    onClick,
    onDragStart,
    onDragEnd,
  } = props
  const displayText = readMarkdownSigilDisplayText(text)

  return (
    <>
      <MarkdownTocDropMarkers dragState={dragState} />

      {hasChildren
        ? <TreeDisclosure name={displayText} kind="heading" expanded={isExpanded} onToggle={onClick} />
        : <TreeSlot><DesignIcon name="FileText" /></TreeSlot>}

      <TreeLabel
        data-toc-id={itemId}
        aria-current={isActive ? 'page' : undefined}
        onClick={onClick}
        aria-label={`Heading ${displayText}`}
        title={displayText}
      >
        <span className={`shrink-0 tabular-nums ${UI_THEME_TOKENS.text.secondary}`}>{headingNumber}</span>
        <span className="truncate">{renderMarkdownSigilInlineText(text)}</span>
      </TreeLabel>

      <MarkdownTocReorderHandle
        ariaLabel="Reorder heading"
        title="Reorder heading"
        className={`opacity-100 cursor-grab active:cursor-grabbing w-4 h-4 shrink-0 flex items-center justify-center rounded ${UI_THEME_TOKENS.text.tertiary} ${UI_THEME_TOKENS.button.hoverText}`}
        iconClassName={UI_RESPONSIVE_COMPACT_GLYPH_CLASSNAME}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      />
    </>
  )
}
