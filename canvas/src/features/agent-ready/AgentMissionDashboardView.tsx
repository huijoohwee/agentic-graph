import React from 'react'
import { ViewerSurface } from 'agentic-design-system/react/viewer'
import { DashboardCanvasLayout, DashboardCardGrid, DashboardPrimitive } from 'agentic-design-system/react/dashboard'
import type { GraphData } from '@/lib/graph/types'
import { getCachedGraphLookup } from '@/lib/graph/lookupCache'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { WIDGET_SELECTION_SURFACE_CLASS_NAME } from '@/components/StoryboardWidget/storyboardWidgetPanelChromeClassName'
import { agentGraphEdgeCertainty, AGENT_GRAPH_CERTAINTY_STYLES } from '@/features/agent-graph/agentGraphVisualEvidence'
import { agentMissionProjectModel } from './agentMissionProjectModel'
import { useAgentMissionProjectSource } from './useAgentMissionProjectSource'
import { agentMissionOverviewModel, agentMissionSpanImpact } from './agentMissionOverviewModel'
import type { MissionDashboardSnapshot } from './agentMissionDashboardSnapshot'
import type { AgentMissionProvenanceContext } from './agentMissionProvenance'
import { agentMissionWorkspace, agentMissionSourceDocument } from './agentMissionWorkspace'
import type { MissionCodebaseIndex } from './useAgentMissionCodebaseIndex'
import { numberLabel, workflowSourceLink, type RunTrace, type TraceSpan } from './missionControlProjection'

const GraphInspection = React.lazy(() => import('@/components/GraphCanvas/GraphCanvasInspection'))
const ProjectMarkdownPreview = React.lazy(() => import('@/features/markdown/ui/MarkdownPreview'))
const button = `${UI_THEME_TOKENS.control.singleLine} inline-block rounded border text-xs disabled:opacity-50 ${UI_THEME_TOKENS.button.neutralMuted}`

function loadedProjectionSummary(data?: MissionCodebaseIndex): string | null {
  const projection = data?.index.value.projection
  if (!projection || typeof projection !== 'object' || Array.isArray(projection)) return null
  const inventory = (projection as Record<string, unknown>).inventory
  if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) return null
  const value = inventory as Record<string, unknown>
  if (value.scope !== 'loaded-projection') return null
  const entries = (input: unknown) => Array.isArray(input) ? input.flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const row = item as Record<string, unknown>
    return typeof row.category === 'string' && typeof row.count === 'number' && Number.isInteger(row.count) && row.count >= 0
      ? [`${row.category} ${row.count}`] : []
  }) : []
  const categories = [...entries(value.nodeTypes).slice(0, 4), ...entries(value.nativeBinaryFormats).map(item => `format ${item}`).slice(0, 2)]
  return categories.length ? `Loaded projection top categories: ${categories.join(' · ')}` : 'Loaded projection contains no categorized node types.'
}

function mostConnectedNodeId(graph: GraphData): string | null {
  const degree = new Map<string, number>()
  for (const edge of graph.edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  }
  return [...degree].sort((left, right) => right[1] - left[1]
    || (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))[0]?.[0] ?? graph.nodes[0]?.id ?? null
}

export function MissionGraphExplorer({ graph, span, context = 'mission', onClear, provenance, onExpandNode }: {
  graph: GraphData
  span: TraceSpan | null
  context?: 'mission' | 'codebase'
  onClear?: () => void
  provenance?: AgentMissionProvenanceContext
  onExpandNode?: (nodeId: string, afterEdgeId?: string) => Promise<{ nextCursor: string | null; nodes: number; edges: number }>
}) {
  const [selected, setSelected] = React.useState<string | null>(() => mostConnectedNodeId(graph)), [search, setSearch] = React.useState('')
  const [cursors, setCursors] = React.useState<Record<string, string | null>>({}), [expanding, setExpanding] = React.useState(false)
  const [expansionStatus, setExpansionStatus] = React.useState('')
  const lookup = React.useMemo(() => getCachedGraphLookup({ cacheScope: 'mission-codebase', graphData: graph }), [graph])
  const impact = React.useMemo(() => agentMissionSpanImpact(span, graph, provenance), [span, graph, provenance])
  React.useEffect(() => { if (span) setSelected(impact.nodeIds[0] ?? null) }, [span, impact])
  React.useEffect(() => { setSelected(current => current && graph.nodes.some(node => node.id === current) ? current : mostConnectedNodeId(graph)) }, [graph])
  const node = selected ? lookup?.nodeById.get(selected) : null
  const edges = selected ? lookup?.incidentEdgesByNodeId.get(selected) ?? [] : []
  const contextLabel = span ? `Selected span: ${span.operation}` : context === 'codebase' ? 'Static codebase evidence' : 'Codebase context'
  const contextReason = !span && context === 'codebase'
    ? 'Static source relationships and recognized binary metadata; runtime behavior is unobserved.' : impact.reason
  const hasExpansionPage = selected ? Object.hasOwn(cursors, selected) : false
  const nextCursor = selected ? cursors[selected] : undefined
  const expand = async () => {
    if (!selected || !onExpandNode || expanding) return
    setExpanding(true); setExpansionStatus('')
    try {
      const result = await onExpandNode(selected, nextCursor ?? undefined)
      setCursors(current => ({ ...current, [selected]: result.nextCursor }))
      setExpansionStatus(`${result.nodes} nodes and ${result.edges} relationships loaded${result.nextCursor ? ' · more neighbors available' : ' · direct neighbors complete'}.`)
    } catch (error) { setExpansionStatus(error instanceof Error ? error.message : 'Neighbor expansion unavailable.') }
    finally { setExpanding(false) }
  }
  return <section aria-label="Codebase traversal and context" className="min-w-0 space-y-3">
    <div role="status" aria-label="Codebase context" tabIndex={0} className={`rounded border p-3 text-xs ${WIDGET_SELECTION_SURFACE_CLASS_NAME}`}><p>{contextLabel}</p><p>{contextReason}</p>
      {span && onClear && <button className={`${button} mt-2`} onClick={onClear}>Clear span focus</button>}
    </div>
    <label className="grid gap-1 text-xs">Find a node in this projection
      <input className={`rounded border bg-transparent p-2 ${WIDGET_SELECTION_SURFACE_CLASS_NAME}`} value={search} onChange={event => setSearch(event.target.value)} placeholder="Source path or symbol" />
    </label>
    {search && <ul className="flex max-h-40 flex-wrap gap-2 overflow-auto" aria-label="Matching codebase nodes">
      {graph.nodes.filter(item => `${item.label} ${item.properties['corpus:sourcePath'] ?? ''}`.toLowerCase().includes(search.toLowerCase())).slice(0, 20).map(item =>
        <li key={item.id}><button type="button" className={button} onClick={() => setSelected(item.id)}>{item.label}</button></li>)}
    </ul>}
    {onExpandNode && <div className="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" className={button} disabled={!selected || expanding || hasExpansionPage && nextCursor === null} onClick={() => void expand()}>
        {expanding ? 'Loading neighbors…' : hasExpansionPage ? nextCursor ? 'Load more neighbors' : 'Neighbors loaded' : 'Expand selected node'}
      </button>
      <span>One hop · up to 200 relationships · exact snapshot</span>
      {expansionStatus && <span role="status">{expansionStatus}</span>}
    </div>}
    <React.Suspense fallback={<p role="status">Loading D3…</p>}><GraphInspection graph={graph} selectedNodeId={span && !impact.nodeIds.length ? null : selected} onSelect={setSelected}
      highlightedNodeIds={impact.nodeIds} highlightedEdgeIds={impact.edgeIds}
      rendererControls label="Codebase knowledge graph" description="Indexed sources, symbols and relationships; select a node to inspect source evidence" /></React.Suspense>
    {node && <section aria-label="Selected codebase evidence" className="rounded border p-3 text-xs">
      <h4 className="font-semibold">{node.label} · {node.type}</h4>
      <p className="break-all">Source: {String(node.properties['corpus:sourcePath'] ?? 'Unreported')}</p>
      <p>{edges.length} relationships in this projection</p>
      <ul className="space-y-2 pt-2">{edges.slice(0, 12).map(edge => {
        const otherId = String(edge.source) === node.id ? String(edge.target) : String(edge.source), other = lookup?.nodeById.get(otherId)
        return <li key={edge.id} className="rounded border p-2">
          <button type="button" className="underline" disabled={!other} onClick={() => setSelected(otherId)}>{String(edge.label || edge.type)} → {other?.label ?? otherId}</button>
          <p>{AGENT_GRAPH_CERTAINTY_STYLES[agentGraphEdgeCertainty(edge)].label}</p>
          <p>{String(edge.properties['evidence:explanation'] ?? 'Explanation unreported')}</p>
          <p className="break-all">{String(edge.properties['evidence:sourcePath'] ?? '')} · {String(edge.properties['evidence:ruleId'] ?? '')}</p>
        </li>
      })}</ul>
      {edges.length > 12 && <p>Showing 12 of {edges.length} retained relationships.</p>}
    </section>}
  </section>
}

/** Shared read-only Mission summary used by the dashboard and observability workspace. */
export function AgentMissionDashboardSummary({ trace, codebase, exploring, onExplore, onOpenFile, onOpenView, embedded = false, showHeading = true }: {
  trace: RunTrace
  codebase: { data?: MissionCodebaseIndex; error?: string }
  exploring: boolean
  onExplore: () => void
  onOpenFile: (path: string) => void
  onOpenView?: (view: 'tree' | 'source' | 'evidence') => void
  embedded?: boolean
  showHeading?: boolean
}) {
  const { data, error } = codebase, model = agentMissionOverviewModel(trace, data?.index), files = agentMissionWorkspace(trace, data), source = workflowSourceLink(trace)
  const inventory = loadedProjectionSummary(data)
  return <>
    {(showHeading || source) && <header className="agentic-dashboard-header">
      {showHeading && <DashboardPrimitive kind="heading" level={2}>Codebase → Agent Mission</DashboardPrimitive>}
      {source && <a data-dashboard-primitive="text" className="underline" href={source} target="_blank" rel="noreferrer">Workflow source revision</a>}
    </header>}
    <DashboardCardGrid ariaLabel="Index to observability" headingLevel={4} cards={[
      {
        id: 'index', accent: 'primary', eyebrow: '01 · INDEX',
        title: `${data ? model.sources : 'No linked'} sources`,
        description: data ? `${model.nodes} nodes · ${model.edges} relationships` : error || 'Load a retained codebase graph index.',
        content: data && <>{inventory && <p>{inventory} · counts describe the loaded projection</p>}
          <p>{model.complete ? 'Complete admitted-source index' : 'Partial index'} · {model.parsed} parsed · {model.reused} reused</p></>,
        actions: <button className={button} title="Index manifest" disabled={!data} onClick={() => onOpenFile(`${files.root}/codebase-index.manifest.json`)}>Index manifest</button>,
      },
      {
        id: 'traverse', accent: 'secondary', eyebrow: '02 · TRAVERSE & CONTEXTUALIZE', title: 'Source knowledge graph',
        description: data ? `${model.loadedNodes} of ${model.nodes} nodes · ${model.loadedEdges} of ${model.edges} links${model.truncated ? ' · Connected-first projection' : ' · Complete projection'}` : 'No graph projection available',
        content: 'Start with highly connected nodes, then load exact-snapshot neighbors on demand.',
        actions: <button className={button} title={exploring ? 'Hide codebase explorer' : 'Explore codebase · D3'} disabled={!data} aria-expanded={exploring} onClick={onExplore}>{exploring ? 'Hide codebase explorer' : 'Explore codebase · D3'}</button>,
      },
      {
        id: 'observe', accent: 'success', eyebrow: '03 · OBSERVE & EVALUATE', title: `${trace.status} · ${model.evaluation}`,
        description: `${trace.spans.length}/${trace.total} retained spans · ${numberLabel(model.worktrees)} worktrees${trace.partial ? ' · Partial trace' : ''}`,
        content: `Evaluation score: ${model.evaluationScore}`,
        actions: <><button className={button} onClick={() => onOpenFile(files.manifestPath)}>Mission manifest</button>
          {!embedded && onOpenView && <button className={button} onClick={() => onOpenView('evidence')}>Evaluation evidence</button>}</>,
      },
    ]} />
  </>
}

/** Read-only Mission presentation; no dashboard editor or execution control is mounted. */
export default function AgentMissionDashboardView({ retained, retainedSpanId, onRetainedSpan, provenance, onExpandNode }: {
  retained: MissionDashboardSnapshot
  retainedSpanId?: string | null
  onRetainedSpan?: (id: string | null) => void
  provenance?: AgentMissionProvenanceContext
  onExpandNode?: (nodeId: string, afterEdgeId?: string) => Promise<{ nextCursor: string | null; nodes: number; edges: number }>
}) {
  const [exploring, setExploring] = React.useState(false), [selectedSource, setSelectedSource] = React.useState<string | null>(null)
  const codebase = { data: retained.codebase }, trace = retained.trace
  const selectedSpan = trace.spans.find(span => span.spanId === retainedSpanId) ?? null
  const sourceDocument = agentMissionSourceDocument(trace, selectedSource, retained.codebase)
  return <DashboardCanvasLayout ariaLabel="Mission evidence loop"
    title={<DashboardPrimitive kind="heading" level={1}>Agent Mission</DashboardPrimitive>}
    description={<DashboardPrimitive kind="text">Read-only manifest and codebase evidence. No execution or release authority.</DashboardPrimitive>}
    overview={<AgentMissionDashboardSummary trace={trace} codebase={codebase} exploring={exploring} onExplore={() => setExploring(value => !value)}
      embedded onOpenFile={setSelectedSource} showHeading={false} />}
    sections={exploring || sourceDocument || provenance ? <>
      {exploring && retained.graph && <MissionGraphExplorer graph={retained.graph} span={selectedSpan} onClear={() => onRetainedSpan?.(null)} provenance={provenance} onExpandNode={onExpandNode} />}
      {exploring && !retained.graph && <section aria-label="Codebase projection status">
        <p data-dashboard-primitive="text" role="status">This mission has no retained D3 projection.</p>
      </section>}
      {(sourceDocument || provenance) && <section aria-label="Mission documents and identity">
        {sourceDocument && <DashboardPrimitive kind="disclosure" title={sourceDocument.path}>
          <DashboardPrimitive kind="text">Mission source · read only · no execution or release authority.</DashboardPrimitive>
          <ViewerSurface as="pre" editable={false} data-dashboard-primitive="text" aria-label="Mission source document" className="max-h-96 overflow-auto whitespace-pre-wrap break-all">{sourceDocument.text}</ViewerSurface>
        </DashboardPrimitive>}
        {provenance && <DashboardPrimitive kind="disclosure" title="Source identity">
          <DashboardPrimitive kind="text">Workflow receipts and the codebase snapshot keep their own identities. Static relationships do not prove execution.</DashboardPrimitive>
          <ViewerSurface as="pre" editable={false} data-dashboard-primitive="text" className="max-h-56 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(provenance, null, 2)}</ViewerSurface>
        </DashboardPrimitive>}
      </section>}
    </> : undefined} />
}

/** The project uses the Mission dashboard layout and cards with project-owned content. */
export function AgentMissionProjectDashboard({ trace }: { trace?: RunTrace | null }) {
  const workspaceSource = useAgentMissionProjectSource(!trace)
  const project = agentMissionProjectModel(trace), { plan, source, members } = project
  if (!trace) return <DashboardCanvasLayout ariaLabel="Project dashboard" className="kg-dashboard-content"
    title={<DashboardPrimitive kind="heading" level={1}>{workspaceSource?.title ?? 'Project workspace'}</DashboardPrimitive>}
    description={<DashboardPrimitive kind="text">Read-only workspace source</DashboardPrimitive>}
    overview={workspaceSource && <DashboardCardGrid ariaLabel="Project source" cards={[
      { id: 'document', accent: 'primary', eyebrow: 'Workspace document', title: workspaceSource.title,
        description: workspaceSource.path, content: 'Current workspace contents' },
      ...(workspaceSource.pinned ? [{ id: 'plan', accent: 'secondary' as const, eyebrow: 'Pinned source plan',
        title: workspaceSource.pinned.repository, description: workspaceSource.pinned.path,
        content: workspaceSource.pinned.revision,
        actions: <a className={button} href={workspaceSource.pinned.url} target="_blank" rel="noreferrer">Open source plan</a> }] : []),
    ]} />}
    sections={<>
      <DashboardPrimitive kind="heading" level={2}>Project contents</DashboardPrimitive>
      {workspaceSource ? <React.Suspense fallback={<p role="status">Loading project contents…</p>}>
        <ProjectMarkdownPreview markdownText={workspaceSource.body} activeDocumentPath={workspaceSource.path}
          highlightedLineRange={null} markdownWordWrap markdownPresentationMode={false} markdownTextHighlight={false}
          uiPanelTextFontClass="font-sans" uiPanelMonospaceTextClass="font-mono text-xs" previewOverlayScope="container" />
      </React.Suspense> : <DashboardPrimitive kind="text">Select a workspace document to show its contents, or open an observed mission.</DashboardPrimitive>}
      {workspaceSource && <DashboardPrimitive kind="disclosure" title="Complete source document">
        <pre aria-label="Complete source document" className="max-h-96 overflow-auto whitespace-pre-wrap break-words">{workspaceSource.text}</pre>
      </DashboardPrimitive>}
    </>} />
  return <DashboardCanvasLayout ariaLabel="Project dashboard" className="kg-dashboard-content"
    title={<DashboardPrimitive kind="heading" level={1}>{project.project ?? 'Project workspace'}</DashboardPrimitive>}
    description={<DashboardPrimitive kind="text">Read-only project context · {project.goal ?? 'Goal unreported'}</DashboardPrimitive>}
    overview={<DashboardCardGrid ariaLabel="Project context" cards={[
      { id: 'context', accent: 'primary', eyebrow: 'Project context', title: project.project ?? 'Project unreported',
        description: project.goal ? `Goal · ${project.goal}` : 'Goal unreported', content: `Task · ${project.task ?? 'Unreported'}` },
      { id: 'plan', accent: 'secondary', eyebrow: 'Source plan', title: plan.repository ?? 'Plan repository unreported',
        description: plan.path ?? 'Plan path unreported', content: `Revision · ${plan.revision ?? 'Unreported'}`,
        actions: plan.url ? <a className={button} href={plan.url} target="_blank" rel="noreferrer">Open source plan</a> : undefined },
      { id: 'source', accent: 'success', eyebrow: 'Source repository', title: source.repository ?? 'Repository unreported',
        description: `Revision · ${source.revision ?? 'Unreported'}`, content: `Tree · ${source.tree ?? 'Unreported'}` },
    ]} />}
    sections={<>
      <DashboardPrimitive kind="heading" level={2}>Worktrees</DashboardPrimitive>
      {members.length ? <DashboardCardGrid ariaLabel="Project worktrees" cards={members.map((member, index) => ({
        id: member.id ?? String(index), eyebrow: 'Worktree', title: member.worktree ?? member.id ?? 'Worktree unreported',
        description: member.repository ?? 'Repository unreported',
        content: `Revision · ${member.revision ?? 'Unreported'}`,
      }))} /> : <DashboardPrimitive kind="text">No worktree references reported.</DashboardPrimitive>}
      <DashboardPrimitive kind="disclosure" title="Source references">
        <DashboardPrimitive kind="text">Plan digest · {plan.digest ?? 'Unreported'}</DashboardPrimitive>
        <DashboardPrimitive kind="text">Continuity · {plan.continuity ?? 'Unreported'}</DashboardPrimitive>
        {members.map((member, index) => <DashboardPrimitive key={member.id ?? index} kind="text">
          {member.id ?? 'Worktree'} · {member.manifest ?? 'Manifest unreported'} · {member.digest ?? 'Digest unreported'}
        </DashboardPrimitive>)}
      </DashboardPrimitive>
    </>} />
}
