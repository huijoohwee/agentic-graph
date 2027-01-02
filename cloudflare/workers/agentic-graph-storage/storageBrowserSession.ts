import { oauthPrivacyPage } from './storageOAuthPages'
import { signInCookie, type SignInConfiguration, type SignInFetch } from 'agentic-gateway/connectors/identity-sign-in'
import { readOAuthConfiguration, STORAGE_SIGN_IN } from './storageOAuthConfiguration'
import { runOAuthFlow } from './storageOAuthFlow'
import {
  readAccessJwtConfiguration,
  verifyAccessJwt,
  type AccessJwtConfiguration,
} from '../agentic-graph-travel-operator-gateway/access-jwt'
import {
  AGENTIC_OS_STORAGE_API_VERSION,
  AGENTIC_OS_STORAGE_ROUTE_PATHS,
  type AgenticGraphStorageErrorResponse,
  type AgenticGraphStorageWorkerEnv,
} from './contract'
import {
  hashAgenticGraphStorageAuthSessionToken,
  hasRelayAccessRole,
  AGENTIC_OS_STORAGE_BROWSER_SESSION_COOKIE_NAME,
  readAuthenticatedBrowserSessionContext,
  readAgenticGraphStorageBrowserSessionToken,
  readAuthorizedMembership,
  readAuthenticatedChatContext,
} from './chatAuth'
import { readStorageSessionExchangeCredential, storageSessionExchangeForm } from './storageSessionExchange'
import {
  type D1DatabaseLike,
  normalizeString,
  queryAll,
  readAuthIdentityUser,
  readWorkspaceMembershipRowsByUser,
  revokeAuthSessionByHash,
  writeAuthSession,
} from './db'

const BROWSER_IDENTITY_PROVIDER = 'cloudflare-access'
const DEFAULT_BROWSER_SESSION_TTL_SECONDS = 900
const MIN_BROWSER_SESSION_TTL_SECONDS = 300
const MAX_BROWSER_SESSION_TTL_SECONDS = 3_600

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,HEAD,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,authorization,x-client-request-id,x-agentic-graph-session-token',
  'access-control-max-age': '86400',
}

const jsonHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  ...CORS_HEADERS,
}

const json = (status: number, body: unknown, headers?: HeadersInit): Response => {
  const responseHeaders = new Headers(jsonHeaders)
  for (const [key, value] of new Headers(headers).entries()) responseHeaders.set(key, value)
  return new Response(JSON.stringify(body), { status, headers: responseHeaders })
}

const errorResponse = (
  status: number,
  code: AgenticGraphStorageErrorResponse['code'],
  error: string,
): Response => json(status, {
  ok: false,
  apiVersion: AGENTIC_OS_STORAGE_API_VERSION,
  error,
  code,
} satisfies AgenticGraphStorageErrorResponse)

type BrowserSessionConfiguration = { ttlSeconds: number } & (
  | { mode: 'cloudflare-access'; access: AccessJwtConfiguration }
  | { mode: 'session-exchange' }
  | { mode: 'oauth'; oauth: SignInConfiguration }
)

type BrowserSessionConfigurationResult =
  | { ok: true; value: BrowserSessionConfiguration }
  | { ok: false }

const readTtlSeconds = (value: unknown): number | null => {
  const raw = normalizeString(value)
  if (!raw) return DEFAULT_BROWSER_SESSION_TTL_SECONDS
  const parsed = Number(raw)
  return Number.isInteger(parsed)
    && parsed >= MIN_BROWSER_SESSION_TTL_SECONDS
    && parsed <= MAX_BROWSER_SESSION_TTL_SECONDS
    ? parsed
    : null
}

/**
 * The browser-session audience is deliberately storage-specific. It is never
 * inherited from a sibling Worker or from a browser build-time environment.
 */
export const readAgenticGraphStorageBrowserSessionConfiguration = (
  env: AgenticGraphStorageWorkerEnv,
): BrowserSessionConfigurationResult => {
  const ttlSeconds = readTtlSeconds(env.AGENTIC_OS_STORAGE_BROWSER_SESSION_TTL_SECONDS)
  if (ttlSeconds === null) return { ok: false }
  const mode = normalizeString(env.AGENTIC_OS_STORAGE_BROWSER_AUTH_MODE) || 'cloudflare-access'
  if (mode === 'oauth') {
    const oauth = readOAuthConfiguration(env)
    return oauth ? { ok: true, value: { mode, oauth, ttlSeconds } } : { ok: false }
  }
  if (mode === 'session-exchange') return { ok: true, value: { mode, ttlSeconds } }
  if (mode !== 'cloudflare-access') return { ok: false }
  const access = readAccessJwtConfiguration({
    ACCESS_ISSUER: env.AGENTIC_OS_STORAGE_ACCESS_ISSUER,
    ACCESS_AUDIENCE: env.AGENTIC_OS_STORAGE_ACCESS_AUDIENCE,
    ACCESS_JWKS_TIMEOUT_MS: env.AGENTIC_OS_STORAGE_ACCESS_JWKS_TIMEOUT_MS,
    ACCESS_JWKS_CACHE_TTL_MS: env.AGENTIC_OS_STORAGE_ACCESS_JWKS_CACHE_TTL_MS,
  })
  if (access.ok === false) return { ok: false }
  return { ok: true, value: { mode, access: access.value, ttlSeconds } }
}

const isUnsafeMethod = (method: string): boolean =>
  ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method || '').toUpperCase())

/**
 * Cookie-authenticated writes are intentionally same-origin. Bearer clients
 * remain supported for server-to-server integrations and do not need Origin.
 */
export const isAgenticGraphStorageSameOriginCookieMutation = (request: Request): boolean => {
  if (!isUnsafeMethod(request.method) || !readAgenticGraphStorageBrowserSessionToken(request)) return true
  const origin = normalizeString(request.headers.get('origin'))
  try {
    return !!origin && origin === new URL(request.url).origin
  } catch {
    return false
  }
}

const createOpaqueToken = (byteLength: number): string => {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

const buildBrowserSessionCookie = (token: string, maxAgeSeconds: number): string =>
  `${AGENTIC_OS_STORAGE_BROWSER_SESSION_COOKIE_NAME}=${token}; Path=/; Max-Age=${maxAgeSeconds}; Secure; HttpOnly; SameSite=Strict`

const buildClearedBrowserSessionCookie = (): string =>
  `${AGENTIC_OS_STORAGE_BROWSER_SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Strict`

const readReturnTo = (request: Request): string | null => {
  const raw = String(new URL(request.url).searchParams.get('return_to') || '').trim()
  if (!raw) return '/'
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\') || /[\r\n]/.test(raw)) {
    return null
  }
  try {
    const requestUrl = new URL(request.url)
    const target = new URL(raw, requestUrl.origin)
    if (target.origin !== requestUrl.origin) return null
    return `${target.pathname}${target.search}`
  } catch {
    return null
  }
}

type AccessJwtVerifier = (
  token: string,
  config: AccessJwtConfiguration,
) => ReturnType<typeof verifyAccessJwt>

type BrowserSessionDependencies = {
  now?: () => Date
  oauthFetch?: SignInFetch
  verifyAccessToken?: AccessJwtVerifier
  createOpaqueToken?: (byteLength: number) => string
}

const activeMembershipExists = async (db: D1DatabaseLike, userId: string): Promise<boolean> => {
  const memberships = await readWorkspaceMembershipRowsByUser(db, userId)
  return memberships.some(membership => normalizeString(membership.status) === 'active')
}

const handleLogin = async (args: {
  request: Request
  env: AgenticGraphStorageWorkerEnv
  db: D1DatabaseLike
  dependencies?: BrowserSessionDependencies
}): Promise<Response> => {
  const configuration = readAgenticGraphStorageBrowserSessionConfiguration(args.env)
  if (configuration.ok === false) {
    return errorResponse(503, 'server_error', 'storage browser session access configuration is unavailable')
  }
  let returnTo = readReturnTo(args.request)
  if (!returnTo) return errorResponse(400, 'bad_request', 'return_to must be a same-origin relative path')
  const now = args.dependencies?.now?.() || new Date()
  let userId: string
  let ttlSeconds = configuration.value.ttlSeconds
  // Keep the existing bounded operator exchange for protected release probes.
  // OAuth browser pages never ask the user for that operator credential.
  const operatorExchange = configuration.value.mode === 'oauth' && args.request.method === 'POST'
    && new URL(args.request.url).pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserLogin
    && !new URL(args.request.url).searchParams.has('provider')
  if (configuration.value.mode === 'oauth' && !operatorExchange) {
    const outcome = await runOAuthFlow({ request: args.request, db: args.db, config: configuration.value.oauth,
      now: now.getTime(), fetcher: args.dependencies?.oauthFetch })
    if (outcome instanceof Response) return outcome
    userId = outcome.userId
    returnTo = outcome.returnTo
  } else if (new URL(args.request.url).pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserCallback) {
    return errorResponse(404, 'not_found', 'OAuth sign-in is not configured')
  } else if (configuration.value.mode === 'session-exchange' || operatorExchange) {
    if (args.request.method === 'GET') return storageSessionExchangeForm(returnTo)
    const credential = await readStorageSessionExchangeCredential(args.request)
    if (credential.ok === false) return credential.response
    const auth = await readAuthenticatedChatContext(new Request(args.request.url, {
      headers: { authorization: `Bearer ${credential.token}` },
    }), args.db)
    if (auth.ok === false) return auth.response
    userId = auth.value.user.id
    ttlSeconds = Math.min(ttlSeconds, Math.floor((Date.parse(auth.value.session.expiresAt) - now.getTime()) / 1000))
    if (!Number.isFinite(ttlSeconds) || ttlSeconds < 1) return errorResponse(401, 'forbidden', 'access key has expired')
  } else if (configuration.value.mode === 'cloudflare-access') {
    if (args.request.method !== 'GET') return errorResponse(405, 'bad_request', 'Cloudflare Access login requires GET')
    const accessToken = normalizeString(args.request.headers.get('cf-access-jwt-assertion'))
    if (!accessToken) return errorResponse(401, 'forbidden', 'Cloudflare Access authentication is required')
    const verify = args.dependencies?.verifyAccessToken || verifyAccessJwt
    const verified = await verify(accessToken, configuration.value.access)
    if (verified.ok === false) return errorResponse(401, 'forbidden', 'Cloudflare Access authentication is invalid or expired')
    const identity = await readAuthIdentityUser(args.db, {
      provider: BROWSER_IDENTITY_PROVIDER,
      issuer: configuration.value.access.issuer,
      subject: verified.sub,
    })
    if (!identity || normalizeString(identity.user_status) !== 'active') {
      return errorResponse(403, 'forbidden', 'storage access has not been provisioned for this identity')
    }
    userId = identity.user_id
  } else { return errorResponse(400, 'bad_request', 'invalid sign-in mode') }
  if (!await activeMembershipExists(args.db, userId)) {
    return errorResponse(403, 'forbidden', 'an active workspace membership is required')
  }
  const nowIso = now.toISOString()
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1_000).toISOString()
  const generateOpaqueToken = args.dependencies?.createOpaqueToken || createOpaqueToken
  const token = generateOpaqueToken(32)
  const sessionId = `browser:${generateOpaqueToken(16)}`
  await writeAuthSession(args.db, {
    id: sessionId,
    userId,
    sessionHash: await hashAgenticGraphStorageAuthSessionToken(token),
    expiresAt,
    nowIso,
  })
  const response = new Response(null, {
    status: 303,
    headers: {
      location: returnTo,
      'cache-control': 'no-store',
      'set-cookie': buildBrowserSessionCookie(token, ttlSeconds),
      ...CORS_HEADERS,
    },
  })
  if (configuration.value.mode === 'oauth' && !operatorExchange) response.headers.append('set-cookie', signInCookie(STORAGE_SIGN_IN, ''))
  return response
}

const handleSession = async (args: {
  request: Request
  env: AgenticGraphStorageWorkerEnv
  db: D1DatabaseLike
}): Promise<Response> => {
  if (readAgenticGraphStorageBrowserSessionConfiguration(args.env).ok === false) {
    return errorResponse(503, 'server_error', 'storage browser session access configuration is unavailable')
  }
  const auth = await readAuthenticatedBrowserSessionContext(args.request, args.db)
  if (auth.ok === false) return auth.response
  if (auth.value.credentialSource !== 'cookie') {
    return errorResponse(401, 'forbidden', 'storage browser session cookie is required')
  }
  const workspaceId = normalizeString(new URL(args.request.url).searchParams.get('workspace_id'))
  if (!workspaceId) {
    const rows = await queryAll<{ id: string; title: string; role: string }>(args.db,
      `SELECT w.id, w.title, m.role FROM workspace_memberships m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ? AND m.status = 'active' AND m.role IN ('owner', 'editor', 'provider-admin')
       ORDER BY w.id LIMIT 50`, [auth.value.user.id])
    return json(200, {
      ok: true, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, authenticated: true,
      userId: auth.value.user.id,
      workspaces: rows.map(row => ({ id: row.id, title: String(row.title).slice(0, 120), role: row.role })),
      session: { expiresAt: auth.value.session.expiresAt },
    })
  }
  const membership = await readAuthorizedMembership({
    db: args.db,
    workspaceId,
    userId: auth.value.user.id,
  })
  if (membership.ok === false) return membership.response
  if (membership.membership.status !== 'active' || !hasRelayAccessRole(membership.membership.role)) {
    return errorResponse(403, 'forbidden', 'active editor, owner, or provider-admin membership is required')
  }
  return json(200, {
    ok: true,
    apiVersion: AGENTIC_OS_STORAGE_API_VERSION,
    authenticated: true,
    workspaceId,
    session: { expiresAt: auth.value.session.expiresAt },
  })
}

const handleLogout = async (args: {
  request: Request
  db: D1DatabaseLike | null
  dependencies?: BrowserSessionDependencies
}): Promise<Response> => {
  const token = readAgenticGraphStorageBrowserSessionToken(args.request)
  if (token && args.db) {
    const nowIso = (args.dependencies?.now?.() || new Date()).toISOString()
    try {
      await revokeAuthSessionByHash(args.db, {
        sessionHash: await hashAgenticGraphStorageAuthSessionToken(token),
        nowIso,
      })
    } catch {
      // Clearing a browser cookie must not be held hostage by a broken or
      // already-migrated-away session row. The short server expiry still
      // limits a session if revocation cannot be recorded.
    }
  }
  return new Response(null, {
    status: 204,
    headers: {
      'cache-control': 'no-store',
      'set-cookie': buildClearedBrowserSessionCookie(),
      ...CORS_HEADERS,
    },
  })
}

export const isAgenticGraphStorageBrowserSessionRoute = (pathname: string): boolean =>
  pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserLogin
  || pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserPrivacy
  || pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserCallback
  || pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserSession
  || pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserLogout

export const handleAgenticGraphStorageBrowserSessionRoute = async (args: {
  request: Request
  env: AgenticGraphStorageWorkerEnv
  db: D1DatabaseLike | null
  dependencies?: BrowserSessionDependencies
}): Promise<Response> => {
  const pathname = new URL(args.request.url).pathname
  if (pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserPrivacy) {
    if (!['GET', 'HEAD'].includes(args.request.method)) return errorResponse(405, 'bad_request', 'privacy page requires GET or HEAD')
    return oauthPrivacyPage(args.request.method)
  }
  if (pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserLogin || pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserCallback) {
    if (!['GET', 'POST'].includes(args.request.method)) return errorResponse(405, 'bad_request', 'storage browser login requires GET or POST')
    if (!args.db) return errorResponse(500, 'server_error', 'missing Cloudflare D1 binding DB')
    return handleLogin({ ...args, db: args.db })
  }
  if (pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserSession) {
    if (args.request.method !== 'GET') return errorResponse(405, 'bad_request', 'storage browser session requires GET')
    if (!args.db) return errorResponse(500, 'server_error', 'missing Cloudflare D1 binding DB')
    return handleSession({ ...args, db: args.db })
  }
  if (pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserLogout) {
    if (args.request.method !== 'POST') return errorResponse(405, 'bad_request', 'storage browser logout requires POST')
    return handleLogout({ ...args, db: args.db })
  }
  return errorResponse(404, 'not_found', 'storage browser session route not found')
}
