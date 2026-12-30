import React from 'react'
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
  return (
    <SettingsView
      searchQuery={searchQuery}
      requestedAnchorId={requestedAnchorId}
      requestedAnchorSeq={requestedAnchorSeq}
      mode="mcp"
      onRegisterActions={onRegisterActions}
    >
      {settings => <>
        <GatewayIntegrationCatalog facets={['mcp']} searchQuery={searchQuery} />
        {settings}
      </>}
    </SettingsView>
  )
}
