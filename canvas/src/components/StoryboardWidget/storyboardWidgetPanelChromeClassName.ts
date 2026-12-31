import { WIDGET_CARD_CLASSES } from 'agentic-design-system/widget-card'
import { cn } from '@/lib/utils'

export const WIDGET_SELECTION_SURFACE_CLASS_NAME = 'kg-widget-selection-surface'

/** The Design System draws the card. The app adds only its position, selection state and text size. */
export const getStoryboardWidgetPanelChromeClassName = (panelTextClass?: string): string => cn(
  'relative',
  WIDGET_CARD_CLASSES.root,
  WIDGET_SELECTION_SURFACE_CLASS_NAME,
  panelTextClass || '',
)

export const getStoryboardWidgetPanelSelectionChromeClassName = (selected: boolean): string => (
  selected ? 'agentic-selection-outline' : ''
)

export const getStoryboardWidgetPanelSurfaceChromeClassName = (args: {
  className?: string
  panelTextClass?: string
  selected: boolean
}): string => [
  cn(getStoryboardWidgetPanelChromeClassName(args.panelTextClass), args.className || ''),
  getStoryboardWidgetPanelSelectionChromeClassName(args.selected),
].filter(Boolean).join(' ')
