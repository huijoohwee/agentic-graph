import React from 'react'
import { MainPanelField, observedFieldHelp } from '../ui/MainPanelField'
import { CollapsibleSection } from 'agentic-design-system/react/panels'
import { KeyTypeValueSectionStack } from 'grph-shared/react/keyTypeValueLayout'
import { usePanelTypography } from '@/lib/ui/panelTypography'
import SettingsView from '@/features/panels/views/SettingsView'
import GatewayIntegrationCatalog from './GatewayIntegrationCatalog'
import { CommerceTransferRehearsal } from './CommerceTransferRehearsal'
import { AGENTIC_COMMERCE_MAIN_PANEL_READINESS, AGENTIC_COMMERCE_ROUTE_PATHS } from 'grph-shared/payments/agenticCommerceSsot'
import {
  clearLocalCommerceReadinessSurfaceSnapshot,
  publishLocalCommerceReadinessSurfaceSnapshot,
} from '@/features/agent-ready/browserLocalSurfaceSnapshots'

type CommerceHubActions = {
  apply: () => void
  reset: () => void
  globalReset?: () => void
  collapseAll?: () => void
  expandAll?: () => void
  allCollapsed?: boolean
}

const CommerceRouteReadiness = () => (
  <section id="commerce-overview" aria-label="Commerce readiness" data-kg-commerce-readiness-key={AGENTIC_COMMERCE_MAIN_PANEL_READINESS.semanticKey}>

    <KeyTypeValueSectionStack>
      {AGENTIC_COMMERCE_MAIN_PANEL_READINESS.sections.map((section, index) => (
        <CollapsibleSection headingAs="h3" key={section.id} title={section.title} defaultCollapsed={false} flushTop={index === 0}>
          <section data-kg-commerce-readiness-section={section.id}>
            {section.rows.map(row => <MainPanelField key={row.semanticKey} label={row.label} help={observedFieldHelp('Commerce operator', row.label, 'inspect source-owned route readiness before choosing an operation')}>
              <span className="min-w-0 break-words text-right">{row.value}</span>
            </MainPanelField>)}
          </section>
        </CollapsibleSection>
      ))}
    </KeyTypeValueSectionStack>
  </section>
)

export default function CommerceHubView({
  searchQuery = '',
  requestedAnchorId,
  requestedAnchorSeq,
  onRegisterActions,
}: {
  searchQuery?: string
  requestedAnchorId?: string
  requestedAnchorSeq?: number
  onRegisterActions?: (a: CommerceHubActions) => void
}) {
  const typography = usePanelTypography()
  React.useEffect(() => {
    publishLocalCommerceReadinessSurfaceSnapshot(AGENTIC_COMMERCE_MAIN_PANEL_READINESS)
    return () => {
      clearLocalCommerceReadinessSurfaceSnapshot()
    }
  }, [])

  return (
    <SettingsView
      searchQuery={searchQuery}
      requestedAnchorId={requestedAnchorId}
      requestedAnchorSeq={requestedAnchorSeq}
      mode="payments"
      onRegisterActions={onRegisterActions}
    >
      {settings => <>
        <CommerceRouteReadiness />
        <GatewayIntegrationCatalog facets={['commerce']} searchQuery={searchQuery} headingAs="h2" defaultCollapsed={false} />
        <CommerceTransferRehearsal />
        <CollapsibleSection headingAs="h2" title="Payments" defaultCollapsed={false}>
          {settings}
        </CollapsibleSection>
        <section id="commerce-developer" aria-label="Commerce developer entry">
          <CollapsibleSection headingAs="h2" title="Developer" defaultCollapsed={false}>
            <p className="agentic-panel-section-description">Existing read-only discovery paths; the local rehearsal adds no transfer API or tool.</p>
            <MainPanelField label="ACP discovery" type="url" help={observedFieldHelp('Developer', 'ACP discovery', 'locate the source-owned discovery endpoint')}><code className={typography.monospaceTextClass}>{AGENTIC_COMMERCE_ROUTE_PATHS.acpDiscovery}</code></MainPanelField>
            <MainPanelField label="MPP OpenAPI" type="url" help={observedFieldHelp('Developer', 'MPP OpenAPI', 'locate the source-owned API contract')}><code className={typography.monospaceTextClass}>{AGENTIC_COMMERCE_ROUTE_PATHS.mppOpenApi}</code></MainPanelField>
          </CollapsibleSection>
        </section>
      </>}
    </SettingsView>
  )
}
