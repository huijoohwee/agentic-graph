import React from 'react'
import { PanelViewTabs, PanelViewTab } from './PanelViewTabs'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'

type Tab = { key: string; label: string }

export type TabIconComponent = React.ComponentType<{
  className?: string
  strokeWidth?: number | string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

interface TabHeaderProps {
  tabs?: Tab[]
  activeTab?: string
  onTabChange?: (key: string) => void
  tabIdBase?: string
  searchVisible?: boolean
  searchPlaceholder?: string
  searchQuery?: string
  onSearchChange?: (q: string) => void
  rightSlot?: React.ReactNode
  tabIconByKey?: Partial<Record<string, TabIconComponent>>
}

function TabHeaderImpl({
  tabs = [],
  activeTab,
  onTabChange,
  tabIdBase,
  searchVisible,
  searchPlaceholder,
  searchQuery,
  onSearchChange,
  rightSlot,
  tabIconByKey,
}: TabHeaderProps) {
  const base = String(tabIdBase || 'panel').trim() || 'panel'
  const inputId = `${base}-search`
  return (
    <>
      {tabs.length > 0 && (
        <PanelViewTabs activeKey={activeTab || ''} label="Main panel tabs">
          {tabs.map(t => {
            const TabIcon = tabIconByKey?.[t.key]
            if (!TabIcon) throw new Error(`Missing panel tab icon: ${t.key}`)
            return (
              <PanelViewTab
                key={t.key}
                tabKey={t.key}
                data-kg-spotlight-tab={t.key}
                title={t.label}
                onClick={() => onTabChange?.(t.key)}
                id={`${base}-${t.key}-tab`}
                aria-selected={activeTab === t.key}
                aria-controls={`${base}-${t.key}-panel`}
              >
                <TabIcon />
              </PanelViewTab>
            )
          })}
        </PanelViewTabs>
      )}
      {onSearchChange && (
        <section
          className={`overflow-hidden transition-[width,flex-basis,opacity] duration-200 ease-out ${
            searchVisible ? 'w-[min(24vw,18rem)]' : 'basis-0 w-0'
          }`}
        >
          <label htmlFor={inputId} className="sr-only">
            {searchPlaceholder || 'Search'}
          </label>
          <input
            id={inputId}
            value={searchQuery || ''}
            onChange={e => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder || 'Search'}
            className={`h-[var(--kg-control-height)] w-full min-w-0 px-2 text-xs border ${UI_THEME_TOKENS.input.border} rounded-lg ${UI_THEME_TOKENS.input.bg} ${UI_THEME_TOKENS.input.text} ${UI_THEME_TOKENS.focus.primaryBorderRing} transition-opacity duration-150 select-text ${
              searchVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          />
        </section>
      )}
      {rightSlot}
    </>
  )
}

const TabHeader = React.memo(TabHeaderImpl)
export default TabHeader
