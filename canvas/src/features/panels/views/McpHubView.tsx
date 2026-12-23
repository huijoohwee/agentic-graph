import React from 'react'
import { PanelDisclosureGroup, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import GatewayIntegrationCatalog from './GatewayIntegrationCatalog'
import SettingsView from '@/features/panels/views/SettingsView'

export default function McpHubView({
  searchQuery = '',
  requestedAnchorId,
  requestedAnchorSeq,
  onRegisterActions,
}: {
  searchQuery?: string
  requestedAnchorId?: string
  requestedAnchorSeq?: number
  onRegisterActions?: (a: {
    apply: () => void
    reset: () => void
    globalReset?: () => void
    collapseAll?: () => void
    expandAll?: () => void
    allCollapsed?: boolean
  }) => void
}) {
  const sections = usePanelDisclosureGroup()
  const [settingsActions, setSettingsActions] = React.useState<Parameters<NonNullable<typeof onRegisterActions>>[0] | null>(null)
  const register = React.useCallback((next: Parameters<NonNullable<typeof onRegisterActions>>[0]) => {
    setSettingsActions(previous => previous && Object.keys(next).every(key => previous[key as keyof typeof next] === next[key as keyof typeof next]) ? previous : next)
  }, [])
  const collapseAll = React.useCallback(() => { sections.collapseAll(); settingsActions?.collapseAll?.() }, [sections.collapseAll, settingsActions])
  const expandAll = React.useCallback(() => { sections.expandAll(); settingsActions?.expandAll?.() }, [sections.expandAll, settingsActions])
  React.useEffect(() => {
    if (settingsActions) onRegisterActions?.({ ...settingsActions, collapseAll, expandAll, allCollapsed: (!sections.hasSections || sections.allCollapsed) && (settingsActions.allCollapsed ?? true) })
  }, [onRegisterActions, settingsActions, collapseAll, expandAll, sections.hasSections, sections.allCollapsed])
  return (
    <PanelDisclosureGroup group={sections.group}>
      <GatewayIntegrationCatalog facets={['mcp']} searchQuery={searchQuery} />
    <SettingsView
      searchQuery={searchQuery}
      requestedAnchorId={requestedAnchorId}
      requestedAnchorSeq={requestedAnchorSeq}
      mode="mcp"
      onRegisterActions={register}
    />
    </PanelDisclosureGroup>
  )
}
