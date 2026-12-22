import { UI_COPY, UI_LABELS } from '@/lib/config'

export type MainPanelTabKey =
  | 'collaboration'
  | 'integrations'
  | 'mcp'
  | 'maps'
  | 'commerce'
  | 'research'
  | 'design'
  | 'workflowManager'
  | 'help'
  | 'dashboard'
  | 'settings'
  | 'history'

type MainPanelTabMeta = {
  key: MainPanelTabKey
  label: string
  searchable: boolean
  searchPlaceholder?: string
}

const MAIN_PANEL_TAB_METADATA: MainPanelTabMeta[] = [
  {
    key: 'collaboration',
    label: UI_LABELS.collaboration,
    searchable: true,
    searchPlaceholder: UI_COPY.searchSettingsPlaceholder,
  },
  {
    key: 'integrations',
    label: UI_LABELS.integrations,
    searchable: true,
    searchPlaceholder: UI_COPY.searchSettingsPlaceholder,
  },
  {
    key: 'mcp',
    label: UI_LABELS.mcp,
    searchable: true,
    searchPlaceholder: UI_COPY.searchSettingsPlaceholder,
  },
  {
    key: 'maps',
    label: UI_LABELS.maps,
    searchable: true,
    searchPlaceholder: UI_COPY.searchSettingsPlaceholder,
  },
  {
    key: 'commerce',
    label: UI_LABELS.commerce,
    searchable: true,
    searchPlaceholder: UI_COPY.searchSettingsPlaceholder,
  },
  {
    key: 'research',
    label: 'Research',
    searchable: true,
    searchPlaceholder: UI_LABELS.search,
  },
  {
    key: 'workflowManager',
    label: UI_LABELS.workflowManager,
    searchable: true,
    searchPlaceholder: UI_COPY.searchStoryboardWidgetManagerRegistryPlaceholder,
  },
  {
    key: 'dashboard',
    label: UI_LABELS.dashboard,
    searchable: false,
  },
  {
    key: 'settings',
    label: UI_LABELS.settings,
    searchable: true,
    searchPlaceholder: UI_COPY.searchSettingsPlaceholder,
  },
  {
    key: 'history',
    label: UI_LABELS.history,
    searchable: true,
    searchPlaceholder: UI_LABELS.search,
  },
  {
    key: 'help',
    label: UI_LABELS.help,
    searchable: true,
    searchPlaceholder: UI_COPY.searchShortcutsPlaceholder,
  },
]

const MAIN_PANEL_TAB_KEY_SET = new Set<MainPanelTabKey>(MAIN_PANEL_TAB_METADATA.map(tab => tab.key))
const MAIN_PANEL_TAB_META_BY_KEY: Partial<Record<MainPanelTabKey, MainPanelTabMeta>> = Object.fromEntries(
  MAIN_PANEL_TAB_METADATA.map(tab => [tab.key, tab]),
) as Partial<Record<MainPanelTabKey, MainPanelTabMeta>>

export function isMainPanelTabKey(key: string): key is MainPanelTabKey {
  return MAIN_PANEL_TAB_KEY_SET.has(key as MainPanelTabKey)
}

export const SEARCHABLE_MAIN_PANEL_TABS = new Set<MainPanelTabKey>(
  MAIN_PANEL_TAB_METADATA.filter(tab => tab.searchable).map(tab => tab.key),
)

export const MAIN_PANEL_TABS: Array<{ key: MainPanelTabKey; label: string }> = MAIN_PANEL_TAB_METADATA.map(
  ({ key, label }) => ({ key, label }),
)

export const MAIN_PANEL_SEARCH_PLACEHOLDER_BY_TAB: Partial<Record<MainPanelTabKey, string>> = Object.fromEntries(
  MAIN_PANEL_TAB_METADATA.filter(tab => typeof tab.searchPlaceholder === 'string').map(tab => [
    tab.key,
    tab.searchPlaceholder as string,
  ]),
) as Partial<Record<MainPanelTabKey, string>>

export function getMainPanelTabMeta(tab: MainPanelTabKey): MainPanelTabMeta {
  return MAIN_PANEL_TAB_META_BY_KEY[tab] ?? MAIN_PANEL_TAB_META_BY_KEY.help!
}
