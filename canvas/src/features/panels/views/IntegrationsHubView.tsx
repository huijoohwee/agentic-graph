import React from 'react'
import { CollapsibleSection, PanelDisclosureGroup, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'
import SettingsView from '@/features/panels/views/SettingsView'
import GatewayIntegrationCatalog, { gatewayCatalogEntries } from './GatewayIntegrationCatalog'
import TradingTickerFixture from './TradingTickerFixture'
import TradingCalendarFixture from './TradingCalendarFixture'
import TradingProviderCoverage from './TradingProviderCoverage'

export default function IntegrationsHubView({
  searchQuery = '',
  onOpenWorkspace,
  requestedAnchorId,
  requestedAnchorSeq,
  onRegisterActions,
}: {
  searchQuery?: string
  onOpenWorkspace?: () => void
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
  const registerSettingsActions = React.useCallback((next: Parameters<NonNullable<typeof onRegisterActions>>[0]) => {
    setSettingsActions(previous => previous && Object.keys(next).every(key => previous[key as keyof typeof next] === next[key as keyof typeof next]) ? previous : next)
  }, [])
  const collapseAll = React.useCallback(() => { sections.collapseAll(); settingsActions?.collapseAll?.() }, [sections.collapseAll, settingsActions])
  const expandAll = React.useCallback(() => { sections.expandAll(); settingsActions?.expandAll?.() }, [sections.expandAll, settingsActions])
  React.useEffect(() => {
    if (settingsActions) onRegisterActions?.({ ...settingsActions, collapseAll, expandAll, allCollapsed: (!sections.hasSections || sections.allCollapsed) && (settingsActions.allCollapsed ?? true) })
  }, [onRegisterActions, settingsActions, collapseAll, expandAll, sections.hasSections, sections.allCollapsed])
  const query = searchQuery.trim().toLowerCase()
  const gateway = gatewayCatalogEntries(['api', 'sdk', 'plugins'], query).length > 0
  const audio = 'openai-compatible local audio voice studio transcription speech'.includes(query)
  const ticker = !query || 'trading ticker fixture synthetic quote read.ticker receipt moomoo'.includes(query)
  const providerTicker = !query || 'trading ticker provider signed quote read.ticker receipt moomoo'.includes(query)
  const calendar = !query || 'trading earnings calendar fixture read.calendar rest receipt moomoo'.includes(query)
  const coverage = !query || 'moomoo openapi coverage feature families earnings calendar rest mcp integration'.includes(query)
  async function openAudio(operation: 'dictate' | 'create') {
    const [{ requestVoiceStudioLaunch }, { VOICE_STUDIO_ROUTES, VOICE_STUDIO_COMMAND }] = await Promise.all([
      import('@/features/voice-studio/voiceStudioInvocation'), import('@/features/voice-studio/voiceStudioContract'),
    ])
    const { semantic, bindings } = VOICE_STUDIO_ROUTES[operation]
    requestVoiceStudioLaunch({ operation, command: VOICE_STUDIO_COMMAND, semantic, bindings, prompt: '' })
    onOpenWorkspace?.()
  }
  return (
    <PanelDisclosureGroup group={sections.group}>
      {gateway && <GatewayIntegrationCatalog facets={['api', 'sdk', 'plugins']} searchQuery={searchQuery} />}
      {audio && (
        <CollapsibleSection headingAs="h3" title="OpenAI-compatible audio" defaultCollapsed={false} flushTop>
          <p className="agentic-panel-section-description">Use a local server in Voice Studio to transcribe a file or generate speech.</p>
          <div className="agentic-panel-section-content flex flex-wrap gap-[var(--agentic-control-padding-inline)]">
            <button type="button" className="agentic-toolbar-item" onClick={() => void openAudio('dictate')}>Transcribe audio</button>
            <button type="button" className="agentic-toolbar-item" onClick={() => void openAudio('create')}>Generate speech</button>
          </div>
        </CollapsibleSection>
      )}
      {ticker && <TradingTickerFixture />}
      {providerTicker && <TradingTickerFixture provider />}
      {calendar && <TradingCalendarFixture />}
      {coverage && <TradingProviderCoverage />}
      <SettingsView
        searchQuery={searchQuery}
        requestedAnchorId={requestedAnchorId}
        requestedAnchorSeq={requestedAnchorSeq}
        mode="integrations"
        precedingSections={gateway || audio || ticker || providerTicker || calendar || coverage}
        onRegisterActions={registerSettingsActions}
      />
    </PanelDisclosureGroup>
  )
}
