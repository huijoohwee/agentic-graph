import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  parseLiveCanvasHeroDemos,
  buildLiveCanvasHeroDemoReply,
  FLIGHT_SIM_HERO_DEMO_SOURCE_PATH,
  LIVE_CANVAS_HERO_DEMO_SOURCE,
} from '@/features/agentic-os/liveCanvasHeroDemoSource'
import { buildLiveCanvasHeroDemoDocument, handoffLiveCanvasHeroDemoHistory, IMAGE_SKETCH_FOLDER } from '@/features/agentic-os/activateLiveCanvasHeroDemo'
import { tryParseMarkdownFrontmatterFlowGraph } from '@/features/parsers/markdownFrontmatterFlowGraph'
import { buildHistoryKey, getCachedChatHistory, putChatHistoryCache } from '@/features/chat/floatingPanelChat/floatingPanelChatRuntime'
import { loadPromptPresetCatalog, isPromptPresetCatalogError } from '@/features/chat/promptPresetCatalog'
import { createPresetWorkspace } from './floatingPanelChatVideoPreset.test'
import { useGraphStore } from '@/hooks/useGraphStore'
import { listDisplayRichMediaOverlayNodes } from '@/lib/render/richMediaSsot'
import { activateLiveCanvasHeroRepositoryDemo } from '@/features/agentic-os/activateLiveCanvasHeroRepositoryDemo'
import { agentGraphResult, SOURCE_BACKED_INVOCATION } from './agentGraphWorkspaceArtifact.test'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { getWorkspaceFs, resetWorkspaceFsForTests } from '@/features/workspace-fs/workspaceFs'
import { isWorkspaceCanonicalDocsMirrorPath, resolveWorkspaceSourceRootPaths } from '@/features/workspace-fs/workspaceSourceRoots'
import { deriveGraphGroups } from '@/components/GraphCanvas/layout/graphGroups'
import { isFlightSimRunReadyDemoActive } from '@/features/workspace-fs/workspaceRunReadyDemos'
import { readNodeSketch } from '@/lib/graph/canvasSketch'
import { extractYamlFrontmatterBlock } from '@/lib/markdown/frontmatter'
import { load as loadYaml } from 'js-yaml'

export async function testLiveCanvasHeroDemoDocumentMatchesConversation(): Promise<void> {
  const demos = parseLiveCanvasHeroDemos(readFileSync(resolve(process.cwd(), '..', LIVE_CANVAS_HERO_DEMO_SOURCE), 'utf8'))
  if (demos.find(demo => demo.id === 'programmatic-drone-flight')?.background !== 'python-drone') {
    throw new Error('The drone preset must preview its native warehouse Canvas')
  }
  const flightSim = demos.find(demo => demo.id === 'flight-sim')
  if (flightSim?.sourcePath !== FLIGHT_SIM_HERO_DEMO_SOURCE_PATH) {
    throw new Error('The Flight Sim demo must reference its single canonical workspace seed')
  }
  const flightSeed = readFileSync(resolve(process.cwd(), '..', flightSim.sourcePath.slice(1)), 'utf8')
  if (!isFlightSimRunReadyDemoActive(flightSim.sourcePath, flightSeed)) {
    throw new Error('The Flight Sim catalog entry must resolve to the source-authored run-ready seed')
  }
  const runtimeReadiness = demos.find(demo => demo.id === 'production-runtime-readiness')
  if (!runtimeReadiness?.demoOnlyPrompt || !runtimeReadiness.demoOnlyPrompt.includes('no model request')) {
    throw new Error('The runtime-readiness option must be a Graph-owned, display-only demo')
  }
  const runtimeDocument = buildLiveCanvasHeroDemoDocument({
    id: runtimeReadiness.id, prompt: runtimeReadiness.demoOnlyPrompt,
  }, runtimeReadiness, 'test-demo-production-runtime-readiness')
  if (!runtimeDocument.text.includes(`prompt_source: ${LIVE_CANVAS_HERO_DEMO_SOURCE}`)) {
    throw new Error('The display-only demo must cite its Graph-owned source, not the shared prompt catalog')
  }
  const sourceBackedPreview = buildLiveCanvasHeroDemoDocument({
    id: 'software-forensics',
    prompt: '/software.forensics @application @working-directory @agent @runtime-proof #reverse-engineering #vcc operation=inspect',
  }, undefined, 'test-demo-software-forensics')
  const sourceBackedGraph = tryParseMarkdownFrontmatterFlowGraph('demo.md', sourceBackedPreview.text)
  if (!sourceBackedGraph || !sourceBackedPreview.text.includes('No model call, remote write, or target execution')
    || !sourceBackedPreview.text.includes('preset_id: software-forensics')
    || sourceBackedGraph.graphData.nodes.some(node => node.properties.command)) {
    throw new Error('A source-backed preset without a Graph-owned example must open as a local, non-executing preview')
  }
  if (isWorkspaceCanonicalDocsMirrorPath(IMAGE_SKETCH_FOLDER) || !resolveWorkspaceSourceRootPaths().some(root => IMAGE_SKETCH_FOLDER.startsWith(root + '/'))) {
    throw new Error('A created sketch must stay visible in Source Files and outside the mirrored docs folder')
  }
  const sketch = demos.find(demo => demo.id === 'canvas-sketch')
  if (!sketch) throw new Error('Sketch on Canvas must have an authored demo')
  const sketchPrompt = '/canvas.project @canvas #canvas\n\nSketch a robot pair-programming with a human'
  const sketchDocument = buildLiveCanvasHeroDemoDocument({ id: sketch.id, prompt: sketchPrompt }, sketch, 'test-demo-canvas-sketch')
  const sketchHeader = extractYamlFrontmatterBlock(sketchDocument.text)
  const sketchView = sketchHeader && loadYaml(sketchHeader.yamlText) as Record<string, unknown>
  const sketchGraph = tryParseMarkdownFrontmatterFlowGraph('demo.md', sketchDocument.text)?.graphData
  if (!sketchView || sketchView.kgCanvas2dRenderer !== 'd3' || sketchView.kgCanvasRenderMode !== '2d'
    || sketchGraph?.nodes.length !== 3 || sketchGraph.edges.length !== 2
    || sketchGraph.nodes.some(node => !readNodeSketch(node))) {
    throw new Error('Sketch Demo must use the native editable D3 sketch authoring path')
  }
  const editedSketch = buildLiveCanvasHeroDemoDocument({ id: sketch.id,
    prompt: '/canvas.project @canvas #canvas\n\nDraw a red circle above a blue square' }, sketch, 'test-demo-edited-sketch')
  const editedGraph = tryParseMarkdownFrontmatterFlowGraph('demo.md', editedSketch.text)?.graphData
  if (editedGraph?.nodes.length !== 2 || editedGraph.nodes.some(node => !readNodeSketch(node))) {
    throw new Error('Edited drawing prompts must use the same native sketch path')
  }
  let rejectedSketch = false
  try { buildLiveCanvasHeroDemoDocument({ id: sketch.id, prompt: '/canvas.project @canvas #canvas\n\nUnrecognized request' }, sketch, 'test-invalid-sketch') }
  catch { rejectedSketch = true }
  if (!rejectedSketch) throw new Error('Unsupported sketch prompts must fail without a Storyboard fallback')
  const catalog = await loadPromptPresetCatalog(await createPresetWorkspace())
  if (isPromptPresetCatalogError(catalog)) throw new Error(catalog.error)
  // The catalog can contain presets without a Graph-authored demo. Verify their local preview too.
  const historyKeys = new Set<string>()
  for (const preset of catalog.presets) {
    const demo = demos.find(value => value.id === preset.id)
    if (!demo) {
      const preview = buildLiveCanvasHeroDemoDocument({ id: preset.id, prompt: preset.prompt }, undefined, `test-preview-${preset.id}`)
      if (!preview.text.includes('No model call, remote write, or target execution')
        || !tryParseMarkdownFrontmatterFlowGraph('demo.md', preview.text)) throw new Error(`Invalid local preview: ${preset.id}`)
      continue
    }
    const prompt = preset.id === 'canvas-sketch' ? preset.prompt : `${preset.prompt}\nUser-edited example constraint.`
    if (demo.sourcePath) {
      const seed = readFileSync(resolve(process.cwd(), '..', demo.sourcePath.slice(1)), 'utf8')
      if (!isFlightSimRunReadyDemoActive(demo.sourcePath, seed)) throw new Error('Invalid canonical demo seed')
      continue
    }
    if (demo.repository) {
      const { restore } = initJsdomHarness()
      const previous = useGraphStore.getState()
      resetWorkspaceFsForTests()
      try {
        let imports = 0
        const result = agentGraphResult()
        result.acquisition = { mode: 'repository-url', repositoryUrl: demo.repository, commitSha: '8'.repeat(40), subpath: '' }
        const options = {
          bridge: { agentGraph: { importRepositoryUrl: async (url: string) => {
            if (url !== demo.repository) throw new Error('Demo must import its authored URL')
            imports += 1
            return result
          } }, materializeAgentGraphImport: async () => { throw new Error('Demo must keep its document local') } },
          resolveMcpInvocation: async () => ({ invocation: SOURCE_BACKED_INVOCATION }),
        }
        await activateLiveCanvasHeroRepositoryDemo({ id: preset.id, prompt }, demo, options)
        const active = useGraphStore.getState()
        const key = buildHistoryKey(active.graphData)
        const messages = getCachedChatHistory(key)
        if (imports !== 1 || active.canvas2dRenderer !== 'd3' || !active.markdownDocumentName?.endsWith('/demo.md')
          || !active.markdownDocumentName.startsWith('notes/demos/launch-copilot/')
          || !active.markdownDocumentText?.includes('8'.repeat(40)) || !active.markdownDocumentText?.includes(prompt)
          || messages?.length !== 2 || !active.markdownDocumentText.includes(messages[1].content)
          || active.graphData?.nodes[0]?.id !== 'repo:alpha' || active.graphData?.edges[0]?.id !== 'edge:alpha-beta'
          || deriveGraphGroups(active.graphData).length !== 1) throw new Error('Repository Demo must activate the native graph, document and matching Chat')
        const text = active.markdownDocumentText
        const name = active.markdownDocumentName
        active.setGraphData({ type: 'Graph', nodes: [], edges: [] })
        await active.setActiveMarkdownDocument({ name, text, applyToGraph: true })
        if (buildHistoryKey(useGraphStore.getState().graphData) !== key || useGraphStore.getState().graphData?.edges[0]?.id !== 'edge:alpha-beta') {
          throw new Error(`Reopening demo.md must preserve its source graph and conversation identity: ${JSON.stringify({ key, actual: buildHistoryKey(useGraphStore.getState().graphData), edge: useGraphStore.getState().graphData?.edges[0]?.id, name: useGraphStore.getState().markdownDocumentName })}`)
        }
        putChatHistoryCache(key, [])
        await activateLiveCanvasHeroRepositoryDemo({ id: preset.id, prompt }, demo, options)
        if (buildHistoryKey(useGraphStore.getState().graphData) === key || getCachedChatHistory(key)?.length !== 0) {
          throw new Error('A new repository Demo must not replace an earlier conversation')
        }
        const beforeFailure = useGraphStore.getState().graphData
        let rejected = false
        try { await activateLiveCanvasHeroRepositoryDemo({ id: preset.id, prompt }, demo, { ...options,
          bridge: { agentGraph: { importRepositoryUrl: async () => { throw new Error('Host unavailable') } } },
        }) } catch { rejected = true }
        if (!rejected || useGraphStore.getState().graphData !== beforeFailure) throw new Error('Import failure must preserve the current graph without an example fallback')
        const fs = await getWorkspaceFs()
        if (!(await fs.listEntries()).some(entry => entry.path.startsWith('/notes/codebase-graph/'))) throw new Error('Native source projection must persist in the workspace')
      } finally { useGraphStore.setState(previous, true); resetWorkspaceFsForTests(); restore() }
      continue
    }
    const { text, messages } = buildLiveCanvasHeroDemoDocument({ id: preset.id, prompt }, demo, `test-demo-${preset.id}`)
    if (messages.length !== 2 || messages[0].content !== prompt || messages[1].content !== buildLiveCanvasHeroDemoReply(demo)
      || !text.includes(messages[1].content) || !text.includes(prompt)) throw new Error('Document and conversation must share the exact prompt and example response')
    const parsed = tryParseMarkdownFrontmatterFlowGraph('demo.md', text)
    if (preset.id === 'canvas-sketch') {
      if (!parsed || parsed.graphData.nodes.some(node => !readNodeSketch(node))) throw new Error('Catalog sketch must remain editable')
    } else {
      if (!parsed || parsed.graphData.nodes.length !== demo.outputs.length + 1) throw new Error(`Demo must parse the selected output graph: ${preset.id}`)
      if (listDisplayRichMediaOverlayNodes({ nodes: parsed.graphData.nodes, renderMediaAsNodes: false,
        canvasRenderMode: '2d', canvas2dRenderer: 'storyboard', poolMax: 24 }).length !== parsed.graphData.nodes.length) {
        throw new Error('Example panels must remain visible when the previous physics view hid rich media')
      }
      for (const output of demo.outputs) {
        if (!parsed.graphData.nodes.some(node => node.properties.output === output.text)) throw new Error(`Missing example output: ${output.title}`)
      }
      if (parsed.graphData.nodes.some(node => node.properties.command)) throw new Error('Demo output nodes must not execute')
    }
    const previous = useGraphStore.getState()
    let key: string
    try {
      if (preset.id === 'canvas-sketch') useGraphStore.setState({ canvasRenderMode: '2d', canvas2dRenderer: 'storyboard' })
      const activated = await previous.setActiveMarkdownDocument({ name: `demos/test-demo-${preset.id}/demo.md`, text,
        applyToGraph: true, applyViewPreset: preset.id === 'canvas-sketch' })
      if (!activated) throw new Error('Native workspace activation failed')
      if (preset.id === 'canvas-sketch' && useGraphStore.getState().canvas2dRenderer !== 'd3') {
        throw new Error('Sketch Demo must restore the native D3 view when opened from Storyboard')
      }
      key = buildHistoryKey(useGraphStore.getState().graphData)
      handoffLiveCanvasHeroDemoHistory(`test-demo-${preset.id}`, text, messages)
      if (getCachedChatHistory(key)?.length !== 2) throw new Error('Demo must seed the native Chat history')
      putChatHistoryCache(key, [])
      if (getCachedChatHistory(key)?.length !== 0) throw new Error('Demo must respect a later Clear action')
    } finally { useGraphStore.setState(previous, true) }
    if (historyKeys.has(key)) throw new Error('Demo conversations must not share history across presets')
    historyKeys.add(key)
    if ((demo.background === 'xr-physics') !== (preset.id === 'xr-physics')) throw new Error('Only Physics Playground owns the physics background')
  }
}

export function testLiveCanvasHeroDemoSourceRejectsInvalidRecords(): void {
  const text = readFileSync(resolve(process.cwd(), '..', LIVE_CANVAS_HERO_DEMO_SOURCE), 'utf8')
  for (const invalid of [text.replace('demo_only: true', 'demo_only: false'), text.replace('id: launch-copilot', 'id: xr-physics'),
    text.replace('repository: https://github.com/anthropics/commerce-agents', 'repository: file:///tmp/private'),
    text.replace('background: xr-physics', 'background: https://example.com'),
    text.replace('background: python-drone', 'background: xr-physics'),
    text.replace('background: xr-physics', 'background: python-drone'), 'x'.repeat(40_001)]) {
    let rejected = false
    try { parseLiveCanvasHeroDemos(invalid) } catch { rejected = true }
    if (!rejected) throw new Error('Invalid source must not become a demo')
  }
  for (const invalid of [
    text.replace('/docs/workspace-seeds/agentic-graph-game-flight-sim-demo.md', '/docs/other-flight.md'),
    text.replace('id: flight-sim', 'id: other-demo'),
  ]) {
    let rejected = false
    try { parseLiveCanvasHeroDemos(invalid) } catch { rejected = true }
    if (!rejected) throw new Error('Flight Sim must not admit copied or alternate seed paths')
  }
}
