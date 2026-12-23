import React from 'react'
import { useCollapsibleSectionGroup } from 'agentic-design-system/react/panels'
import { MainPanelField, observedFieldHelp } from '../ui/MainPanelField'
import CollapsibleSection from '../ui/CollapsibleSection'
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



const COMMERCE_SECTIONS = [
  ...AGENTIC_COMMERCE_MAIN_PANEL_READINESS.sections.map(section => `readiness:${section.id}`),
  'transfer', 'activity', 'payments', 'developer', 'gateway-contracts',
]

const CommerceRouteReadiness = ({ collapsedKeys, setCollapsed }: {
  collapsedKeys: ReadonlySet<string>
  setCollapsed: (key: string, value: boolean) => void
}) => (
  <section id="commerce-overview" aria-label="Commerce readiness" data-kg-commerce-readiness-key={AGENTIC_COMMERCE_MAIN_PANEL_READINESS.semanticKey}>

    <KeyTypeValueSectionStack>
      {AGENTIC_COMMERCE_MAIN_PANEL_READINESS.sections.map((section, index) => (
        <CollapsibleSection headingAs="h3" key={section.id} title={section.title} collapsed={collapsedKeys.has(`readiness:${section.id}`)} onToggle={next => setCollapsed(`readiness:${section.id}`, next)} flushTop={index === 0}>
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
  const { allCollapsed, collapsedKeys, setCollapsed, collapseAll, expandAll } = useCollapsibleSectionGroup(COMMERCE_SECTIONS)
  const [paymentActions, setPaymentActions] = React.useState<CommerceHubActions | null>(null)
  const registerPaymentActions = React.useCallback((next: CommerceHubActions) => {
    setPaymentActions(previous => previous && Object.keys(next).every(key =>
      previous[key as keyof CommerceHubActions] === next[key as keyof CommerceHubActions]) ? previous : next)
  }, [])
  const collapseEverySection = React.useCallback(() => {
    collapseAll()
    paymentActions?.collapseAll?.()
  }, [collapseAll, paymentActions])
  const expandEverySection = React.useCallback(() => {
    expandAll()
    paymentActions?.expandAll?.()
  }, [expandAll, paymentActions])
  React.useEffect(() => {
    if (paymentActions) onRegisterActions?.({
      ...paymentActions,
      collapseAll: collapseEverySection,
      expandAll: expandEverySection,
      allCollapsed: allCollapsed && (paymentActions.allCollapsed ?? true),
    })
  }, [onRegisterActions, paymentActions, collapseEverySection, expandEverySection, allCollapsed])
  React.useEffect(() => {
    publishLocalCommerceReadinessSurfaceSnapshot(AGENTIC_COMMERCE_MAIN_PANEL_READINESS)
    return () => {
      clearLocalCommerceReadinessSurfaceSnapshot()
    }
  }, [])

  return (
    <>
      <CommerceRouteReadiness collapsedKeys={collapsedKeys} setCollapsed={setCollapsed} />
      <GatewayIntegrationCatalog facets={['commerce']} searchQuery={searchQuery} headingAs="h2" collapsed={collapsedKeys.has('gateway-contracts')} onToggle={next => setCollapsed('gateway-contracts', next)} />
      <CommerceTransferRehearsal collapsedKeys={collapsedKeys} setCollapsed={setCollapsed} />
      <CollapsibleSection headingAs="h2" title="Payments" collapsed={collapsedKeys.has('payments')} onToggle={next => setCollapsed('payments', next)}>
      <SettingsView
        searchQuery={searchQuery}
        requestedAnchorId={requestedAnchorId}
        requestedAnchorSeq={requestedAnchorSeq}
        mode="payments"
        onRegisterActions={registerPaymentActions}
      />
      </CollapsibleSection>
      <section id="commerce-developer" aria-label="Commerce developer entry">
        <CollapsibleSection headingAs="h2" title="Developer" collapsed={collapsedKeys.has('developer')} onToggle={next => setCollapsed('developer', next)}>
        <p className="agentic-panel-section-description">Existing read-only discovery paths; the local rehearsal adds no transfer API or tool.</p>
        <MainPanelField label="ACP discovery" type="url" help={observedFieldHelp('Developer', 'ACP discovery', 'locate the source-owned discovery endpoint')}><code className={typography.monospaceTextClass}>{AGENTIC_COMMERCE_ROUTE_PATHS.acpDiscovery}</code></MainPanelField>
        <MainPanelField label="MPP OpenAPI" type="url" help={observedFieldHelp('Developer', 'MPP OpenAPI', 'locate the source-owned API contract')}><code className={typography.monospaceTextClass}>{AGENTIC_COMMERCE_ROUTE_PATHS.mppOpenApi}</code></MainPanelField>
        </CollapsibleSection>
      </section>
    </>
  )
}
