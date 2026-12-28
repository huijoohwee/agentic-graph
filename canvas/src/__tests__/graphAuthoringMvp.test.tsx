import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { useGraphStore } from '@/hooks/useGraphStore'
import { commitCanvasAuthoring } from '@/hooks/store/commitCanvasAuthoring'
import { canUndoCanvasTurn, runCanvasAuthoringTurn } from '@/features/graph-editor/canvasAuthoringTurn'
import { defaultStyle } from '@/features/graph-editor/canvasSketchFigures'
import { stageSketchPrompt } from '@/features/graph-editor/canvasSketchPrompt'
import { createStroke, readNodeSketch } from '@/lib/graph/canvasSketch'
import { captureSketchPositions, keepsDrawingView, readDrawingScene } from '@/components/GraphCanvas/layers/nodeSketch'
import { isCanvasDrawingRequest, readCanvasDrawingRequest, isStructuredDiagramAuthoringPrompt } from '@/features/chat/promptPresetInvocation'
import { stageCanvasReply, stageFlow } from '@/features/graph-editor/canvasAuthoringFlow'
import { submitCanvasProjection } from '@/features/chat/floatingPanelChat/canvasProjectionSubmit'
import type { ChatMessage } from '@/features/chat/FloatingPanelChatSections'
import { parseChatHistory } from '@/features/chat/floatingPanelChat/useFloatingPanelChatHistory'
import { authorCanvasTool, foldSketchCells } from '@/features/graph-editor/authorCanvasTool'
import { isWorkspaceGraphMutationBlocked } from '@/features/workspace-table/workspaceTableSsot'
import { registerWorkspaceSceneMetadataEditor } from '@/features/workspace-table/workspaceSceneMetadataAuthoring'
import { listGatewayPresets, selectGatewayPreset } from '@/features/chat/gatewayPresetCatalog'
import { buildAppBuilderDraft } from '@/features/app-building/appBuilderDraft'
import { APP_BUILDER_PREVIEW_SANDBOX, buildAppBuilderPreviewSrcDoc } from '@/features/app-building/appBuilderReview'
import { parseAppBuilderSpec } from '@/features/app-building/appBuilderSpec'
import { readSubgraphs } from '@/lib/graph/subgraphs'
import { canvasTools } from 'agentic-design-system/react/panels'

const sourceHash = (text: string | null) => createHash('sha256').update(text ?? '').digest('hex')
const blank = { type: 'Graph', nodes: [], edges: [] }
const store = useGraphStore

export async function testGraphAuthoringMvp() {
  const previous = store.getState()
  let settled = true
  const unregister = registerWorkspaceSceneMetadataEditor(() => ({ path: '/authoring.md', text: store.getState().markdownDocumentText ?? '', settled }))
  const reset = () => store.setState({ graphData: blank, history: [], historyIndex: -1, sourceFiles: [], workspaceViewMode: 'canvas',
    markdownDocumentName: null, markdownDocumentText: '', canvasAuthoringTurn: null, workspaceGraphMutationBlockUntilMs: 0,
    markdownWorkspaceIndexingInFlight: false, workspaceGraphMutationLayoutLockActive: false })
  try {
    reset()
    const brief = `Field ledger app\n\n\`\`\`app-spec\nschema: agentic-graph/app-builder-spec/v1\ntitle: Field Ledger\nauthentication: device-local\ndatabase: indexeddb\nbackend: local-worker\nentity:\n  name: Entry\n  fields:\n    - {key: name, label: Name, type: text, required: true}\n    - {key: category, label: Category, type: choice, options: [Draft, Active, Archived]}\n    - {key: duedate, label: Due date, type: date}\n    - {key: confirmed, label: Confirmed, type: boolean}\n\`\`\``
    const diagramText = 'flow:\n  nodes:\n    - {id: auth, label: Sign in}\n    - {id: edit, label: Edit entry}\n    - {id: review, label: Review changes}\n  edges:\n    - {id: next, source: auth, target: edit}\n    - {id: review, source: edit, target: review}\n'
    const parsedSpec = parseAppBuilderSpec(brief)
    assert.equal(parsedSpec.entityName, 'Entry')
    assert.deepEqual(parsedSpec.fields.map(field => field.type), ['text', 'choice', 'date', 'boolean'])
    assert.throws(() => parseAppBuilderSpec(brief.replace('device-local', 'hosted-oauth')), /Only device-local/)
    assert.throws(() => parseAppBuilderSpec(brief.replace('label: Name', 'label: *shared')), /contains aliases/u)
    const fullStack = await buildAppBuilderDraft({ brief, diagramRef: { workspacePath: '/local/flow.md', digest: sourceHash(diagramText) }, diagramText })
    if (fullStack.ok === false) throw new Error(fullStack.failure.message)
    const hostileBrief = brief.replace('title: Field Ledger', 'title: "<img src=x onerror=alert(1)>"')
      .replace('label: Name', 'label: "<img src=x onerror=alert(1)>"')
      .replace('options: [Draft, Active, Archived]', 'options: ["<svg onload=alert(1)>", Active, Archived]')
    const escapedDraft = await buildAppBuilderDraft({ brief: hostileBrief, diagramRef: { workspacePath: '/local/flow.md', digest: sourceHash(diagramText) }, diagramText })
    if (escapedDraft.ok === false) throw new Error(escapedDraft.failure.message)
    const escapedHtml = escapedDraft.value.files.find(file => file.path === 'index.html')!.text
    const escapedClient = escapedDraft.value.files.find(file => file.path === 'app.js')!.text
    assert.match(escapedHtml, /<title>&lt;img src=x onerror=alert\(1\)&gt;<\/title>/u)
    assert.match(escapedClient, /&lt;img src=x onerror=alert\(1\)&gt;/u)
    assert.match(escapedClient, /&lt;svg onload=alert\(1\)&gt;/u)
    assert.doesNotMatch(escapedClient, /<img src=x onerror=|<svg onload=/u)
    assert.equal(fullStack.value.moduleCount, 8)
    assert.ok(fullStack.value.bytes <= 80_000)
    assert.deepEqual(fullStack.value.files.map(file => file.path), ['index.html', 'app.css', 'app.js', 'sw.js', 'manifest.webmanifest', 'icon.svg', '_headers', 'source-manifest.json'])
    const generatedClient = fullStack.value.files.find(file => file.path === 'app.js')!.text
    const generatedBackend = fullStack.value.files.find(file => file.path === 'sw.js')!.text
    const generatedHeaders = fullStack.value.files.find(file => file.path === '_headers')!.text
    assert.match(generatedClient, /new MessageChannel\(\)/)
    for (const operation of ['create', 'list', 'update', 'delete']) assert.match(generatedClient, new RegExp(`op==='${operation}'`))
    assert.match(generatedBackend, /indexedDB\.open/)
    assert.match(generatedBackend, /PBKDF2/)
    assert.match(generatedBackend, /cached&&cached\.expiresAt>Date\.now\(\)/)
    assert.match(generatedBackend, /sessions\.delete\(token\)/)
    assert.match(generatedBackend, /source\.url/)
    assert.match(generatedHeaders, /\/sw\.js[\s\S]*connect-src 'self'/)
    for (const source of [generatedClient, generatedBackend]) {
      assert.doesNotMatch(source, /\beval\s*\(|new\s+Function\s*\(|\bimport\s*\(/)
      assert.doesNotMatch(source, /https?:\/\//)
    }
    const preview = buildAppBuilderPreviewSrcDoc(fullStack.value.files)
    assert.equal(APP_BUILDER_PREVIEW_SANDBOX, 'allow-scripts allow-forms')
    assert.doesNotMatch(APP_BUILDER_PREVIEW_SANDBOX, /allow-same-origin/u)
    assert.match(preview, /Sandbox preview/)
    assert.match(preview, /worker-src 'none'/)
    assert.match(preview, /connect-src 'none'/)
    assert.match(preview, /form-action 'none'/)
    assert.doesNotMatch(preview, /icon\.svg/u)
    assert.match(preview, /\.workflow/)
    assert.match(preview, /const SPEC=/)
    const catalog = await listGatewayPresets()
    assert.ok(catalog.ok)
    const initialSketch = { ...store.getState(), documentStructureBaselineLock: false }
    const prompt = 'Sketch a robot pair-programming with a human'
    assert.ok(isCanvasDrawingRequest(prompt))
    assert.equal(readCanvasDrawingRequest('/canvas.project #canvas @canvas ' + prompt), prompt)
    assert.equal(readCanvasDrawingRequest('/canvas.project @other #canvas ' + prompt), null)
    assert.equal(readCanvasDrawingRequest('/canvas.project @source.frontmatter @source.body @canvas #canvas\n---\nflow: {}'), null)
    assert.equal(isCanvasDrawingRequest('Draw a conclusion about this graph'), false)
    const scene = stageSketchPrompt(initialSketch, prompt)
    assert.equal(scene.graph.nodes.length, 3)
    assert.equal(scene.graph.edges.length, 2)
    assert.ok(scene.graph.edges.every(e => e.label === '' && e.properties?.relation === 'codes at'))
    assert.ok(scene.graph.nodes.every(n => readNodeSketch(n)!.marks.length >= 6))
    assert.equal(scene.historyLabel, 'Added 3 nodes, 2 edges, 1 group · Pair programming')
    const shapes = stageSketchPrompt(initialSketch, 'Draw a red circle above a blue square')
    assert.deepEqual(shapes.graph.nodes.map(n => readNodeSketch(n)!.marks[0].fill), ['#e88378', '#74a7d3'])
    assert.ok(shapes.graph.nodes[0].y! < shapes.graph.nodes[1].y!)
    const path = stageSketchPrompt(initialSketch, 'Draw path "Wave": M4 40 Q30 8 60 40 T116 40')
    assert.equal(path.graph.nodes[0].label, 'Wave')
    assert.equal(readNodeSketch(path.graph.nodes[0])!.marks[0].d, 'M4 40 Q30 8 60 40 T116 40')
    assert.ok(!Object.hasOwn(path.graph.nodes[0].properties ?? {}, 'properties'))
    assert.throws(() => stageSketchPrompt(initialSketch, 'Draw path: M1 2 Q3 4'), /vector path/)
    const branch = stageSketchPrompt(initialSketch, 'Diagram Draft → Review → Ship; Review → Revise')
    assert.equal(branch.graph.nodes.length, 4)
    assert.equal(branch.graph.edges.length, 3)
    const branchingPrompt = 'Diagram Intake → Review; Review -[approved]-> Publish; Review -[rejected]-> Revise; Revise → Review'
    assert.equal(isStructuredDiagramAuthoringPrompt(branchingPrompt), false)
    const branching = stageSketchPrompt(initialSketch, branchingPrompt)
    assert.deepEqual(branching.graph.nodes.map(node => node.label), ['Intake', 'Review', 'Publish', 'Revise'])
    assert.deepEqual(branching.graph.edges.map(edge => edge.label), ['next', 'approved', 'rejected', 'next'])
    const [, review, publish, revise] = branching.graph.nodes
    assert.equal(branching.graph.edges[2].source, review!.id)
    assert.equal(branching.graph.edges[3].target, review!.id)
    assert.equal(publish!.x, revise!.x)
    assert.notEqual(publish!.y, revise!.y)
    const quoted = stageSketchPrompt(initialSketch, 'Diagram "Research; notes" → "Review → approve"')
    assert.deepEqual(quoted.graph.nodes.map(node => node.label), ['Research; notes', 'Review → approve'])
    assert.equal(stageSketchPrompt(initialSketch, 'Diagram Draft then Review').graph.edges.length, 1)
    assert.throws(() => stageSketchPrompt(initialSketch, 'Diagram A →'), /step names/)
    assert.throws(() => stageSketchPrompt(initialSketch, 'Diagram A -[yes]-> B; A -[no]-> B'), /conflicting labels/)
    assert.throws(() => stageSketchPrompt(initialSketch, 'Diagram "Unclosed → B'), /step names/)

    assert.throws(() => stageSketchPrompt(initialSketch, 'Draw a robot with a giraffe'), /Try/)
    assert.throws(() => createStroke(Array(129).fill([1, 2])), /128/)
    const stroke = stageSketchPrompt(initialSketch, 'Draw a line from (10,20) to (50,30)')
    assert.equal(readNodeSketch(stroke.graph.nodes[0])!.caption, false)
    const bad = { marks: [{ d: 'M1 2L3 4', fill: 'url(other)', stroke: 'none', width: 2 }], caption: false }
    assert.equal(readNodeSketch({ ...stroke.graph.nodes[0], properties: { 'visual:sketch': bad } }), null)
    const flowStarterIds = new Set(['canvas-process', 'canvas-dependency', 'canvas-sequence', 'canvas-decision'])
    const starters = catalog.presets.filter(preset => preset.authoringStarter && flowStarterIds.has(preset.id))
    assert.equal(starters.length, flowStarterIds.size)
    const bodies = join(dirname(createRequire(import.meta.url).resolve('agentic-gateway/catalog/index.json')), 'bodies')
    let reply = ''
    for (const preset of starters) {
      const item = await selectGatewayPreset(preset.id, async digest => readFileSync(join(bodies, digest + '.txt'), 'utf8'))
      assert.ok(item.ok)
      reply = item.prompt.slice(item.prompt.indexOf('\n')).trimStart()
      assert.ok(stageFlow(null, reply).graph.nodes.length)
    }
    assert.equal((await selectGatewayPreset(starters[0].id, async () => 'stale')).ok, false)
    assert.equal(store.getState().markdownDocumentText, '')
    assert.equal(store.getState().historyIndex, -1)
    const request = '/canvas.project @source.frontmatter @source.body @canvas\n' + reply
    const controller = new AbortController()
    let input = request
    let messages: ChatMessage[] = []
    let busyToasts = 0
    const args = {
      input, historyKey: 'authoring-test', abortRef: { current: controller },
      setMessages: (next: React.SetStateAction<ChatMessage[]>) => { messages = typeof next === 'function' ? next(messages) : next },
      setInput: (next: React.SetStateAction<string>) => { input = typeof next === 'function' ? next(input) : next },
    }
    const initial = store.getState()
    const sending = submitCanvasProjection(args, { ...initial, upsertUiToast: () => { busyToasts++ } }, controller)
    assert.deepEqual(messages.map(message => message.role), ['user', 'assistant'])
    assert.equal(messages[0].content, request)
    const pendingId = messages[1].id
    await sending
    assert.equal(messages.length, 2)
    assert.equal(messages[1].id, pendingId)
    assert.equal(messages[1].canvasHistoryEntryId, store.getState().history.at(-1)?.id)
    assert.equal(busyToasts, 0)
    assert.equal(input, '')
    reset()
    const origin = store.getState()
    const before = sourceHash(origin.markdownDocumentText)
    const result = await runCanvasAuthoringTurn(origin, new AbortController(), 'Apply diagram', async state => {
      assert.ok(isWorkspaceGraphMutationBlocked(store.getState()))
      return stageCanvasReply(state, reply)
    })
    assert.equal(store.getState().historyIndex, 1)
    const committed = store.getState()
    assert.equal(result.historyEntryId, committed.history[committed.historyIndex].id)
    assert.equal(result.historyLabel, committed.history[committed.historyIndex].label)
    assert.ok(canUndoCanvasTurn(committed, result.historyEntryId))
    assert.ok(!canUndoCanvasTurn({ ...committed, markdownDocumentText: 'Uncommitted edit' }, result.historyEntryId))
    assert.ok(!canUndoCanvasTurn({ ...committed, markdownDocumentName: 'another.md' }, result.historyEntryId))
    assert.ok(!canUndoCanvasTurn({ ...committed, graphDataRevision: committed.graphDataRevision + 1 }, result.historyEntryId))
    const receipt = { id: 'receipt', role: 'assistant', content: result.historyLabel, canvasHistoryEntryId: result.historyEntryId }
    assert.deepEqual(parseChatHistory([receipt]), [receipt])
    assert.equal(parseChatHistory([{ ...receipt, canvasHistoryEntryId: {} }])?.[0].canvasHistoryEntryId, undefined)
    assert.equal(parseChatHistory([{ id: 'pending', role: 'assistant', content: 'Applying diagram…', canvasPending: true }])?.[0].content, 'Diagram submission interrupted.')
    store.getState().undoHistory()
    assert.equal(sourceHash(store.getState().markdownDocumentText), before)
    store.getState().redoHistory()
    assert.equal(store.getState().markdownDocumentText, result.text)
    assert.equal(Object.keys(canvasTools).length, 5)
    const renderer = store.getState().canvas2dRenderer
    store.getState().setGraphEditorToolId('node')
    assert.equal(store.getState().graphEditorToolId, 'node')
    assert.equal(store.getState().canvas2dRenderer, renderer)
    const initialCount = result.graph.nodes.length
    await authorCanvasTool({ tool: 'node', x: 49, y: 78 })
    const newNode = store.getState().graphData!.nodes.at(-1)!
    const first = result.graph.nodes[0]!.id
    assert.equal(store.getState().graphData!.nodes.length, initialCount + 1)
    await authorCanvasTool({ tool: 'edge', source: first, target: newNode.id })
    await authorCanvasTool({ tool: 'subgraph', members: [first, newNode.id] })
    const reloaded = stageFlow(null, store.getState().markdownDocumentText!).graph
    assert.ok(reloaded.edges.some(edge => edge.source === first && edge.target === newNode.id))
    assert.ok(readSubgraphs(reloaded).some(group => group.memberNodeIds.includes(newNode.id)))
    assert.ok(!canUndoCanvasTurn(store.getState(), result.historyEntryId))
    store.getState().updateNode(first, { label: 'Edited in an untitled diagram' })
    assert.equal(stageFlow(null, store.getState().markdownDocumentText!).graph.nodes.find(node => node.id === first)?.label, 'Edited in an untitled diagram')
    const historyIndex = store.getState().historyIndex
    await assert.rejects(runCanvasAuthoringTurn(store.getState(), new AbortController(), 'Invalid', async state => stageCanvasReply(state, 'broken')), /flow/)
    assert.equal(store.getState().historyIndex, historyIndex)
    // Each drawing edit is one saved step, and a property edit between them never forks or bloats the drawing.
    reset()
    const drawn = () => stageFlow(null, store.getState().markdownDocumentText!).graph
    const figure = (id: string) => drawn().nodes.find(node => node.id === id)!
    const box = await authorCanvasTool({ tool: 'rectangle', frame: { x: 100, y: 80, width: 200, height: 120 }, style: { ...defaultStyle, fill: 'tint', opacity: .5 } }) as string
    assert.deepEqual([figure(box).x, figure(box).y, figure(box).properties!['visual:opacity']], [100, 80, .5])
    const note = await authorCanvasTool({ tool: 'note', frame: { x: 500, y: 80, width: 180, height: 140 }, style: defaultStyle }) as string
    assert.equal(figure(note).properties!['visual:hideLabel'], false)
    await authorCanvasTool({ tool: 'edge', source: box, target: note })
    store.getState().updateNode(box, { label: 'Named' })
    const expanded = store.getState().markdownDocumentText!
    const folded = foldSketchCells(expanded)
    assert.match(expanded, /visual:sketch["']?: \{key:/)
    assert.ok(folded.length < expanded.length)
    assert.deepEqual(stageFlow(null, folded).graph.nodes.map(node => [node.id, node.label, node.x, node.properties?.['visual:width']]),
      drawn().nodes.map(node => [node.id, node.label, node.x, node.properties?.['visual:width']]))
    await authorCanvasTool({ tool: 'restyle', ids: [box], change: { color: '#e88378', line: 'dashed' } })
    assert.deepEqual([figure(box).label, readNodeSketch(figure(box))!.marks[0].stroke, readNodeSketch(figure(box))!.marks[0].dash], ['Named', '#e88378', 'dashed'])
    await authorCanvasTool({ tool: 'move', id: box, x: 40, y: 300 })
    const steps = store.getState().historyIndex
    await authorCanvasTool({ tool: 'move', id: box, x: 40.2, y: 300 })
    assert.equal(store.getState().historyIndex, steps, 'a click without a drag is not an edit')
    const copies = await authorCanvasTool({ tool: 'duplicate', ids: [box, note] }) as string[]
    assert.deepEqual([figure(copies[0]).x, figure(copies[0]).y], [64, 324])
    assert.equal(drawn().edges.length, 2)
    await authorCanvasTool({ tool: 'erase', ids: [box] })
    assert.deepEqual([drawn().nodes.length, drawn().edges.length], [3, 1])
    store.getState().undoHistory()
    assert.deepEqual([figure(box).x, figure(box).y, drawn().edges.length], [40, 300, 2])
    // Text is a drawn figure: it stays where it was placed, and color and fill reach the visible label.
    store.getState().setFitToScreenMode(true)
    const text = await authorCanvasTool({ tool: 'text', frame: { x: -300, y: 40, width: 160, height: 40 }, style: defaultStyle }) as string
    assert.equal(store.getState().fitToScreenMode, false, 'an edit by hand ends Fit to screen')
    const label = () => [figure(text).properties!['visual:labelColor'], figure(text).properties!['visual:hideLabel']]
    assert.deepEqual([figure(text).x, figure(text).y, ...label()], [-300, 40, defaultStyle.color, false])
    const placed = [{ ...figure(text) }]
    const restore = captureSketchPositions(placed)!
    Object.assign(placed[0], { x: 470, y: 0 })
    restore()
    assert.deepEqual([placed[0].x, placed[0].fx], [-300, -300])
    await authorCanvasTool({ tool: 'restyle', ids: [text], change: { color: '#e88378', width: 8, line: 'dashed' } })
    assert.deepEqual([label()[0], readNodeSketch(figure(text))!.marks[0].width, readNodeSketch(figure(text))!.marks[0].dash], ['#e88378', 0, undefined])
    await authorCanvasTool({ tool: 'restyle', ids: [text], change: { color: '#384552', fill: 'solid' } })
    assert.equal(label()[0], '#ffffff', 'text stays readable on a solid fill')
    // Editing a drawing keeps the view. Opening one, or adding a figure out of sight, still fits it.
    const at = (id: string, x: number) => ({ id, label: id, type: 'Sketch', x, y: 50, properties: { 'visual:sketch': {} } })
    const keeps = (before: ReturnType<typeof at>[] | null, after: ReturnType<typeof at>[], touched = false, from = 'a.md') => keepsDrawingView({
      previous: before && readDrawingScene(from, before), next: readDrawingScene('a.md', after), nodes: after,
      view: { k: 1, x: 0, y: 0 }, width: 400, height: 300, touched })
    const [one, two, far] = [at('one', 50), at('two', 90), at('far', 4000)]
    assert.deepEqual([keeps([one], [one, two]), keeps([one, two], [one]), keeps([one], []), keeps([far], [far]), keeps([], [one], true)], Array(5).fill(true))
    assert.deepEqual([keeps(null, [one]), keeps([], [one]), keeps([one], [one, far]), keeps([one], [two]), keeps([one], [one], false, 'b.md')], Array(5).fill(false))
    await assert.rejects(authorCanvasTool({ tool: 'erase', ids: ['missing'] }), /Select a drawn figure/)
    for (const refusal of ['cancel', 'switch', 'changed draft', 'stale source']) {
      reset()
      store.setState({ workspaceViewMode: 'editor', markdownDocumentName: '/authoring.md' })
      const controller = new AbortController()
      let finish!: () => void
      const untilReply = new Promise<void>(resolve => { finish = resolve })
      const pending = runCanvasAuthoringTurn(store.getState(), controller, 'Pending', async () => { await untilReply; return result })
      const token = store.getState().canvasAuthoringTurn!
      if (refusal === 'cancel') controller.abort()
      if (refusal === 'switch') store.setState({ markdownDocumentName: '/other.md', markdownDocumentText: 'Other bytes' })
      if (refusal === 'changed draft') settled = false
      if (refusal === 'stale source') store.setState({ markdownDocumentText: 'New bytes' })
      const expected = sourceHash(store.getState().markdownDocumentText)
      finish()
      await assert.rejects(pending)
      assert.equal(store.getState().canvasAuthoringTurn, null)
      assert.equal(commitCanvasAuthoring(token, reply, result.graph, 'Late delivery'), false)
      assert.equal(store.getState().historyIndex, -1)
      assert.equal(sourceHash(store.getState().markdownDocumentText), expected)
      settled = true
    }
  } finally { unregister(); store.setState(previous, true) }
}
