import { useGraphStore } from '@/hooks/useGraphStore'
import type { CanvasDiagramAuthoringSpec } from '@/features/graph-editor/canvasDiagramPatch'
import type { ChatAssistantToolCall } from './floatingPanelChatStreamParsing'

const DIAGRAM_TOOL_NAMES = new Set([
  'author_diagram',
  'patch_diagram',
  'agentic-graph.author_diagram',
  'agentic_graph_author_diagram',
  'agentic-graph.patch_diagram',
])

type BrowserModelContextTool = {
  name: string
  execute: (args?: Record<string, unknown>) => Promise<unknown> | unknown
}

const readBrowserModelContextTools = (): BrowserModelContextTool[] => {
  if (typeof navigator === 'undefined') return []
  const mc = (navigator as Navigator & { modelContext?: { tools?: Iterable<BrowserModelContextTool> } }).modelContext
  return mc?.tools ? Array.from(mc.tools) : []
}

async function tryInvokeWebMcpTool(name: string, parsedArgs: Record<string, unknown>): Promise<{ matched: boolean; result?: unknown }> {
  let tools = readBrowserModelContextTools()
  let target = tools.find(t => t.name === name)
  if (!target && name.startsWith('agentic-graph.')) {
    const scopeSelector = tools.find(t => t.name === 'agentic-graph.select_local_tool_scope')
    if (scopeSelector) {
      for (const scope of ['graph', 'editor', 'chat']) {
        await scopeSelector.execute({ scope })
        tools = readBrowserModelContextTools()
        target = tools.find(t => t.name === name)
        if (target) break
      }
    }
  }
  if (!target) return { matched: false }
  const result = await target.execute(parsedArgs)
  return { matched: true, result }
}

function coerceToolArgsToSpec(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  parseProviderDiagramSpec: (rawText: string) => CanvasDiagramAuthoringSpec,
): CanvasDiagramAuthoringSpec {
  const defaultMode = toolName.includes('patch') ? 'patch' : undefined
  if (typeof parsedArgs.markdown === 'string' && parsedArgs.markdown.trim()) {
    const spec = parseProviderDiagramSpec(parsedArgs.markdown)
    return { ...spec, mode: (parsedArgs.mode as CanvasDiagramAuthoringSpec['mode']) ?? spec.mode ?? defaultMode }
  }
  if (typeof parsedArgs.mermaid === 'string' && parsedArgs.mermaid.trim()) {
    return {
      mode: (parsedArgs.mode as CanvasDiagramAuthoringSpec['mode']) ?? defaultMode ?? 'replace',
      format: 'mermaid',
      title: typeof parsedArgs.title === 'string' ? parsedArgs.title : undefined,
      mermaid: parsedArgs.mermaid,
    }
  }
  const spec = parseProviderDiagramSpec(JSON.stringify(parsedArgs))
  return { ...spec, mode: spec.mode ?? defaultMode }
}

export async function executeAssistantDiagramToolCalls(
  toolCalls: readonly ChatAssistantToolCall[],
  controller: AbortController,
): Promise<{
  executedCount: number
  appliedDiagram: boolean
  summaries: string[]
}> {
  if (!toolCalls.length) return { executedCount: 0, appliedDiagram: false, summaries: [] }
  let executedCount = 0
  let appliedDiagram = false
  const summaries: string[] = []

  for (const call of toolCalls) {
    const name = String(call.name || '').trim()
    if (!name) continue
    let parsedArgs: Record<string, unknown> = {}
    if (call.arguments?.trim()) {
      try {
        const candidate = JSON.parse(call.arguments)
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsedArgs = candidate as Record<string, unknown>
        }
      } catch {
        continue
      }
    }

    const normalizedLower = name.toLowerCase()
    if (DIAGRAM_TOOL_NAMES.has(normalizedLower)) {
      const webMcpArgs: Record<string, unknown> = { ...parsedArgs }
      if (Array.isArray(webMcpArgs.nodes)) {
        webMcpArgs.nodes = webMcpArgs.nodes.map((n, idx) => {
          if (!n || typeof n !== 'object') return n
          const row = n as Record<string, unknown>
          const rawLabel = String(row.label || row.id || `node-${idx + 1}`)
          const slug = rawLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `node-${idx + 1}`
          const { groupId, ...rest } = row
          return { ...rest, id: String(row.id || slug), ...(groupId && !rest.subgraphId ? { subgraphId: groupId } : {}) }
        })
      }
      if (Array.isArray(webMcpArgs.subgraphs)) {
        webMcpArgs.subgraphs = webMcpArgs.subgraphs.map((sg, idx) => {
          if (!sg || typeof sg !== 'object') return sg
          const row = sg as Record<string, unknown>
          const { memberNodeIds, ...rest } = row
          return { ...rest, id: String(row.id || `sg-${idx + 1}`), ...(memberNodeIds && !rest.nodeIds ? { nodeIds: memberNodeIds } : {}) }
        })
      }
      const webMcpAttempt = await tryInvokeWebMcpTool(
        normalizedLower.startsWith('agentic-graph.') ? name : 'agentic-graph.author_diagram',
        webMcpArgs,
      ).catch(() => ({ matched: false as const, result: undefined }))
      const webMcpRecord = webMcpAttempt.result && typeof webMcpAttempt.result === 'object'
        ? (webMcpAttempt.result as { ok?: unknown; summary?: unknown })
        : null
      if (webMcpAttempt.matched && webMcpRecord?.ok !== false) {
        executedCount += 1
        appliedDiagram = true
        const summaryLabel = typeof webMcpRecord?.summary === 'string' ? webMcpRecord.summary : ''
        summaries.push(summaryLabel || `Applied diagram via ${name}.`)
        continue
      }
      const [{ runCanvasAuthoringTurn }, { parseProviderDiagramSpec, stageDiagramAuthoringSpec }] = await Promise.all([
        import('@/features/graph-editor/canvasAuthoringTurn'),
        import('@/features/graph-editor/canvasDiagramPatch'),
      ])
      const spec = coerceToolArgsToSpec(normalizedLower, parsedArgs, parseProviderDiagramSpec)
      const initial = useGraphStore.getState()
      const result = await runCanvasAuthoringTurn(initial, controller, `Tool ${name}`, async state =>
        stageDiagramAuthoringSpec(state, spec),
      )
      if (spec.format !== 'mermaid') {
        initial.setCanvasRenderMode('2d')
        initial.setCanvas2dRenderer('d3')
      }
      executedCount += 1
      appliedDiagram = true
      summaries.push(result.historyLabel)
      continue
    }

    const genericWebMcp = await tryInvokeWebMcpTool(name, parsedArgs).catch(() => ({ matched: false as const }))
    if (genericWebMcp.matched) {
      executedCount += 1
      summaries.push(`Executed ${name}.`)
    }
  }

  return { executedCount, appliedDiagram, summaries }
}
