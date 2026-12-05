import type { FloatingPanelChatSubmitArgs } from './floatingPanelChatSubmitTypes'
import { resolveChatSubmitRequestUrlOrSetError } from './floatingPanelChatSubmitPreflight'
import { createChatSubmitRequestSender, type ChatSubmitMessage } from './floatingPanelChatSubmitRequest'
import { readAssistantResponseText } from './floatingPanelChatStreaming'
import { CHAT_DEFAULT_ENDPOINT_URL, CHAT_PROVIDER_OPENAI, getChatProviderLabel, isResponsesEndpointUrl, normalizeChatProviderId } from '@/lib/chatEndpoint'
import { AssistantResponseTerminalError } from './floatingPanelChatTerminal'
import type { GraphState } from '@/hooks/store/types'
import type { CanvasDiagramAuthoringSpec } from '@/features/graph-editor/canvasDiagramPatch'

const pathsDiagramInstructions = 'Describe the requested diagram as JSON with one "paths" field. Each path is an ordered array of two or more short node labels. Adjacent labels are connected. Reuse labels to join branches. Prefer 4 to 8 nodes and only the paths needed to explain the request. Never exceed 32 nodes or 32 paths. Return only the JSON object.'

const pathsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['paths'],
  properties: {
    paths: {
      type: 'array',
      minItems: 1,
      maxItems: 32,
      items: { type: 'array', minItems: 2, maxItems: 32, items: { type: 'string' } },
    },
  },
}

const flowDiagramInstructions = [
  'Return ONLY a JSON object describing the requested diagram or incremental diagram patch.',
  'JSON keys: {"mode":"replace"|"merge"|"patch","format":"flow"|"mermaid","title":"...","nodes":[{"id":"...","label":"...","type":"Trigger|Process|Decision|Database|Service|Actor|Concept","shape":"rect|diamond|cylinder|stadium","groupId":"..."}],"edges":[{"source":"...","target":"...","label":"..."}],"subgraphs":[{"id":"...","label":"...","memberNodeIds":["..."]}],"removeNodeIds":["..."],"removeEdgeIds":["..."],"paths":[["Step A","Step B"]],"mermaid":"..."}.',
  'When refining an existing canvas graph, set "mode":"patch", reuse existing node/edge/subgraph IDs, and list only added/updated/removed items instead of wiping untouched nodes.',
  'When a Mermaid family (sequenceDiagram, erDiagram, classDiagram, stateDiagram-v2, gitGraph, gantt, mindmap) is requested or already active, set "format":"mermaid" and provide valid Mermaid syntax in "mermaid".',
  'Otherwise set "format":"flow" with 4–24 clear domain nodes, meaningful edge labels, and optional subgraphs.',
].join(' ')

function pathsSubmitArgs(args: FloatingPanelChatSubmitArgs): FloatingPanelChatSubmitArgs {
  if (normalizeChatProviderId(args.chatProvider) !== CHAT_PROVIDER_OPENAI) return args
  const spec = { name: 'canvas_diagram', strict: true, schema: pathsSchema }
  const responses = isResponsesEndpointUrl(args.chatEndpointUrl || CHAT_DEFAULT_ENDPOINT_URL)
  return {
    ...args,
    chatResponseFormatJson: responses ? { format: { type: 'json_schema', ...spec } } : { type: 'json_schema', json_schema: spec },
    chatReasoningEffort: /^gpt-5(?:-(?:mini|nano))?(?:-20\d{2}-\d{2}-\d{2})?$/.test(args.chatModel || '') ? 'minimal' : 'low',
    chatToolsJson: undefined,
    chatToolChoiceJson: undefined,
  }
}

function specSubmitArgs(args: FloatingPanelChatSubmitArgs): FloatingPanelChatSubmitArgs {
  if (normalizeChatProviderId(args.chatProvider) !== CHAT_PROVIDER_OPENAI) {
    return { ...args, chatToolsJson: undefined, chatToolChoiceJson: undefined }
  }
  const responses = isResponsesEndpointUrl(args.chatEndpointUrl || CHAT_DEFAULT_ENDPOINT_URL)
  return {
    ...args,
    chatResponseFormatJson: responses ? { format: { type: 'json_object' } } : { type: 'json_object' },
    chatReasoningEffort: /^gpt-5(?:-(?:mini|nano))?(?:-20\d{2}-\d{2}-\d{2})?$/.test(args.chatModel || '') ? 'minimal' : 'low',
    chatToolsJson: undefined,
    chatToolChoiceJson: undefined,
  }
}

function diagramTerminalError(reason: string): Error {
  if (['length', 'max_tokens', 'max_completion_tokens', 'max_output_tokens'].includes(reason)) {
    return new Error('The provider reached the output limit before finishing the diagram. Try asking for fewer steps.')
  }
  return new AssistantResponseTerminalError(reason)
}

function buildDiagramMessages(
  args: FloatingPanelChatSubmitArgs,
  state: GraphState | null,
  prompt: string,
  detectRequestedMermaidFamily: (p: string, active?: string | null) => string | null,
  extractBoundedCanvasDiagramContext: (s: GraphState) => string | null,
): ChatSubmitMessage[] {
  const messages: ChatSubmitMessage[] = []
  if (args.chatSystemPrompt?.trim()) messages.push({ role: 'system', content: args.chatSystemPrompt })
  const activeMermaidMatch = /```mermaid[^\n]*\r?\n([\s\S]*?)```/i.exec(String(state?.markdownDocumentText || ''))
  const mermaidFamily = detectRequestedMermaidFamily(prompt, activeMermaidMatch?.[1] || null)
  const familyHint = mermaidFamily
    ? ` Required diagram family: "${mermaidFamily}" (set "format":"mermaid" and emit valid ${mermaidFamily} code in "mermaid").`
    : ''
  messages.push({ role: 'system', content: flowDiagramInstructions + familyHint })
  const canvasContext = state ? extractBoundedCanvasDiagramContext(state) : null
  if (canvasContext) messages.push({ role: 'system', content: canvasContext })
  const recentTurns = Array.isArray(args.messages)
    ? args.messages.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content?.trim()).slice(-4)
    : []
  for (const turn of recentTurns) {
    messages.push({
      role: turn.role === 'assistant' ? 'assistant' : 'user',
      content: String(turn.content).slice(0, 800),
    })
  }
  messages.push({ role: 'user', content: prompt })
  return messages
}

export async function generateCanvasDiagramSpec(
  args: FloatingPanelChatSubmitArgs,
  state: GraphState,
  controller: AbortController,
  prompt: string,
): Promise<CanvasDiagramAuthoringSpec> {
  const {
    buildOfflineFallbackDiagramSpec,
    detectRequestedMermaidFamily,
    extractBoundedCanvasDiagramContext,
    parseProviderDiagramSpec,
  } = await import('@/features/graph-editor/canvasDiagramPatch')
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
  let detail = ''
  const url = isOffline
    ? null
    : resolveChatSubmitRequestUrlOrSetError({
        ...args,
        setErrorText: text => { if (typeof text === 'string') detail = text },
      })
  if (!url || !args.chatModel) {
    if (isOffline || !args.chatModel || (args.chatAuthMode === 'byok' && !String(args.chatApiKey || '').trim())) {
      return buildOfflineFallbackDiagramSpec(prompt, state)
    }
    throw new Error(detail || 'Select a Chat provider and model to generate diagram steps.')
  }
  controller.signal.throwIfAborted()
  const messages = buildDiagramMessages(args, state, prompt, detectRequestedMermaidFamily, extractBoundedCanvasDiagramContext)
  const send = createChatSubmitRequestSender({
    submitArgs: specSubmitArgs(args),
    requestUrl: url,
    controller,
  })
  let response: Response
  try {
    response = await send(args.chatModel, messages)
  } catch (error) {
    if (controller.signal.aborted) throw error
    if (isOffline) return buildOfflineFallbackDiagramSpec(prompt, state)
    throw error
  }
  if (!response.ok) {
    const provider = getChatProviderLabel(args.chatProvider)
    const mode = args.chatAuthMode === 'byok' ? 'BYOK' : 'server-managed'
    throw new Error(`${provider} diagram request failed (HTTP ${response.status}, ${mode}).`)
  }
  const { assistantText, finishReason } = await readAssistantResponseText({
    response,
    isEventStream: response.headers.get('content-type')?.includes('text/event-stream') === true,
    flushDraft: text => { if (text.length > 32_768) throw new Error('The generated diagram exceeds the size limit.') },
  }).catch(error => {
    if (error instanceof AssistantResponseTerminalError) throw diagramTerminalError(error.finishReason)
    throw error
  })
  controller.signal.throwIfAborted()
  if (!assistantText.trim()) {
    if (finishReason && finishReason !== 'stop') throw diagramTerminalError(finishReason)
    throw new Error('The provider returned no diagram content. Try rephrasing the request.')
  }
  if (assistantText.length > 32_768) throw new Error('The generated diagram exceeds the size limit.')
  return parseProviderDiagramSpec(assistantText)
}

export async function generateCanvasDiagramPaths(
  args: FloatingPanelChatSubmitArgs,
  controller: AbortController,
  prompt: string,
): Promise<string[][]> {
  let detail = ''
  const url = resolveChatSubmitRequestUrlOrSetError({
    ...args,
    setErrorText: text => { if (typeof text === 'string') detail = text },
  })
  if (!url || !args.chatModel) throw new Error(detail || 'Select a Chat provider and model to generate diagram steps.')
  controller.signal.throwIfAborted()
  const messages: ChatSubmitMessage[] = []
  if (args.chatSystemPrompt?.trim()) messages.push({ role: 'system', content: args.chatSystemPrompt })
  messages.push({ role: 'system', content: pathsDiagramInstructions }, { role: 'user', content: prompt })
  const send = createChatSubmitRequestSender({ submitArgs: pathsSubmitArgs(args), requestUrl: url, controller })
  const response = await send(args.chatModel, messages)
  if (!response.ok) {
    const provider = getChatProviderLabel(args.chatProvider)
    const mode = args.chatAuthMode === 'byok' ? 'BYOK' : 'server-managed'
    throw new Error(`${provider} diagram request failed (HTTP ${response.status}, ${mode}).`)
  }
  const { assistantText, finishReason } = await readAssistantResponseText({
    response,
    isEventStream: response.headers.get('content-type')?.includes('text/event-stream') === true,
    flushDraft: text => { if (text.length > 16_384) throw new Error('The generated diagram exceeds the size limit.') },
  }).catch(error => {
    if (error instanceof AssistantResponseTerminalError) throw diagramTerminalError(error.finishReason)
    throw error
  })
  controller.signal.throwIfAborted()
  if (!assistantText.trim()) {
    if (finishReason && finishReason !== 'stop') throw diagramTerminalError(finishReason)
    throw new Error('The provider returned no diagram content. Try rephrasing the request.')
  }
  if (assistantText.length > 16_384) throw new Error('The generated diagram exceeds the size limit.')
  const invalid = 'The provider returned an invalid diagram. Retry or enter connected steps directly.'
  let result: unknown
  try {
    result = JSON.parse(assistantText.trim().replace(/^```json\s*([\s\S]*?)\s*```$/i, '$1'))
  } catch {
    throw new Error(invalid)
  }
  const paths: unknown = result && typeof result === 'object' && 'paths' in result ? (result as { paths: unknown }).paths : null
  if (!Array.isArray(paths) || !paths.length || paths.length > 32 || !paths.every(path =>
    Array.isArray(path) && path.length >= 2 && path.length <= 32 && path.every(label =>
      typeof label === 'string' && label.trim() && label.length <= 80 && !/[\u0000-\u001f]/.test(label)))) {
    throw new Error(invalid)
  }
  return paths.map(path => path.map((label: string) => label.trim()))
}
