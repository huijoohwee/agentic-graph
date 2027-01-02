import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { UI_RESPONSIVE_ACTION_ROW_CLASSNAME, UI_RESPONSIVE_DATA_VIEW_FIELD_INPUT_CLASSNAME } from '@/lib/ui/responsiveElementClasses'

export const calendarActionClassName = [UI_RESPONSIVE_ACTION_ROW_CLASSNAME, 'min-h-10 justify-center rounded border px-2 py-1 text-sm',
  UI_THEME_TOKENS.panel.border, UI_THEME_TOKENS.button.hoverBg, UI_THEME_TOKENS.focus.primarySoftRing].join(' ')
export const calendarInputClassName = [UI_RESPONSIVE_DATA_VIEW_FIELD_INPUT_CLASSNAME, 'min-h-10 min-w-0 rounded border px-2 py-1',
  UI_THEME_TOKENS.input.bg, UI_THEME_TOKENS.input.border, UI_THEME_TOKENS.input.text].join(' ')
