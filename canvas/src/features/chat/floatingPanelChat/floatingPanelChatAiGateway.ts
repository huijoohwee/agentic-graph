import {
  CHAT_PROVIDER_AGNES,
  CHAT_PROVIDER_BYTEPLUS,
  CHAT_PROVIDER_GEMINI,
  CHAT_PROVIDER_MIROMIND,
  CHAT_PROVIDER_OPENAI,
  CHAT_PROVIDER_QWEN,
  CHAT_PROVIDER_SEALION,
  normalizeChatProviderId,
  type ChatProxyAiGatewayConfig,
} from '@/lib/chatEndpoint'

const AI_GATEWAY_SUPPORTED_PROVIDERS = new Set([
  CHAT_PROVIDER_OPENAI,
  CHAT_PROVIDER_BYTEPLUS,
  CHAT_PROVIDER_GEMINI,
  CHAT_PROVIDER_QWEN,
  CHAT_PROVIDER_SEALION,
  CHAT_PROVIDER_MIROMIND,
  CHAT_PROVIDER_AGNES,
])

const toMetadataText = (value: unknown, maxLength = 96): string => {
  const next = String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLength)
  return next
}

export const buildChatSubmitAiGatewayConfig = (args: {
  chatProvider: string
  chatAuthMode?: 'byok' | 'serverManaged' | null
  chatStorageTarget: 'chatHistory' | 'chatAgenticGraph'
  chatContextScope: 'selection' | 'workspace' | 'hybrid'
  workspaceContextCacheKey?: string | null
  historyKey?: string | null
  clientRequestId?: string | null
  requestSurface: 'chat-completions' | 'responses'
}): ChatProxyAiGatewayConfig | null => {
  if (args.chatAuthMode === 'byok') return null
  const provider = normalizeChatProviderId(args.chatProvider)
  if (!AI_GATEWAY_SUPPORTED_PROVIDERS.has(provider)) return null

  const metadata: Record<string, string | boolean> = {
    intent: 'draft',
    request_id: toMetadataText(args.clientRequestId, 64),
    request_surface: args.requestSurface,
    context_scope: args.chatContextScope,
    storage_target: args.chatStorageTarget,
  }
  const workspaceContextCacheKey = toMetadataText(args.workspaceContextCacheKey, 96)
  if (workspaceContextCacheKey) {
    delete metadata.storage_target
    metadata.workspace_context_cache_key = workspaceContextCacheKey
  } else {
    const historyKey = toMetadataText(args.historyKey, 64)
    if (historyKey) metadata.history_key = historyKey
  }

  return {
    route: 'dynamic/draft',
    metadata,
    cacheTtlSeconds: workspaceContextCacheKey ? 120 : 60,
  }
}
