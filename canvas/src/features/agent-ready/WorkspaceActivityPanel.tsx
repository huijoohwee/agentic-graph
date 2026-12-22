import { CollapsibleSection, ExpandCollapseAllButton, PanelDisclosure, PanelTabHeader, useCollapsibleSectionGroup } from 'agentic-design-system/react/panels'
import { PanelSelect, PanelTextInput } from '@/lib/ui/panelFormControls'
import React from 'react'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { useGraphStore } from '@/hooks/useGraphStore'
import { selectAgentRunInspection, useAgentRunInspection } from './agentRunInspectionStore'
import { durationLabel } from './agentRunSpanMetric'

const fieldLabel = `${UI_THEME_TOKENS.control.height} min-w-0 content-center truncate`
const outline = UI_THEME_TOKENS.border.outline

/** Read-only views of retained records. No parallel event store or invented tool receipts. */
export default function WorkspaceActivityPanel() {
  const logs = useGraphStore(state => state.uiLogEntries)
  const inspection = useAgentRunInspection()
  const [filter, setFilter] = React.useState('')
  const [source, setSource] = React.useState<'workspace' | 'mission'>('workspace')
  const [severity, setSeverity] = React.useState('all')
  const query = filter.trim().toLowerCase()
  const rows = logs.filter(row => severity === 'all' || (severity === 'checks' ? row.kind === 'error' || row.kind === 'warning' : row.source === 'Warehouse layout')).filter(row => `${row.message} ${row.source || ''} ${row.kind}`.toLowerCase().includes(query))
  const spans = inspection?.trace.spans.filter(span => `${span.operation} ${span.kind} ${span.status}`.toLowerCase().includes(query)) ?? []
  const trace = inspection?.trace
  const spanKeys = React.useMemo(() => trace?.spans.map(span => `${trace.runId}:${span.spanId}`) ?? [], [trace])
  const spanSections = useCollapsibleSectionGroup(spanKeys)
  const setSpanCollapsed = spanSections.setCollapsed
  const knownSpans = React.useRef(new Set<string>())
  React.useLayoutEffect(() => {
    for (const key of spanKeys) if (!knownSpans.current.has(key)) setSpanCollapsed(key, true)
    knownSpans.current = new Set(spanKeys)
  }, [spanKeys, setSpanCollapsed])
  return <section className="agentic-panel-tab-layout" aria-label="Activity">
    <PanelTabHeader title="Activity" actions={<>
      <label className="flex min-w-0 flex-[1_1_14rem] items-center gap-2"><span className={fieldLabel}>Source</span><PanelSelect variant="transparent" value={source}
        onValueChange={selectedValueInput => setSource(selectedValueInput as typeof source)} aria-label="Activity source">
        <option value="workspace">Workspace events</option><option value="mission">Mission spans</option>
      </PanelSelect></label>
      <label className="flex min-w-0 flex-[1_1_14rem] items-center gap-2"><span className={fieldLabel}>Find</span><PanelTextInput variant="transparent" type="search" aria-label="Find activity" maxLength={160}
        className="flex-1" value={filter} onChange={event => setFilter(event.currentTarget.value)} /></label>
      {source === 'workspace' && <label className="flex min-w-0 flex-[1_1_11rem] items-center gap-2"><span className={fieldLabel}>Show</span><PanelSelect variant="transparent" aria-label="Activity filter" value={severity} onValueChange={selectedValueInput => setSeverity(selectedValueInput)}><option value="all">All events</option><option value="checks">Warnings / errors</option><option value="warehouse">Warehouse layout</option></PanelSelect></label>}
      {source === 'mission' && spanKeys.length > 0 && <ExpandCollapseAllButton allCollapsed={spanSections.allCollapsed} onExpandAll={spanSections.expandAll} onCollapseAll={spanSections.collapseAll} />}
    </>} />
    <div className="agentic-panel-tab-body">
      {source === 'workspace' ? <>
        <p className="agentic-panel-section-description">{logs.length} retained workspace events · newest first · current session</p>
        <ul className="m-0 grid list-none gap-1 p-0" aria-label="Workspace events">{rows.map(row => <li key={row.id} className={`min-w-0 rounded p-2 ${outline}`} style={{ borderLeft: `3px solid ${row.kind === 'error' ? '#cf655a' : row.kind === 'warning' ? '#c69a4c' : row.kind === 'success' ? '#399a85' : 'var(--kg-border)'}` }}>
          <header className="flex min-w-0 flex-wrap gap-2 opacity-70"><time dateTime={new Date(row.tsMs).toISOString()}>{new Date(row.tsMs).toLocaleTimeString()}</time>
            <span>{row.source || 'Workspace'}</span><span>{row.kind}</span></header><p className="whitespace-pre-wrap break-words">{row.message}</p>
        </li>)}</ul>{!rows.length && <p className="agentic-panel-section-description" role="status">No matching workspace events.</p>}
      </> : inspection ? <>
        <p className="agentic-panel-section-description truncate" title={inspection.trace.runId}>{inspection.trace.runId} · {inspection.trace.status} · {inspection.trace.spans.length}/{inspection.trace.total} retained spans{inspection.trace.partial ? ' · partial coverage' : ''}</p>
        <ul className="m-0 grid list-none gap-1 p-0" aria-label="Mission activity">{spans.map(span => <li key={span.spanId} className={`min-w-0 rounded p-2 ${outline}`}>
          <button type="button" className={`${UI_THEME_TOKENS.control.singleLine} w-full text-left`} aria-pressed={inspection.spanId === span.spanId}
            onClick={() => selectAgentRunInspection(span.spanId)}>{span.operation} · {span.status} · {durationLabel(span.timing.inclusive)}</button>
          <CollapsibleSection headingAs="h3" title="Recorded evidence" collapsed={spanSections.collapsedKeys.has(`${inspection.trace.runId}:${span.spanId}`)} onToggle={next => setSpanCollapsed(`${inspection.trace.runId}:${span.spanId}`, next)}>
            <dl className="agentic-panel-section-content grid gap-1 break-words"><dt>Span</dt><dd>{span.spanId}</dd><dt>Component</dt><dd>{span.component.id || 'Unreported'}</dd>
              <dt>Evaluation</dt><dd>{span.evaluation.status}{span.evaluation.reason ? ` · ${span.evaluation.reason}` : ''}</dd></dl>
            <p className="agentic-panel-section-description">Input and output payloads are not included in this observation.</p>
          </CollapsibleSection>
        </li>)}</ul>{!spans.length && <p className="agentic-panel-section-description" role="status">No matching Mission spans.</p>}
      </> : <p className="agentic-panel-section-description" role="status">No Mission observation is selected. Open Agents in Media to inspect an authorized run.</p>}
    </div>
  </section>
}

/** Observe the existing runtime markers; this panel never installs tools or changes discovery. */
export function WorkspaceBrowserTools() {
  const id = `browser-tools-${React.useId().replace(/:/g, '')}`
  const [expanded, setExpanded] = React.useState(false)
  const [status, setStatus] = React.useState({ context: '', scope: '', names: [] as string[] })
  React.useEffect(() => {
    const root = document.documentElement
    const read = () => setStatus({ context: root.dataset.kgWebmcpContext || 'unavailable',
      scope: root.dataset.kgWebmcpScope || '', names: (root.dataset.kgWebmcpTools || '').split(',').filter(Boolean) })
    read()
    const observer = new window.MutationObserver(read)
    observer.observe(root, { attributes: true, attributeFilter: ['data-kg-webmcp-context', 'data-kg-webmcp-scope', 'data-kg-webmcp-tools'] })
    return () => observer.disconnect()
  }, [])
  return <PanelDisclosure id={id} aria-label="Browser tool discovery" expanded={expanded} onExpandedChange={setExpanded}
    title={`Browser tools · ${status.context || 'checking'} · ${status.names.length} exposed`}>
    <p>Scope: {status.scope || 'unavailable'}. Discovery does not grant execution authority.</p>
    <ul className="list-none break-all p-0">{status.names.map(name => <li key={name}>{name}</li>)}</ul>
  </PanelDisclosure>
}
