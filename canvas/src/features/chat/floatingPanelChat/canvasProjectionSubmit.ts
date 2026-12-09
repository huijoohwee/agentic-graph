import type { FloatingPanelChatSubmitArgs } from './floatingPanelChatSubmitTypes'
import type { ChatMessage } from '../FloatingPanelChatSections'
import { getCachedChatHistory, putChatHistoryCache } from './floatingPanelChatRuntime'
import type { GraphState } from '@/hooks/store/types'
import { createId } from '@/lib/id'
import {
  readCanvasDiagramRefinementRequest,
  readCanvasDrawingRequest,
  resolveEditedCanvasPresetBody,
} from '../promptPresetInvocation'
import { applyCanvasAuthoringReply } from '../chatAgenticOsCanvasApply'
import type { CanvasDiagramAuthoringSpec } from '@/features/graph-editor/canvasDiagramPatch'

const pendingCancels = new Map<string, AbortController>()

export function cancelCanvasProjection(actionId: string): boolean {
  const controller = pendingCancels.get(actionId)
  if (!controller || controller.signal.aborted) return false
  controller.abort()
  return true
}

const hasActiveEditableDiagram = (state: GraphState): boolean =>
  Boolean(state.graphData?.nodes?.length) || /(?:^|\n)flow\s*:|```mermaid/i.test(String(state.markdownDocumentText || ''))

export async function submitCanvasProjection(
  args: Pick<FloatingPanelChatSubmitArgs, 'input' | 'historyKey' | 'abortRef' | 'setMessages' | 'setInput'>,
  initial: GraphState,
  controller: AbortController,
  generate?: (prompt: string) => Promise<string[][]>,
  generateSpec?: (prompt: string, state: GraphState) => Promise<CanvasDiagramAuthoringSpec>,
) {
  const request = args.input
  const drawingPrompt = readCanvasDrawingRequest(request)
    ?? readCanvasDiagramRefinementRequest(request, hasActiveEditableDiagram(initial))
  const drawing = drawingPrompt !== null
  const reply = drawingPrompt ?? request.trimStart().split(/\r?\n/).slice(1).join('\n').trimStart()
  const isCanvasProjectPreset = /^\s*\/canvas\.project\b/i.test(request)
  const generatePaths = drawing && isCanvasProjectPreset ? generate : undefined
  const activeGenerateSpec = drawing && !isCanvasProjectPreset ? generateSpec : undefined
  const prompt = (generatePaths || activeGenerateSpec) && isCanvasProjectPreset
    ? await resolveEditedCanvasPresetBody(reply)
    : reply
  controller.signal.throwIfAborted()
  const submitted = prompt === reply ? request : request.trimEnd().slice(0, -reply.length) + prompt
  if (submitted !== request) args.setInput(current => current === request ? submitted : current)
  const id = createId('canvas-turn')
  const cancelId = 'canvas-authoring.cancel:' + id
  args.setMessages(messages => [...messages, { id: id + '-request', role: 'user', content: submitted },
    { id, role: 'assistant', content: 'Applying diagram…', canvasPending: true }])
  const finish = (content: string, canvasHistoryEntryId?: string, canvasOutcome?: ChatMessage['canvasOutcome']) => {
    const terminal: ChatMessage = { id, role: 'assistant', content, ...(canvasOutcome && { canvasOutcome }), ...(canvasHistoryEntryId && { canvasHistoryEntryId }) }
    const replacePending = (messages: ChatMessage[]) => messages.map(message => message.id === id ? terminal : message)
    const cached = getCachedChatHistory(args.historyKey)
    if (cached?.some(message => message.id === id)) putChatHistoryCache(args.historyKey, replacePending(cached))
    args.setMessages(replacePending)
  }
  pendingCancels.set(cancelId, controller)
  let displayed = false
  const timer = setTimeout(() => {
    if (controller.signal.aborted) return
    displayed = true
    initial.upsertUiToast({ id, kind: 'neutral', message: 'Applying diagram…', busy: true, ttlMs: null, log: false,
      actions: [{ id: cancelId, label: 'Cancel', icon: 'stop' }] })
  }, 250)
  try {
    const result = await applyCanvasAuthoringReply(initial, controller, prompt, drawing, generatePaths, activeGenerateSpec)
    if (drawing) {
      if (initial.canvasRenderMode !== '2d') initial.setCanvasRenderMode('2d')
      if (initial.canvas2dRenderer !== 'd3') initial.setCanvas2dRenderer('d3')
      if (!initial.viewPinned && !initial.graphData?.nodes.length) {
        initial.requestZoom('fit', { intent: 'fitToScreen' })
      }
    }
    finish(result.historyLabel, result.historyEntryId)
    if (args.abortRef.current === controller) args.setInput(current => current === submitted ? '' : current)
  } catch (error) {
    const cancelled = controller.signal.aborted && controller.signal.reason?.name === 'AbortError'
    finish(cancelled ? 'Diagram cancelled.' : error instanceof Error ? error.message : 'Unable to apply diagram.', undefined, cancelled ? 'cancelled' : 'failed')
  } finally {
    clearTimeout(timer)
    pendingCancels.delete(cancelId)
    if (displayed) initial.dismissUiToast(id)
  }
}
