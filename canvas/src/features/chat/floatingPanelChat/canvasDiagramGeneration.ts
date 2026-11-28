import type { FloatingPanelChatSubmitArgs } from './floatingPanelChatSubmitTypes'
import { resolveChatSubmitRequestUrlOrSetError } from './floatingPanelChatSubmitPreflight'
import { createChatSubmitRequestSender, type ChatSubmitMessage } from './floatingPanelChatSubmitRequest'
import { readAssistantResponseText } from './floatingPanelChatStreaming'
import { CHAT_DEFAULT_ENDPOINT_URL, CHAT_PROVIDER_OPENAI, getChatProviderLabel, isResponsesEndpointUrl, normalizeChatProviderId } from '@/lib/chatEndpoint'
import { AssistantResponseTerminalError } from './floatingPanelChatTerminal'

const diagramInstructions = 'Describe the requested diagram as JSON with one "paths" field. Each path is an ordered array of two or more short node labels. Adjacent labels are connected. Reuse labels to join branches. Prefer 4 to 8 nodes and only the paths needed to explain the request. Never exceed 32 nodes or 32 paths. Return only the JSON object.'

const pathsSchema = {
  type: 'object', additionalProperties: false, required: ['paths'],
  properties: {
    paths: { type: 'array', minItems: 1, maxItems: 32, items: {
      type: 'array', minItems: 2, maxItems: 32, items: { type: 'string' },
    } },
  },
}

function diagramSubmitArgs(args: FloatingPanelChatSubmitArgs): FloatingPanelChatSubmitArgs {
  if (normalizeChatProviderId(args.chatProvider) !== CHAT_PROVIDER_OPENAI) return args
  const spec = { name: 'canvas_diagram', strict: true, schema: pathsSchema }
  const responses = isResponsesEndpointUrl(args.chatEndpointUrl || CHAT_DEFAULT_ENDPOINT_URL)
  return {
    ...args,
    chatResponseFormatJson: responses ? { format: { type: 'json_schema', ...spec } } : { type: 'json_schema', json_schema: spec },
    // The original GPT-5 family supports minimal effort. Later models also support low.
    chatReasoningEffort: /^gpt-5(?:-(?:mini|nano))?(?:-20\d{2}-\d{2}-\d{2})?$/.test(args.chatModel || '') ? 'minimal' : 'low',
    chatToolsJson: undefined, chatToolChoiceJson: undefined,
  }
}

function diagramTerminalError(reason: string): Error {
  if (['length', 'max_tokens', 'max_completion_tokens', 'max_output_tokens'].includes(reason)) {
    return new Error('The provider reached the output limit before finishing the diagram. Try asking for fewer steps.')
  }
  return new AssistantResponseTerminalError(reason)
}

export async function generateCanvasDiagramPaths(args: FloatingPanelChatSubmitArgs, controller: AbortController, prompt: string): Promise<string[][]> {
  let detail = ''
  const url = resolveChatSubmitRequestUrlOrSetError({
    ...args, setErrorText: text => { if (typeof text === 'string') detail = text },
  })
  if (!url || !args.chatModel) throw new Error(detail || 'Select a Chat provider and model to generate diagram steps.')
  controller.signal.throwIfAborted()
  const messages: ChatSubmitMessage[] = []
  if (args.chatSystemPrompt?.trim()) messages.push({ role: 'system', content: args.chatSystemPrompt })
  messages.push({ role: 'system', content: diagramInstructions }, { role: 'user', content: prompt })
  const send = createChatSubmitRequestSender({ submitArgs: diagramSubmitArgs(args), requestUrl: url, controller })
  const response = await send(args.chatModel, messages)
  if (!response.ok) {
    const provider = getChatProviderLabel(args.chatProvider)
    const mode = args.chatAuthMode === 'byok' ? 'BYOK' : 'server-managed'
    throw new Error(`${provider} diagram request failed (HTTP ${response.status}, ${mode}).`)
  }
  const { assistantText, finishReason } = await readAssistantResponseText({
    response, isEventStream: response.headers.get('content-type')?.includes('text/event-stream') === true,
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
  try { result = JSON.parse(assistantText.trim().replace(/^```json\s*([\s\S]*?)\s*```$/i, '$1')) }
  catch { throw new Error(invalid) }
  const paths: unknown = result && typeof result === 'object' && 'paths' in result ? result.paths : null
  if (!Array.isArray(paths) || !paths.length || paths.length > 32 || !paths.every(path =>
    Array.isArray(path) && path.length >= 2 && path.length <= 32 && path.every(label =>
      typeof label === 'string' && label.trim() && label.length <= 80 && !/[\u0000-\u001f]/.test(label)))) throw new Error(invalid)
  return paths.map(path => path.map((label: string) => label.trim()))
}
