import {
  AGNES_HOST,
  AI_GATEWAY_HOST,
  BYTEPLUS_AP_SOUTHEAST_HOST,
  BYTEPLUS_EU_WEST_HOST,
  CLOUDFLARE_API_HOST,
  MIROMIND_HOST,
  OPENAI_HOST,
  corsHeaders,
  handleOptions,
  isLocalHost,
  jsonResponse,
  normalizeHost,
  parseAllowedHosts,
  readHeader,
} from './runtime-integration-hub.mjs';

const CHAT_PROXY_PREFIX = '/__chat_proxy';
const AGNES_PROVIDER_ID = 'agnes-ai';
const BYTEPLUS_PROVIDER_ID = 'byteplus-modelark';
const MIROMIND_PROVIDER_ID = 'miromind';
const SEALION_PROVIDER_ID = 'sealion';
const QWEN_PROVIDER_ID = 'qwen';
const GOOGLE_CLOUD_PROVIDER_ID = 'google-cloud';
const GEMINI_PROVIDER_ID = 'gemini';
const LOCAL_PROVIDER_ID = 'lmstudio-local';

const SEALION_HOST = 'api.sea-lion.ai';
const QWEN_SINGAPORE_HOST = 'dashscope-intl.aliyuncs.com';
const QWEN_US_VIRGINIA_HOST = 'dashscope-us.aliyuncs.com';
const QWEN_CHINA_BEIJING_HOST = 'dashscope.aliyuncs.com';
const QWEN_HONG_KONG_HOST = 'cn-hongkong.dashscope.aliyuncs.com';
const QWEN_HOSTS = new Set([QWEN_SINGAPORE_HOST, QWEN_US_VIRGINIA_HOST, QWEN_CHINA_BEIJING_HOST, QWEN_HONG_KONG_HOST]);
const GOOGLE_CLOUD_US_CENTRAL1_HOST = 'us-central1-aiplatform.googleapis.com';
const GOOGLE_CLOUD_HOSTS = new Set([
  'aiplatform.googleapis.com',
  GOOGLE_CLOUD_US_CENTRAL1_HOST,
  'europe-west4-aiplatform.googleapis.com',
  'asia-southeast1-aiplatform.googleapis.com',
]);
const GEMINI_HOST = 'generativelanguage.googleapis.com';

const AI_GATEWAY_ROUTE_HEADER = 'x-kg-ai-gateway-route';
const AI_GATEWAY_METADATA_HEADER = 'x-kg-ai-gateway-metadata';
const AI_GATEWAY_CACHE_TTL_HEADER = 'x-kg-ai-gateway-cache-ttl';
const CLOUDFLARE_ACCOUNT_ID_PATTERN = '[a-f0-9]{32}';
const CLOUDFLARE_API_AI_PATH = new RegExp(`^/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID_PATTERN}/ai$`, 'i');
const CLOUDFLARE_GATEWAY_AI_PATH = new RegExp(
  `^/v1/${CLOUDFLARE_ACCOUNT_ID_PATTERN}/[a-z0-9][a-z0-9_-]{0,63}/(?:openai|compat)$`,
  'i',
);
const TERMINAL_UPSTREAM_ENDPOINT_PATH = /\/(?:chat\/completions|responses|models|images\/generations|contents\/generations\/tasks)\/?$/i;

const normalizeProviderId = (value) => {
  const raw = normalizeHost(value);
  if (raw === 'openai') return 'openai';
  if (raw === BYTEPLUS_PROVIDER_ID || raw === 'byteplus') return BYTEPLUS_PROVIDER_ID;
  if (raw === MIROMIND_PROVIDER_ID || raw === 'miromind-api') return MIROMIND_PROVIDER_ID;
  if (raw === AGNES_PROVIDER_ID || raw === 'agnes' || raw === 'agnes-ai-api') return AGNES_PROVIDER_ID;
  if (raw === SEALION_PROVIDER_ID || raw === 'sea-lion') return SEALION_PROVIDER_ID;
  if (raw === QWEN_PROVIDER_ID || raw === 'dashscope') return QWEN_PROVIDER_ID;
  if (raw === GOOGLE_CLOUD_PROVIDER_ID || raw === 'vertex' || raw === 'vertex-ai') return GOOGLE_CLOUD_PROVIDER_ID;
  if (raw === GEMINI_PROVIDER_ID || raw === 'google-gemini') return GEMINI_PROVIDER_ID;
  if (raw === LOCAL_PROVIDER_ID || raw === 'lmstudio' || raw === 'local') return LOCAL_PROVIDER_ID;
  return raw;
};

const isAgnesHost = (hostname) => normalizeHost(hostname) === AGNES_HOST;
const isBytePlusHost = (hostname) => {
  const host = normalizeHost(hostname);
  return host === BYTEPLUS_AP_SOUTHEAST_HOST || host === BYTEPLUS_EU_WEST_HOST;
};
const isMiroMindHost = (hostname) => normalizeHost(hostname) === MIROMIND_HOST;
const isSealionHost = (hostname) => normalizeHost(hostname) === SEALION_HOST;
const isQwenHost = (hostname) => QWEN_HOSTS.has(normalizeHost(hostname));
const isGoogleCloudHost = (hostname) => GOOGLE_CLOUD_HOSTS.has(normalizeHost(hostname));
const isGeminiHost = (hostname) => normalizeHost(hostname) === GEMINI_HOST;
const normalizeDnsHost = (hostname) => normalizeHost(hostname).replace(/\.+$/, '');
const isCloudflareHost = (hostname) => {
  const host = normalizeDnsHost(hostname);
  return host === 'cloudflare.com' || host.endsWith('.cloudflare.com');
};
const isCallerCloudflareHostOverride = (value) => {
  if (!value) return false;
  try {
    return isCloudflareHost(new URL(value).hostname);
  } catch {
    return false;
  }
};

const sanitizeAiGatewayGatewayId = (value) => {
  const gatewayId = String(value || '').trim();
  return /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(gatewayId) ? gatewayId : '';
};

const parseOperatorAiGatewayBaseUrl = (value) => {
  let baseUrl;
  try {
    baseUrl = new URL(String(value || '').trim());
  } catch {
    return null;
  }
  if (baseUrl.protocol !== 'https:' || baseUrl.port || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    return null;
  }
  const host = normalizeHost(baseUrl.hostname);
  if (host === CLOUDFLARE_API_HOST && CLOUDFLARE_API_AI_PATH.test(baseUrl.pathname)) {
    return { baseUrl, kind: 'cloudflare-api' };
  }
  if (host === AI_GATEWAY_HOST && CLOUDFLARE_GATEWAY_AI_PATH.test(baseUrl.pathname)) {
    return { baseUrl, kind: 'provider-gateway' };
  }
  return null;
};

const readOperatorAiGatewayConfig = (env) => {
  const baseUrlRaw = String(env.AGENTIC_OS_CHAT_PROXY_AI_GATEWAY_BASE_URL || '').trim();
  const gatewayIdRaw = String(env.AGENTIC_OS_CHAT_PROXY_AI_GATEWAY_GATEWAY_ID || '').trim();
  const base = baseUrlRaw ? parseOperatorAiGatewayBaseUrl(baseUrlRaw) : null;
  const gatewayId = sanitizeAiGatewayGatewayId(gatewayIdRaw);
  return {
    hasConfiguredBaseUrl: Boolean(baseUrlRaw),
    base,
    isValid: Boolean(base) && (!gatewayIdRaw || Boolean(gatewayId)),
    gatewayId,
  };
};

const sanitizeAiGatewayRoute = (value) => {
  const route = String(value || '').trim();
  return /^dynamic\/[a-z0-9._/-]+$/i.test(route) ? route.slice(0, 128) : '';
};

const sanitizeAiGatewayMetadata = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    const entries = Object.entries(parsed || {})
      .filter(([, entryValue]) => typeof entryValue === 'string' || typeof entryValue === 'number' || typeof entryValue === 'boolean')
      .slice(0, 5)
      .map(([key, entryValue]) => [String(key || '').trim().slice(0, 64), typeof entryValue === 'string' ? entryValue.trim().slice(0, 160) : entryValue])
      .filter(([key]) => key);
    return entries.length ? JSON.stringify(Object.fromEntries(entries)) : '';
  } catch {
    return '';
  }
};

const sanitizeAiGatewayCacheTtl = (value) => {
  const parsed = Number(String(value || '').trim());
  if (!Number.isFinite(parsed)) return '';
  return String(Math.max(1, Math.min(86_400, Math.floor(parsed))));
};

const buildUpstreamUrl = (baseUrl, upstreamPath, search) => {
  const basePath = baseUrl.pathname === '/' ? '' : String(baseUrl.pathname || '').replace(/\/+$/g, '');
  if (basePath && TERMINAL_UPSTREAM_ENDPOINT_PATH.test(basePath) && !isCloudflareHost(baseUrl.hostname)) {
    return new URL(`${basePath}${search || ''}`, `${baseUrl.protocol}//${baseUrl.host}`);
  }
  const normalizedPath = upstreamPath.startsWith('/') ? upstreamPath : `/${upstreamPath}`;
  const nextPath = basePath && normalizedPath.startsWith(`${basePath}/`)
    ? normalizedPath
    : `${basePath}${normalizedPath}`;
  return new URL(`${nextPath}${search || ''}`, `${baseUrl.protocol}//${baseUrl.host}`);
};

const pickUpstreamBase = ({ provider, requestedUpstream, env }) => {
  if (provider === LOCAL_PROVIDER_ID) {
    return requestedUpstream || String(env.AGENTIC_OS_CHAT_PROXY_LOCAL_UPSTREAM || env.AGENTIC_OS_CHAT_PROXY_UPSTREAM || '').trim() || 'http://127.0.0.1:1234';
  }
  if (provider === 'openai') return requestedUpstream || 'https://api.openai.com';
  if (provider === MIROMIND_PROVIDER_ID) return requestedUpstream || `https://${MIROMIND_HOST}`;
  if (provider === AGNES_PROVIDER_ID) return requestedUpstream || `https://${AGNES_HOST}`;
  if (provider === SEALION_PROVIDER_ID) return requestedUpstream || `https://${SEALION_HOST}`;
  if (provider === QWEN_PROVIDER_ID) return requestedUpstream || `https://${QWEN_SINGAPORE_HOST}`;
  if (provider === GOOGLE_CLOUD_PROVIDER_ID) return requestedUpstream || `https://${GOOGLE_CLOUD_US_CENTRAL1_HOST}`;
  if (provider === GEMINI_PROVIDER_ID) return requestedUpstream || `https://${GEMINI_HOST}`;
  if (provider === BYTEPLUS_PROVIDER_ID) {
    return requestedUpstream || String(env.AGENTIC_OS_CHAT_PROXY_UPSTREAM || '').trim() || `https://${BYTEPLUS_AP_SOUTHEAST_HOST}`;
  }
  if (requestedUpstream) return requestedUpstream;
  return String(env.AGENTIC_OS_CHAT_PROXY_UPSTREAM || '').trim();
};

const rewriteProviderUpstreamPath = ({
  suffixRaw,
  method,
  provider,
  bytePlusSelected,
  qwenSelected,
  googleCloudSelected,
  geminiSelected,
  aiGatewayRequested,
  aiGatewayKind,
}) => {
  let suffix = suffixRaw || '';
  if (!suffix) {
    suffix = bytePlusSelected
      ? '/api/v3/chat/completions'
      : qwenSelected
        ? '/compatible-mode/v1/chat/completions'
        : googleCloudSelected
          ? '/v1/projects/PROJECT_ID/locations/us-central1/endpoints/openapi/chat/completions'
          : geminiSelected
            ? '/v1beta/openai/chat/completions'
            : '/v1/chat/completions';
  }
  suffix = suffix.startsWith('/') ? suffix : `/${suffix}`;
  if (aiGatewayRequested && aiGatewayKind === 'provider-gateway' && suffix.startsWith('/v1/')) {
    return suffix.slice('/v1'.length);
  }
  if (provider === 'openai' && !bytePlusSelected) {
    if (suffix === '/api/v3/chat/completions') return '/v1/chat/completions';
    if (suffix === '/api/v3/models') return '/v1/models';
  }
  if (qwenSelected) {
    if (suffix === '/compatible-mode/v1' || suffix === '/compatible-mode/v1/') return '/compatible-mode/v1/chat/completions';
    if (suffix === '/v1/chat/completions' || suffix === '/v1/chat/completions/') return '/compatible-mode/v1/chat/completions';
    if (suffix === '/v1/models' || suffix === '/v1/models/' || suffix === '/models' || suffix === '/models/') return '/compatible-mode/v1/models';
  }
  if (googleCloudSelected) {
    if (/\/v1\/projects\/[^/]+\/locations\/[^/]+\/endpoints\/openapi\/?$/i.test(suffix)) return `${suffix.replace(/\/?$/i, '')}/chat/completions`;
    if (/\/v1\/projects\/[^/]+\/locations\/[^/]+\/endpoints\/openapi\/chat\/completions\/?$/i.test(suffix) && method === 'GET') {
      return suffix.replace(/\/chat\/completions\/?$/i, '/models');
    }
  }
  if (geminiSelected) {
    if (suffix === '/v1beta/openai' || suffix === '/v1beta/openai/') return '/v1beta/openai/chat/completions';
    if (suffix === '/v1/chat/completions' || suffix === '/v1/chat/completions/') return '/v1beta/openai/chat/completions';
    if (suffix === '/v1beta/openai/models' || suffix === '/v1beta/openai/models/') return '/v1beta/models';
  }
  if (bytePlusSelected) {
    if (suffix === '/api/v3' || suffix === '/api/v3/') return '/api/v3/chat/completions';
    if (suffix === '/v1/chat/completions' || suffix === '/v1/chat/completions/') return '/api/v3/chat/completions';
    if (suffix === '/v1/models' || suffix === '/v1/models/' || suffix === '/models' || suffix === '/models/') return '/api/v3/models';
    if (suffix === '/images/generations' || suffix === '/images/generations/') return '/api/v3/images/generations';
    if (suffix.startsWith('/contents/generations/tasks')) return `/api/v3${suffix}`;
  }
  return suffix;
};

export async function onRequest(context) {
  const { request, env } = context;
  const method = String(request.method || 'GET').toUpperCase();
  const requestUrl = new URL(request.url);
  const origin = readHeader(request.headers, 'origin');
  const requestCorsHeaders = corsHeaders(request);

  if (method === 'OPTIONS') return handleOptions(request);
  if (!['GET', 'HEAD', 'POST'].includes(method)) {
    return jsonResponse(request, { ok: false, error: 'Unsupported method' }, 405);
  }
  if (origin && !requestCorsHeaders['access-control-allow-origin']) {
    return jsonResponse(request, { ok: false, error: 'Chat proxy origin is not allowed' }, 403);
  }

  const provider = normalizeProviderId(readHeader(request.headers, 'x-kg-chat-provider'));
  const aiGatewayRoute = sanitizeAiGatewayRoute(readHeader(request.headers, AI_GATEWAY_ROUTE_HEADER));
  const aiGatewayMetadata = sanitizeAiGatewayMetadata(readHeader(request.headers, AI_GATEWAY_METADATA_HEADER));
  const aiGatewayCacheTtl = sanitizeAiGatewayCacheTtl(readHeader(request.headers, AI_GATEWAY_CACHE_TTL_HEADER));
  const requestedUpstream = readHeader(request.headers, 'x-kg-chat-upstream');
  if (isCallerCloudflareHostOverride(requestedUpstream)) {
    return jsonResponse(request, { ok: false, error: 'Caller Cloudflare upstream overrides are not allowed' }, 403);
  }

  const headerApiKey = readHeader(request.headers, 'x-kg-chat-api-key');
  const envOpenAiApiKey = String(env.AGENTIC_OS_CHAT_PROXY_OPENAI_API_KEY || env.OPENAI_API_KEY || '').trim();
  const aiGatewayConfig = readOperatorAiGatewayConfig(env);
  const hasDirectFallbackWhenGatewayUnset = !aiGatewayConfig.hasConfiguredBaseUrl && Boolean(headerApiKey || envOpenAiApiKey || provider !== 'openai');
  const aiGatewayRequested = Boolean(aiGatewayRoute)
    && (provider === 'openai' || (aiGatewayConfig.isValid && aiGatewayConfig.base.baseUrl.pathname.endsWith('/compat')))
    && (aiGatewayConfig.hasConfiguredBaseUrl || !hasDirectFallbackWhenGatewayUnset);
  if (aiGatewayRequested && !aiGatewayConfig.isValid) {
    return jsonResponse(
      request,
      { ok: false, error: 'Cloudflare AI Gateway requires a valid operator AGENTIC_OS_CHAT_PROXY_AI_GATEWAY_BASE_URL' },
      500,
    );
  }

  const upstreamBaseRaw = pickUpstreamBase({
    provider,
    requestedUpstream: aiGatewayRequested ? aiGatewayConfig.base.baseUrl.toString() : requestedUpstream,
    env,
  });
  if (!upstreamBaseRaw) {
    return jsonResponse(request, { ok: false, error: 'Missing chat proxy upstream configuration' }, 500);
  }
  let upstreamBase;
  try {
    upstreamBase = new URL(upstreamBaseRaw);
  } catch {
    return jsonResponse(request, { ok: false, error: 'Invalid chat proxy upstream configuration' }, 500);
  }

  const allowedHosts = parseAllowedHosts(env, {
    includeOpenAi: true,
    includeMiroMind: true,
    includeAgnes: true,
    includeBytePlus: true,
  });
  allowedHosts.add(SEALION_HOST);
  allowedHosts.add(GEMINI_HOST);
  QWEN_HOSTS.forEach((h) => allowedHosts.add(h));
  GOOGLE_CLOUD_HOSTS.forEach((h) => allowedHosts.add(h));

  const upstreamHostname = normalizeDnsHost(upstreamBase.hostname);
  if (!aiGatewayRequested && isCloudflareHost(upstreamHostname)) {
    return jsonResponse(request, { ok: false, error: 'Cloudflare AI Gateway requires operator configuration' }, 403);
  }
  if (!aiGatewayRequested && !allowedHosts.has(upstreamHostname)) {
    return jsonResponse(request, { ok: false, error: 'Chat proxy upstream host is not allowed' }, 403);
  }
  const localUpstream = isLocalHost(upstreamHostname);
  if (!localUpstream && upstreamBase.protocol !== 'https:') {
    return jsonResponse(request, { ok: false, error: 'Chat proxy requires HTTPS for non-local upstream hosts' }, 403);
  }

  const bytePlusSelected = provider === BYTEPLUS_PROVIDER_ID || isBytePlusHost(upstreamHostname);
  const qwenSelected = provider === QWEN_PROVIDER_ID || isQwenHost(upstreamHostname);
  const googleCloudSelected = provider === GOOGLE_CLOUD_PROVIDER_ID || isGoogleCloudHost(upstreamHostname);
  const geminiSelected = provider === GEMINI_PROVIDER_ID || isGeminiHost(upstreamHostname);
  const sealionSelected = provider === SEALION_PROVIDER_ID || isSealionHost(upstreamHostname);
  const miromindSelected = provider === MIROMIND_PROVIDER_ID || isMiroMindHost(upstreamHostname);
  const agnesSelected = provider === AGNES_PROVIDER_ID || isAgnesHost(upstreamHostname);

  const requiresAiGatewayKey = !localUpstream && aiGatewayRequested;
  const requiresOpenAiKey = !localUpstream && !requiresAiGatewayKey && (provider === 'openai' || upstreamHostname === OPENAI_HOST);
  const requiresMiroMindKey = !localUpstream && miromindSelected;
  const requiresAgnesKey = !localUpstream && agnesSelected;
  const requiresBytePlusKey = !localUpstream && bytePlusSelected;
  const requiresSealionKey = !localUpstream && sealionSelected;
  const requiresQwenKey = !localUpstream && qwenSelected;
  const requiresGoogleCloudKey = !localUpstream && googleCloudSelected;
  const requiresGeminiKey = !localUpstream && geminiSelected;

  const envAiGatewayApiKey = String(env.AGENTIC_OS_CHAT_PROXY_AI_GATEWAY_TOKEN || '').trim();
  const envMiroMindApiKey = String(env.AGENTIC_OS_CHAT_PROXY_MIROMIND_API_KEY || env.MIROMIND_API_KEY || '').trim();
  const envAgnesApiKey = String(env.AGENTIC_OS_CHAT_PROXY_AGNES_API_KEY || env.AGNES_API_KEY || '').trim();
  const envBytePlusApiKey = String(env.AGENTIC_OS_CHAT_PROXY_BYTEPLUS_API_KEY || env.BYTEPLUS_API_KEY || '').trim();
  const envSealionApiKey = String(env.AGENTIC_OS_CHAT_PROXY_SEALION_API_KEY || env.SEALION_API_KEY || '').trim();
  const envQwenApiKey = String(env.AGENTIC_OS_CHAT_PROXY_QWEN_API_KEY || env.DASHSCOPE_API_KEY || env.QWEN_API_KEY || '').trim();
  const envGoogleCloudToken = String(
    env.AGENTIC_OS_CHAT_PROXY_GOOGLE_CLOUD_ACCESS_TOKEN
    || env.GOOGLE_CLOUD_ACCESS_TOKEN
    || env.VERTEX_AI_ACCESS_TOKEN
    || env.GOOGLE_OAUTH_ACCESS_TOKEN
    || '',
  ).trim();
  const envGeminiApiKey = String(env.AGENTIC_OS_CHAT_PROXY_GEMINI_API_KEY || env.GEMINI_API_KEY || '').trim();

  // Operator-held provider credentials remain strictly host-bound.
  const aiGatewayApiKey = envAiGatewayApiKey.slice(0, 512);
  const openAiApiKey = (headerApiKey || (upstreamHostname === OPENAI_HOST ? envOpenAiApiKey : '')).slice(0, 512);
  const miromindApiKey = (headerApiKey || (isMiroMindHost(upstreamHostname) ? envMiroMindApiKey : '')).slice(0, 512);
  const agnesApiKey = (headerApiKey || (isAgnesHost(upstreamHostname) ? envAgnesApiKey : '')).slice(0, 512);
  const bytePlusApiKey = (headerApiKey || (isBytePlusHost(upstreamHostname) ? envBytePlusApiKey : '')).slice(0, 512);
  const sealionApiKey = (headerApiKey || (isSealionHost(upstreamHostname) ? envSealionApiKey : '')).slice(0, 512);
  const qwenApiKey = (headerApiKey || (isQwenHost(upstreamHostname) ? envQwenApiKey : '')).slice(0, 512);
  const googleCloudApiKey = (headerApiKey || (isGoogleCloudHost(upstreamHostname) ? envGoogleCloudToken : '')).slice(0, 4096);
  const geminiApiKey = (headerApiKey || (isGeminiHost(upstreamHostname) ? envGeminiApiKey : '')).slice(0, 512);

  const providerApiKey = requiresBytePlusKey ? bytePlusApiKey
    : requiresAiGatewayKey ? aiGatewayApiKey
    : requiresAgnesKey ? agnesApiKey
    : requiresSealionKey ? sealionApiKey
    : requiresQwenKey ? qwenApiKey
    : requiresGoogleCloudKey ? googleCloudApiKey
    : requiresGeminiKey ? geminiApiKey
    : requiresMiroMindKey ? miromindApiKey
    : openAiApiKey;

  const missingKeyChecks = [
    [requiresAiGatewayKey, providerApiKey, 'Missing Cloudflare AI Gateway token for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_AI_GATEWAY_TOKEN)'],
    [requiresOpenAiKey, openAiApiKey, 'Missing OpenAI API key for chat proxy upstream (custom upstreams require x-kg-chat-api-key)'],
    [requiresMiroMindKey, providerApiKey, 'Missing MiroMind API key for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_MIROMIND_API_KEY or MIROMIND_API_KEY)'],
    [requiresAgnesKey, providerApiKey, 'Missing Agnes API key for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_AGNES_API_KEY or AGNES_API_KEY)'],
    [requiresSealionKey, providerApiKey, 'Missing SEA-LION API key for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_SEALION_API_KEY or SEALION_API_KEY)'],
    [requiresQwenKey, providerApiKey, 'Missing Qwen API key for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_QWEN_API_KEY or DASHSCOPE_API_KEY)'],
    [requiresGoogleCloudKey, providerApiKey, 'Missing Google Cloud Vertex AI access token for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_GOOGLE_CLOUD_ACCESS_TOKEN)'],
    [requiresGeminiKey, providerApiKey, 'Missing Google Gemini API key for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_GEMINI_API_KEY or GEMINI_API_KEY)'],
    [requiresBytePlusKey, providerApiKey, 'Missing BytePlus API key for chat proxy upstream (set AGENTIC_OS_CHAT_PROXY_BYTEPLUS_API_KEY or BYTEPLUS_API_KEY)'],
  ];
  for (const [required, keyVal, message] of missingKeyChecks) {
    if (required && !keyVal) return jsonResponse(request, { ok: false, error: message }, 401);
  }

  if (method === 'POST') {
    const contentType = readHeader(request.headers, 'content-type').toLowerCase();
    if (!contentType.includes('application/json')) {
      return jsonResponse(request, { ok: false, error: 'Chat proxy expects application/json payloads' }, 415);
    }
  }

  const suffixRaw = requestUrl.pathname.startsWith(CHAT_PROXY_PREFIX)
    ? requestUrl.pathname.slice(CHAT_PROXY_PREFIX.length)
    : '';
  const upstreamPath = rewriteProviderUpstreamPath({
    suffixRaw,
    method,
    provider,
    bytePlusSelected,
    qwenSelected,
    googleCloudSelected,
    geminiSelected,
    aiGatewayRequested,
    aiGatewayKind: aiGatewayConfig.base?.kind || '',
  });
  const upstreamUrl = buildUpstreamUrl(upstreamBase, upstreamPath, requestUrl.search || '');

  const headers = new Headers();
  const contentType = readHeader(request.headers, 'content-type');
  const accept = readHeader(request.headers, 'accept');
  if (contentType) headers.set('content-type', contentType);
  if (accept) headers.set('accept', accept);
  if (requiresAiGatewayKey) {
    headers.set(aiGatewayConfig.base.kind === 'provider-gateway' ? 'cf-aig-authorization' : 'authorization', `Bearer ${providerApiKey}`);
  } else if (requiresGeminiKey) {
    headers.set('x-goog-api-key', providerApiKey);
    if (upstreamUrl.pathname.includes('/openai/')) headers.set('authorization', `Bearer ${providerApiKey}`);
  } else if (
    requiresOpenAiKey || requiresMiroMindKey || requiresAgnesKey || requiresBytePlusKey
    || requiresSealionKey || requiresQwenKey || requiresGoogleCloudKey
  ) {
    headers.set('authorization', `Bearer ${providerApiKey}`);
  } else if (headerApiKey && !localUpstream) {
    headers.set('authorization', `Bearer ${headerApiKey.slice(0, 512)}`);
  }

  const clientRequestId = readHeader(request.headers, 'x-client-request-id').slice(0, 512);
  if (clientRequestId) headers.set('x-client-request-id', clientRequestId);
  if (requiresAiGatewayKey && aiGatewayConfig.base.kind === 'cloudflare-api' && aiGatewayConfig.gatewayId) {
    headers.set('cf-aig-gateway-id', aiGatewayConfig.gatewayId);
  }
  if (aiGatewayMetadata) headers.set('cf-aig-metadata', aiGatewayMetadata);
  if (aiGatewayCacheTtl) headers.set('cf-aig-cache-ttl', aiGatewayCacheTtl);

  const abortController = new AbortController();
  const timeoutMsRaw = Number(env.AGENTIC_OS_CHAT_PROXY_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutMsRaw) ? Math.max(5_000, Math.min(180_000, Math.floor(timeoutMsRaw))) : 90_000;
  const timeoutId = setTimeout(() => abortController.abort(), timeoutMs);
  try {
    let upstreamBody = method === 'GET' || method === 'HEAD' ? undefined : request.body;
    if (aiGatewayRequested && method === 'POST') {
      const requestText = await request.clone().text();
      try {
        const parsed = JSON.parse(requestText || '{}');
        parsed.model = aiGatewayRoute;
        upstreamBody = JSON.stringify(parsed);
      } catch {
        upstreamBody = requestText;
      }
    }
    const upstreamResponse = await fetch(upstreamUrl.toString(), {
      method,
      headers,
      body: upstreamBody,
      signal: abortController.signal,
      redirect: requiresAiGatewayKey ? 'error' : 'follow',
    });
    const responseHeaders = new Headers(upstreamResponse.headers);
    responseHeaders.delete('content-length');
    responseHeaders.delete('www-authenticate');
    responseHeaders.set('cache-control', 'no-store');
    for (const [headerName, headerValue] of Object.entries(requestCorsHeaders)) {
      responseHeaders.set(headerName, headerValue);
    }
    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      headers: responseHeaders,
    });
  } catch (error) {
    const isAbort = error && typeof error === 'object' && error.name === 'AbortError';
    return jsonResponse(
      request,
      { ok: false, error: isAbort ? 'Chat proxy upstream timed out' : 'Chat proxy upstream failed' },
      isAbort ? 504 : 502,
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
