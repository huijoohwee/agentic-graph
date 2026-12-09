import { panelHeadingFontSizePx } from 'agentic-design-system/sections'
import { UI_TEXT_SCALE } from 'grph-shared/ui/typography'

export const getMarkdownHeadingFontSizePx = (args: { depth: number; presentation: boolean }): number => {
  return panelHeadingFontSizePx(args.depth, args.presentation) || UI_TEXT_SCALE.base.size
}

export const getMarkdownBodyFontSizePx = (args: { presentation: boolean }): number => {
  return args.presentation ? UI_TEXT_SCALE.lg.size : UI_TEXT_SCALE.sm.size
}
