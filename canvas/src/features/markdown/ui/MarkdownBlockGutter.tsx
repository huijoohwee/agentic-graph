import React from 'react'
import { GripVertical, Plus } from 'lucide-react'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { UI_RESPONSIVE_CONTENT_START_PADDING_CLASSNAME } from '@/lib/ui/responsiveElementClasses'

export const MARKDOWN_BLOCK_GUTTER_PADDING_LEFT_CLASS = UI_RESPONSIVE_CONTENT_START_PADDING_CLASSNAME
export const MARKDOWN_BLOCK_GUTTER_PADDING_RIGHT_CLASS = 'pr-2'
export const MARKDOWN_BLOCK_GUTTER_CONTROLS_INLINE_START_CLASS = 'end-[calc(100%_-_var(--kg-content-start-offset-left,44px))]'
export const MARKDOWN_BLOCK_GUTTER_CONTROLS_LIST_ROW_ALIGNMENT_CLASS = ''

export const LINE_BLOCK_TRANSFER_TYPE = 'application/x-kg-md-lineblock'

export function useMarkdownLineBlockDnD(args: {
  enabled: boolean
  targetStartLine: number
  targetEndLine: number
  onReorder: (
    source: { startLine: number; endLine: number },
    target: { startLine: number; endLine: number },
    position: 'before' | 'after',
  ) => void
}) {
  const { enabled, targetStartLine, targetEndLine, onReorder } = args

  const [dragState, setDragState] = React.useState<'none' | 'top' | 'bottom'>('none')
  const [isDragging, setIsDragging] = React.useState(false)

  const handleDragStart = React.useCallback(
    (e: React.DragEvent) => {
      if (!enabled) return
      setIsDragging(true)
      try {
        e.dataTransfer.setData(
          LINE_BLOCK_TRANSFER_TYPE,
          JSON.stringify({ startLine: targetStartLine, endLine: targetEndLine }),
        )
      } catch {
        void 0
      }
      e.dataTransfer.effectAllowed = 'move'
    },
    [enabled, targetEndLine, targetStartLine],
  )

  const handleDragEnd = React.useCallback(() => {
    setIsDragging(false)
    setDragState('none')
  }, [])

  const handleDragOver = React.useCallback(
    (e: React.DragEvent) => {
      if (!enabled) return
      if (!e.dataTransfer.types.includes(LINE_BLOCK_TRANSFER_TYPE)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      const rect = e.currentTarget.getBoundingClientRect()
      const midY = rect.top + rect.height / 2
      setDragState(e.clientY < midY ? 'top' : 'bottom')
    },
    [enabled],
  )

  const handleDragLeave = React.useCallback((e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setDragState('none')
  }, [])

  const handleDrop = React.useCallback(
    (e: React.DragEvent) => {
      if (!enabled) return
      e.preventDefault()
      e.stopPropagation()
      const raw = e.dataTransfer.getData(LINE_BLOCK_TRANSFER_TYPE)
      setDragState('none')
      if (!raw) return
      let parsed: { startLine?: number; endLine?: number } | null = null
      try {
        parsed = JSON.parse(raw)
      } catch {
        parsed = null
      }
      if (!parsed || !parsed.startLine) return
      const position = dragState === 'bottom' ? 'after' : 'before'
      onReorder(
        { startLine: Number(parsed.startLine), endLine: Number(parsed.endLine || parsed.startLine) },
        { startLine: targetStartLine, endLine: targetEndLine },
        position,
      )
    },
    [dragState, enabled, onReorder, targetEndLine, targetStartLine],
  )

  return {
    dragState,
    isDragging,
    handleDragStart,
    handleDragEnd,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  }
}

const activeReorderReveal = new WeakMap<Document, () => void>()

export function MarkdownBlockGutterControls(props: {
  canInsertLine: boolean
  onInsertLine: () => void
  canReorder: boolean
  retainReorderReveal?: boolean
  onDragStart: (e: React.DragEvent) => void
  onDragEnd: () => void
  iconSizeClass: string
  iconStrokeWidth: number
  labelReorder: string
  labelInsert: string
  containerClassName?: string
  revealClassName?: string
}) {
  const {
    canInsertLine,
    onInsertLine,
    canReorder,
    onDragStart,
    onDragEnd,
    iconSizeClass,
    iconStrokeWidth,
    labelReorder,
    labelInsert,
    containerClassName,
    revealClassName,
  } = props

  const targetId = React.useId().replace(/[^a-z0-9]/gi, '').toLowerCase()
  const gutterRef = React.useRef<HTMLSpanElement>(null)
  const [reorderRevealed, setReorderRevealed] = React.useState(false)
  const retainReorderReveal = canReorder && props.retainReorderReveal
  React.useEffect(() => {
    const gutter = gutterRef.current
    const host = gutter?.parentElement
    if (!retainReorderReveal || !gutter || !host) return
    const doc = gutter.ownerDocument
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') release()
    }
    const deactivate = () => {
      if (activeReorderReveal.get(doc) !== release) return
      activeReorderReveal.delete(doc)
      doc.removeEventListener('keydown', dismiss)
    }
    const release = () => {
      deactivate()
      setReorderRevealed(false)
    }
    const reveal = () => {
      const previous = activeReorderReveal.get(doc)
      if (previous === release) return
      previous?.()
      activeReorderReveal.set(doc, release)
      doc.addEventListener('keydown', dismiss)
      setReorderRevealed(true)
    }
    host.addEventListener('pointerenter', reveal)
    gutter.addEventListener('focusin', reveal)
    return () => {
      host.removeEventListener('pointerenter', reveal)
      gutter.removeEventListener('focusin', reveal)
      release()
    }
  }, [retainReorderReveal])
  if (!canInsertLine && !canReorder) return null
  const revealCls = [
    'opacity-0 transition-opacity group-hover/gutter:opacity-100 group-focus-within/gutter:opacity-100',
    revealClassName || 'group-hover:opacity-100',
  ].join(' ')

  return (
    <span
      ref={gutterRef}
      className={[
        'group/gutter absolute inset-y-0 z-10',
        MARKDOWN_BLOCK_GUTTER_CONTROLS_INLINE_START_CLASS,
        UI_THEME_TOKENS.text.tertiary,
        'flex items-center gap-0.5',
        containerClassName || '',
      ].filter(Boolean).join(' ')}
    >
      {canInsertLine && (
        <button
          type="button"
          className={`agentic-toolbar-item cursor-pointer ${revealCls}`}
          data-icon-only="true"
          data-selection-target={`viewer-add-line-${targetId}`}
          aria-label={labelInsert}
          title={labelInsert}
          onClick={(e: React.MouseEvent) => {
            e.preventDefault()
            e.stopPropagation()
            onInsertLine()
          }}
        >
          <Plus className={iconSizeClass} strokeWidth={iconStrokeWidth} aria-hidden="true" />
        </button>
      )}
      {canReorder && (
        <button
          type="button"
          className={`agentic-toolbar-item cursor-grab active:cursor-grabbing ${retainReorderReveal && reorderRevealed ? '' : revealCls}`}
          data-icon-only="true"
          data-selection-target={`viewer-reorder-line-${targetId}`}
          draggable
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          aria-label={labelReorder}
          title={labelReorder}
        >
          <GripVertical className={iconSizeClass} strokeWidth={iconStrokeWidth} aria-hidden="true" />
        </button>
      )}
    </span>
  )
}

export function MarkdownBlockDropMarkers(props: {
  dragState: 'none' | 'top' | 'bottom'
  withArrow?: boolean
}) {
  const { dragState, withArrow } = props
  if (dragState === 'none') return null
  if (dragState === 'top') {
    return (
      <span
        className={`absolute left-0 right-0 -top-1 h-2 ${UI_THEME_TOKENS.button.activeBg} border-t-2 ${UI_THEME_TOKENS.button.activeBorder} z-10 pointer-events-none`}
      >
        {withArrow ? (
          <span
            className={`absolute left-0 -top-1 w-0 h-0 border-l-4 border-r-4 border-b-4 ${UI_THEME_TOKENS.button.activeBorder} border-l-transparent border-r-transparent`}
          />
        ) : null}
      </span>
    )
  }
  return (
    <span
      className={`absolute left-0 right-0 -bottom-1 h-2 ${UI_THEME_TOKENS.button.activeBg} border-b-2 ${UI_THEME_TOKENS.button.activeBorder} z-10 pointer-events-none`}
    >
      {withArrow ? (
        <span
          className={`absolute left-0 -bottom-1 w-0 h-0 border-l-4 border-r-4 border-t-4 ${UI_THEME_TOKENS.button.activeBorder} border-l-transparent border-r-transparent`}
        />
      ) : null}
    </span>
  )
}
