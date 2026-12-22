import { CollapsibleSection, ExpandCollapseAllButton, PanelTabHeader, useCollapsibleSectionGroup } from 'agentic-design-system/react/panels'
import React from 'react'
import { AgentRunSpanViews } from './AgentRunSpanViews'
import { selectAgentRunInspection, useAgentRunInspection } from './agentRunInspectionStore'
import { visibleSpanTree } from './missionControlProjection'

const CONSOLE_SECTIONS = ['tree', 'evidence'] as const

/** The floating Console reads the selected Mission snapshot; it never starts or evaluates a run. */
export default function AgentMissionConsolePanel() {
  const inspection = useAgentRunInspection()
  const trace = inspection?.trace
  const rows = React.useMemo(() => visibleSpanTree(trace?.spans ?? [], inspection?.search ?? ''), [trace, inspection?.search])
  const selected = trace?.spans.find(span => span.spanId === inspection?.spanId)
  const sections = useCollapsibleSectionGroup(CONSOLE_SECTIONS)
  return <section aria-label="Console" className="agentic-panel-tab-layout">
    <PanelTabHeader title="Console" actions={trace && <ExpandCollapseAllButton allCollapsed={sections.allCollapsed} onExpandAll={sections.expandAll} onCollapseAll={sections.collapseAll} />} />
    <section className="agentic-panel-tab-body">
      <p className="agentic-panel-section-description">Selected Agent Mission observation · inspection only</p>
      {!trace ? <p className="agentic-panel-section-description" role="status">No Mission observation is selected. Open Agent Mission in Dashboard to inspect its Span tree.</p> : <>
        <p role="status" className="agentic-panel-section-description">Run {trace.runId} · {trace.status} · {trace.spans.length}/{trace.total} retained spans{trace.partial ? ' · partial coverage' : ''}</p>
        <CollapsibleSection headingAs="h3" title="Mission span tree" collapsed={sections.collapsedKeys.has('tree')} onToggle={next => sections.setCollapsed('tree', next)}>
          <AgentRunSpanViews key={trace.runId} rows={rows} selectedId={inspection.spanId}
            onSelect={selectAgentRunInspection} search={inspection.search} metrics={[]} />
        </CollapsibleSection>
        <CollapsibleSection headingAs="h3" title={selected ? selected.operation : 'Whole run'} collapsed={sections.collapsedKeys.has('evidence')} onToggle={next => sections.setCollapsed('evidence', next)}>
          <section className="agentic-panel-section-content" aria-label="Selected span evidence">
            <p>Status: {selected?.status ?? trace.status}</p>
            <p>Source: {selected?.spanId ?? trace.runId}</p>
            <p>Evaluation: {selected?.evaluation.status ?? trace.evaluation.status}</p>
            <p className="mt-2">This observation grants no execution, release, payment, or publication authority.</p>
          </section>
        </CollapsibleSection>
      </>}
    </section>
  </section>
}
