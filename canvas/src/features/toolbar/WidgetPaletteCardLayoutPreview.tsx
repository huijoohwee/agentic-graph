import { WidgetCardPreview } from 'agentic-design-system/react/widget-card'

import type { WidgetPaletteLayoutVariant } from '@/features/toolbar/widgetPaletteLayoutVariants'

/** Name one palette entry. The Design System draws its layout with the parts of the real card. */
export function WidgetPaletteCardLayoutPreview({ variant }: { variant: Pick<WidgetPaletteLayoutVariant, 'id' | 'label' | 'aspectRatio' | 'layout'> }) {
  return (
    <WidgetCardPreview
      layout={variant.layout}
      title={variant.label}
      aspectRatio={variant.aspectRatio}
      cardProps={{ 'data-kg-widget-palette-layout': variant.id }}
      previewProps={{
        'aria-label': `${variant.label} ${variant.aspectRatio} layout`,
        'data-kg-widget-palette-aspect-ratio': variant.aspectRatio,
      }}
    />
  )
}
