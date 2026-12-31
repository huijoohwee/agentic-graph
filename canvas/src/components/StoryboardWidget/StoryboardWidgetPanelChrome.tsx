import React from 'react'
import { CheckCircle, ChevronDown, ChevronUp, Maximize2, Minimize2 } from 'lucide-react'
import { WIDGET_CARD_CLASSES, WidgetCardHeader } from 'agentic-design-system/react/widget-card'

import IconButton from '@/components/IconButton'
import { PinToggleIconButton } from '@/components/PinToggleIconButton'
import { shouldStoryboardWidgetHeaderYieldToInteractiveTarget } from '@/components/StoryboardWidget/storyboardWidgetHeaderInteractiveTarget'
import { useToolbarIconClass } from '@/hooks/useToolbarIconClass'
import { UI_COPY, UI_LABELS } from '@/lib/config'
import { UI_ICON_DEFAULTS, UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { cn } from '@/lib/utils'

export const STORYBOARD_WIDGET_PANEL_TITLE_CLASS_NAME = WIDGET_CARD_CLASSES.title

/** The app's buttons, labels and drag rules for the shared card header. The Design System draws the header. */
export function StoryboardWidgetPanelChromeHeader(props: {
  active: boolean
  title: React.ReactNode
  titleContent?: React.ReactNode
  minimized?: boolean
  hideFields?: boolean
  showFieldToggle?: boolean
  showPinToggle?: boolean
  showValidate?: boolean
  showMinimizeToggle?: boolean
  actionsAriaLabel?: string
  pinned?: boolean
  dragHandle?: boolean
  onHeaderPointerDown?: (event: React.PointerEvent<HTMLElement>) => void
  onHeaderMouseDown?: (event: React.MouseEvent<HTMLElement>) => void
  onValidate?: () => void
  onToggleHideFields?: () => void
  onToggleMinimized?: () => void
  onTogglePinned?: (event: React.MouseEvent) => void
  onPinnedPointerDown?: (event: React.PointerEvent) => void
}) {
  const {
    active,
    title,
    titleContent,
    minimized = false,
    hideFields = false,
    showFieldToggle = true,
    showPinToggle = true,
    showValidate = true,
    showMinimizeToggle = true,
    actionsAriaLabel,
    pinned = false,
    dragHandle = true,
    onHeaderPointerDown,
    onHeaderMouseDown,
    onValidate,
    onToggleHideFields,
    onToggleMinimized,
    onTogglePinned,
    onPinnedPointerDown,
  } = props
  const iconClassName = useToolbarIconClass()
  const hasValidateAction = showValidate && typeof onValidate === 'function'
  const hasFieldToggleAction = showFieldToggle && typeof onToggleHideFields === 'function'
  const hasMinimizeAction = showMinimizeToggle && typeof onToggleMinimized === 'function'
  const hasPinAction = showPinToggle && typeof onTogglePinned === 'function'
  const hasHeaderActions = hasValidateAction || hasFieldToggleAction || hasMinimizeAction || hasPinAction
  const stopHeaderControlPointerDown = React.useCallback((event: React.PointerEvent) => {
    try {
      event.stopPropagation()
    } catch {
      void 0
    }
  }, [])
  const handleHeaderPointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (shouldStoryboardWidgetHeaderYieldToInteractiveTarget(event.target)) return
    onHeaderPointerDown?.(event)
  }, [onHeaderPointerDown])
  const handleHeaderMouseDown = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (shouldStoryboardWidgetHeaderYieldToInteractiveTarget(event.target)) return
    onHeaderMouseDown?.(event)
  }, [onHeaderMouseDown])

  return (
    <WidgetCardHeader
      title={titleContent || (typeof title === 'string' ? title : <h3 className={STORYBOARD_WIDGET_PANEL_TITLE_CLASS_NAME}>{title}</h3>)}
      aria-label="Node editor header"
      dragHandle={dragHandle}
      data-kg-flow-node-drag-handle={dragHandle ? 'true' : undefined}
      data-kg-canvas-overlay-drag-handle={dragHandle ? 'true' : undefined}
      data-kg-rich-media-storyboard-widget-header="1"
      onPointerDown={handleHeaderPointerDown}
      onMouseDown={handleHeaderMouseDown}
      actionsLabel={actionsAriaLabel || UI_LABELS.flowWidget}
      actions={hasHeaderActions ? (
        <>
          {hasValidateAction ? <IconButton
            title={UI_LABELS.flowWidgetValidate}
            tooltipContent={UI_LABELS.flowWidgetValidate}
            showTooltip
            disabled={!active}
            onPointerDown={stopHeaderControlPointerDown}
            onClick={onValidate}
            className="App-toolbar__btn"
          >
            <CheckCircle className={iconClassName} aria-hidden={true} />
          </IconButton> : null}

          {hasFieldToggleAction ? (
            <IconButton
              title={hideFields ? UI_LABELS.showFields : UI_LABELS.hideFields}
              tooltipContent={hideFields ? UI_COPY.flowWidgetShowFields : UI_COPY.flowWidgetHideFields}
              showTooltip
              disabled={!active}
              onPointerDown={stopHeaderControlPointerDown}
              onClick={onToggleHideFields}
              className={cn('App-toolbar__btn', hideFields ? UI_THEME_TOKENS.icon.active : '')}
            >
              {hideFields ? <ChevronDown className={iconClassName} aria-hidden={true} /> : <ChevronUp className={iconClassName} aria-hidden={true} />}
            </IconButton>
          ) : null}

          {hasMinimizeAction ? <IconButton
            title={minimized ? UI_LABELS.restorePanel : UI_LABELS.minimizePanel}
            tooltipContent={minimized ? UI_COPY.flowWidgetRestore : UI_COPY.flowWidgetMinimize}
            showTooltip
            disabled={!active}
            onPointerDown={stopHeaderControlPointerDown}
            onClick={onToggleMinimized}
            className="App-toolbar__btn"
          >
            {minimized ? <Maximize2 className={iconClassName} aria-hidden={true} /> : <Minimize2 className={iconClassName} aria-hidden={true} />}
          </IconButton> : null}

          {hasPinAction ? (
            <PinToggleIconButton
              title={pinned ? UI_LABELS.unpinPanel : UI_LABELS.pinPanel}
              tooltipContent={pinned ? UI_COPY.flowWidgetUnpin : UI_COPY.flowWidgetPin}
              pinned={pinned}
              showTooltip
              disabled={!active}
              onPointerDown={onPinnedPointerDown}
              onClick={onTogglePinned}
              iconClassName={iconClassName}
              activeIconClassName={UI_THEME_TOKENS.icon.active}
              strokeWidth={UI_ICON_DEFAULTS.strokeWidth}
            />
          ) : null}
        </>
      ) : null}
    />
  )
}
