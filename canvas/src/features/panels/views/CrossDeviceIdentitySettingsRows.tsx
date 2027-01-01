import React from 'react'
import { ActionButton } from 'agentic-design-system/react/panels'
import { MainPanelTypeIcon } from '@/features/panels/ui/mainPanelHelpIconLibrary'
import { PanelCode } from '@/features/panels/ui/PanelText'
import { refreshAgenticOsRemoteGrammarCatalog } from '@/features/agentic-os/agenticOsRemoteGrammarClient'
import {
  isAgenticGraphRuntimeIdentityFresh,
  isProgressiveAgentsReadinessVerified,
  useAgenticGraphRuntimeIdentity,
  type AgenticGraphRuntimeIdentity,
} from '@/features/runtime-identity/agentic-graph-runtime-identity'
import {
  useAgenticGraphRuntimeIdentityGate,
  type AgenticGraphRuntimeIdentityGateSnapshot,
} from '@/features/runtime-identity/runtimeIdentityAttestationStore'
import { useCanvasKeyTypeValueStaticRowProps } from '@/features/panels/ui/canvasKeyTypeValueRuntime'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { KeyTypeValueStaticRow } from 'grph-shared/react/keyTypeValueRow'

// The type column holds one icon. The exact contract name stays available on hover.
const typeIcon = (kind: string) => <span title={kind}><MainPanelTypeIcon iconKey="setting.text" /></span>

const revisionText = (value: string): string => value || 'unavailable'

export function CrossDeviceIdentitySettingsRowsContent({
  identity,
  gate,
}: {
  identity: AgenticGraphRuntimeIdentity
  gate: AgenticGraphRuntimeIdentityGateSnapshot
}) {
  const [copyStatus, setCopyStatus] = React.useState('')
  const staticRowProps = useCanvasKeyTypeValueStaticRowProps('default')
  const fresh = isAgenticGraphRuntimeIdentityFresh(identity)
  const gatePassed = gate.status === 'pass'
  const agentProof = identity.agentLiveProviderProof
  const agentProofVerified = agentProof.status === 'verified-bounded-live'
  const progressiveAgents = identity.progressiveAgentsReadiness
  const progressiveAgentsVerified = isProgressiveAgentsReadinessVerified(
    progressiveAgents,
    identity.agenticCanvasOsRevision,
  )
  const serializedDiagnostic = React.useMemo(() => `${JSON.stringify({ identity, gate }, null, 2)}\n`, [gate, identity])
  const copyIdentity = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(serializedDiagnostic)
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Copy unavailable')
    }
  }, [serializedDiagnostic])
  const revisionValue = (value: string) => <PanelCode className="min-w-0 break-all">{revisionText(value)}</PanelCode>

  return (
    <>
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Status"
        typeNode={typeIcon('identity/v1')}
        valueNode={(
          <span
            className={fresh ? 'text-[color:var(--agentic-intent-success-text)]' : 'text-[color:var(--agentic-intent-warning-text)]'}
            data-kg-main-panel-settings-runtime-identity="1"
            data-kg-runtime-identity="agentic-graph-runtime-identity/v1"
            data-kg-runtime-identity-surface="main-panel-settings"
            data-kg-runtime-identity-status={fresh ? 'fresh' : identity.catalogHydration.status}
            data-kg-runtime-agentic-graph-revision={identity.agenticGraphRevision}
            data-kg-runtime-agentic-canvas-os-revision={identity.agenticCanvasOsRevision}
            data-kg-runtime-catalog-revision={identity.catalogRevision}
            data-kg-runtime-catalog-digest={identity.catalogDigest}
          >
            {identity.catalogHydration.status} · attempt {identity.catalogHydration.attempts}/2
          </span>
        )}
      />
      <KeyTypeValueStaticRow {...staticRowProps} keyNode="Device" typeNode={typeIcon('runtime')} valueNode={<PanelCode>{identity.device}</PanelCode>} />
      <KeyTypeValueStaticRow {...staticRowProps} keyNode="Branch" typeNode={typeIcon('git')} valueNode={revisionValue(identity.branch)} />
      <KeyTypeValueStaticRow {...staticRowProps} keyNode="agentic-graph SHA" typeNode={typeIcon('git SHA')} valueNode={revisionValue(identity.agenticGraphRevision)} />
      <KeyTypeValueStaticRow {...staticRowProps} keyNode="Docs SHA" typeNode={typeIcon('git SHA')} valueNode={revisionValue(identity.agenticCanvasOsRevision)} />
      <KeyTypeValueStaticRow {...staticRowProps} keyNode="Catalog SHA" typeNode={typeIcon('git SHA')} valueNode={revisionValue(identity.catalogRevision)} />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Catalog digest"
        typeNode={typeIcon('SHA-256')}
        valueNode={<PanelCode className="min-w-0 break-all">{revisionText(identity.catalogDigest)}</PanelCode>}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Agent proof"
        typeNode={typeIcon('provider-proof/v1')}
        valueNode={(
          <span
            className={agentProofVerified ? 'text-[color:var(--agentic-intent-success-text)]' : 'text-[color:var(--agentic-intent-warning-text)]'}
            data-kg-agent-live-provider-proof={agentProof.status}
            data-kg-agent-live-provider-proof-revision={agentProof.proofRevision}
            data-kg-agent-live-provider-proof-calls={agentProof.providerCalls}
          >
            {agentProof.status} · {agentProofVerified
              ? `${agentProof.providerCalls} bounded calls · Worker ${agentProof.defaultWorkerConfigured ? 'configured' : 'unchanged'}`
              : 'source evidence unavailable'}
          </span>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Agent proof SHA"
        typeNode={typeIcon('git SHA')}
        valueNode={agentProof.sourceUrl ? (
          <a className="min-w-0 break-all underline" href={agentProof.sourceUrl} target="_blank" rel="noreferrer">
            <PanelCode>{revisionText(agentProof.proofRevision)}</PanelCode>
          </a>
        ) : revisionValue(agentProof.proofRevision)}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Provider usage"
        typeNode={typeIcon(agentProof.model || 'provider')}
        valueNode={(
          <PanelCode data-kg-agent-live-provider-proof-usage={`${agentProof.inputTokens}/${agentProof.outputTokens}/${agentProof.cachedInputTokens}`}>
            {agentProof.inputTokens} in · {agentProof.outputTokens} out · {agentProof.cachedInputTokens} cached · USD {agentProof.estimatedCostUsd.toFixed(5)}
          </PanelCode>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Agent ownership"
        typeNode={typeIcon(agentProof.continuationContext || 'continuation')}
        valueNode={(
          <span className="min-w-0 break-words">
            delegation: {agentProof.finalAnswerOwners.delegation || 'unavailable'} · handoff: {agentProof.finalAnswerOwners.handoff || 'unavailable'}
          </span>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Progressive agents"
        typeNode={typeIcon('readiness/v1')}
        valueNode={(
          <span
            className={progressiveAgentsVerified ? 'text-[color:var(--agentic-intent-success-text)]' : 'text-[color:var(--agentic-intent-warning-text)]'}
            data-kg-progressive-agents-readiness={progressiveAgents.status}
            data-kg-progressive-agents-stages={progressiveAgents.growthStages.join('/')}
          >
            {progressiveAgents.status} · {progressiveAgentsVerified
              ? 'single agent → tools → specialists'
              : 'source evidence unavailable'}
          </span>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Agents contract"
        typeNode={typeIcon(progressiveAgents.contractSchema || 'contract')}
        valueNode={progressiveAgents.sourceUrl ? (
          <a className="min-w-0 break-all underline" href={progressiveAgents.sourceUrl} target="_blank" rel="noreferrer">
            <PanelCode>{progressiveAgents.runtimeOwner || progressiveAgents.sourcePath}</PanelCode>
          </a>
        ) : <PanelCode>{progressiveAgents.sourcePath}</PanelCode>}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Agents boundary"
        typeNode={typeIcon('provider / Worker / SDK')}
        valueNode={(
          <span
            className="min-w-0 break-words"
            data-kg-progressive-agents-provider={progressiveAgents.providerExecutionStatus}
            data-kg-progressive-agents-worker={String(progressiveAgents.defaultWorkerConfigured)}
          >
            provider {progressiveAgents.providerExecutionStatus} · Worker {progressiveAgents.defaultWorkerConfigured === false ? 'unconfigured' : 'unavailable'} · external SDK {progressiveAgents.externalSdkDependency === false ? 'none' : 'unavailable'}
          </span>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Catalog"
        typeNode={typeIcon('/ · # · @')}
        valueNode={(
          <PanelCode data-kg-runtime-catalog-counts={`${identity.catalogCounts.slash}/${identity.catalogCounts.hash}/${identity.catalogCounts.at}`}>
            / {identity.catalogCounts.slash} · # {identity.catalogCounts.hash} · @ {identity.catalogCounts.at}
          </PanelCode>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Peer gate"
        typeNode={typeIcon('attestation/v1')}
        valueNode={(
          <span
            className={gatePassed ? 'text-[color:var(--agentic-intent-success-text)]' : 'text-[color:var(--agentic-intent-warning-text)]'}
            data-kg-runtime-identity-peer-gate={gate.status}
            data-kg-runtime-identity-peer-count={`${gate.observedDeviceCount}/${gate.requiredDeviceCount}`}
          >
            {gate.status} · {gate.observedDeviceCount}/{gate.requiredDeviceCount} devices
          </span>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Attestation"
        typeNode={typeIcon('authenticated room')}
        valueNode={<PanelCode>{gate.transportStatus}</PanelCode>}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Parity"
        typeNode={typeIcon('exact SHA/counts')}
        valueNode={<span className="min-w-0 break-words">{gate.message}</span>}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Proof"
        typeNode={typeIcon('SHA-256')}
        valueNode={(
          <PanelCode className="min-w-0 break-all" data-kg-runtime-identity-verification-digest={gate.verificationDigest || ''}>
            {gate.verificationDigest || 'unavailable'}
          </PanelCode>
        )}
      />
      <KeyTypeValueStaticRow
        {...staticRowProps}
        keyNode="Actions"
        typeNode={typeIcon('control')}
        valueNode={(
          <section className="flex min-w-0 flex-wrap items-center gap-1">
            <ActionButton
              disabled={identity.catalogHydration.status === 'loading'}
              onClick={() => void refreshAgenticOsRemoteGrammarCatalog()}
            >
              Refresh identity catalog
            </ActionButton>
            <ActionButton onClick={() => void copyIdentity()}>
              Copy diagnostic JSON
            </ActionButton>
            {copyStatus ? <output className={UI_THEME_TOKENS.text.tertiary}>{copyStatus}</output> : null}
          </section>
        )}
      />
    </>
  )
}

export function CrossDeviceIdentitySettingsRows() {
  const identity = useAgenticGraphRuntimeIdentity()
  const gate = useAgenticGraphRuntimeIdentityGate()
  return <CrossDeviceIdentitySettingsRowsContent identity={identity} gate={gate} />
}
