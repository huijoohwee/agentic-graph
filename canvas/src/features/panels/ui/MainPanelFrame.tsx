import React from 'react'
import { createPortal } from 'react-dom'
import { SharedPanelTypographyContext } from '@/lib/ui/panelTypography'
import { usePanelStack } from '@/lib/ui/usePanelStack'
import { useGraphStore } from '@/hooks/useGraphStore'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { UI_RESPONSIVE_PANEL_HEADER_ROW_CLASSNAME } from '@/lib/ui/responsiveElementClasses'
import { UI_SELECTORS } from '@/lib/config'
import MainPanelContainer from './MainPanelContainer'
import TabHeader, { type TabIconComponent } from './TabHeader'
import HeaderActions from './HeaderActions'

export function MainPanelLayer({ style, children, ...props }: React.ComponentPropsWithoutRef<'section'>) {
  const floatingPanelZIndex = useGraphStore(s => s.floatingPanelZIndex)
  const panelStack = usePanelStack('main', floatingPanelZIndex)
  const layer = <section
    {...props}
    data-kg-panel-layer="main"
    onPointerDownCapture={event => { panelStack.onPointerDownCapture(event); props.onPointerDownCapture?.(event) }}
    onFocusCapture={event => { panelStack.onFocusCapture(event); props.onFocusCapture?.(event) }}
    data-kg-canvas-pointer-ignore="1"
    data-kg-canvas-wheel-ignore="1"
    style={{ ...style, zIndex: panelStack.zIndex }}
  >
    <SharedPanelTypographyContext.Provider value>{children}</SharedPanelTypographyContext.Provider>
  </section>
  return typeof document !== 'undefined' && document.body ? createPortal(layer, document.body) : layer
}

export function MainPanelLoadingFallback({ onClose }: { onClose: () => void }) {
  return (
    <MainPanelFrame ariaLabel="Main panel loading" rightSlot={<HeaderActions onClose={onClose} />}>
      <p role="status" data-kg-main-panel-loading="1" className="p-3">Loading panel…</p>
    </MainPanelFrame>
  )
}

interface MainPanelFrameProps {
  ariaLabel: string
  collapsed?: boolean
  onToggle?: () => void
  onHeaderDoubleClick?: () => void
  onDragStart?: (ev: React.PointerEvent<HTMLElement>) => void
  searchVisible?: boolean
  searchPlaceholder?: string
  searchQuery?: string
  onSearchChange?: (q: string) => void
  rightSlot?: React.ReactNode
  children: React.ReactNode
  tabs?: Array<{ key: string; label: string }>
  activeTab?: string
  onTabChange?: (key: string) => void
  tabIdBase?: string
  footer?: React.ReactNode
  tabIconByKey?: Partial<Record<string, TabIconComponent>>
}

export default function MainPanelFrame({
  ariaLabel,
  collapsed,
  onToggle,
  onHeaderDoubleClick,
  onDragStart,
  searchVisible,
  searchPlaceholder,
  searchQuery,
  onSearchChange,
  rightSlot,
  children,
  tabs = [],
  activeTab,
  onTabChange,
  tabIdBase,
  footer,
  tabIconByKey,
}: MainPanelFrameProps) {
  const uiHeaderRowHeightClass = useGraphStore(
    s => s.uiHeaderRowHeightClass || UI_RESPONSIVE_PANEL_HEADER_ROW_CLASSNAME,
  )
  const uiHeaderRowPaddingClass = useGraphStore(
    s => s.uiHeaderRowPaddingClass || 'py-1',
  )
  const clickTimeoutRef = React.useRef<number | null>(null)

  React.useEffect(() => () => {
    if (clickTimeoutRef.current !== null) window.clearTimeout(clickTimeoutRef.current)
  }, [])

  const handleHeaderClick = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (!onToggle) return
    const target = event.target as Element
    if (target.closest(UI_SELECTORS.draggablePanelIgnorePointerDown)) return
    if (clickTimeoutRef.current !== null) window.clearTimeout(clickTimeoutRef.current)
    clickTimeoutRef.current = window.setTimeout(() => {
      clickTimeoutRef.current = null
      onToggle()
    }, 200)
  }, [onToggle])

  const handleHeaderDoubleClick = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (!onHeaderDoubleClick) return
    const target = event.target as Element
    if (target.closest(UI_SELECTORS.draggablePanelIgnorePointerDown)) return
    if (clickTimeoutRef.current !== null) {
      window.clearTimeout(clickTimeoutRef.current)
      clickTimeoutRef.current = null
    }
    try {
      const selection = window.getSelection?.()
      if (selection?.type === 'Range') selection.removeAllRanges()
    } catch {
      void 0
    }
    event.preventDefault()
    onHeaderDoubleClick()
  }, [onHeaderDoubleClick])

  const handleHeaderPointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (!onDragStart) return
    const target = event.target as Element
    if (target.closest(UI_SELECTORS.draggablePanelIgnorePointerDown)) return
    onDragStart(event)
  }, [onDragStart])

  return (
    <MainPanelContainer
      minimized={collapsed}
      ariaLabel={ariaLabel}
      onHeaderClick={handleHeaderClick}
      onHeaderDoubleClick={handleHeaderDoubleClick}
      onHeaderPointerDown={handleHeaderPointerDown}
      header={<TabHeader
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={onTabChange}
          tabIdBase={tabIdBase}
          searchVisible={searchVisible}
          searchPlaceholder={searchPlaceholder}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          rightSlot={rightSlot}
          tabIconByKey={tabIconByKey}
        />}
    >
      <section className="flex h-full min-w-0 max-w-full flex-col overflow-hidden" aria-label="Panel content">
        <main className="flex-1 min-h-0 min-w-0 max-w-full overflow-hidden">
          {children}
        </main>
        {footer ? (
          <footer
            className={[
              `FooterBar border-t ${UI_THEME_TOKENS.panel.divider}`,
              uiHeaderRowHeightClass,
              uiHeaderRowPaddingClass,
            ].join(' ')}
          >
            {footer}
          </footer>
        ) : null}
      </section>
    </MainPanelContainer>
  )
}
