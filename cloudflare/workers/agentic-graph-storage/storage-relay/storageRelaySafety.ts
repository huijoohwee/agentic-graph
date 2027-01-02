import { awaitStorageRelaySignal, StorageRelayError } from 'agentic-gateway/connectors/file-storage'

// Request limits, errors and provider transport are owned by agentic-gateway.
export * from 'agentic-gateway/connectors/file-storage'

export const STORAGE_RELAY_API_VERSION = 'agentic-graph-storage-relay/v1'
export type StorageRelayMembership = {
  role: string
  status: string
}

export type StorageRelayAuthHooks<AuthContext> = {
  authenticate(args: {
    request: Request
    bearerToken: string
    signal: AbortSignal
  }): Promise<AuthContext | null>
  authorizeMembership(args: {
    authContext: AuthContext
    workspaceId: string
    signal: AbortSignal
  }): Promise<StorageRelayMembership | null>
}

export type StorageRelayAccess = 'read' | 'write'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'])
const WRITE_ROLES = new Set(['editor', 'owner', 'provider-admin'])
const READ_ROLES = new Set(['viewer', 'editor', 'owner', 'provider-admin'])
const OPERATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/

export const assertDevStorageRelayRequest = (
  request: Request,
  env: {
    AGENTIC_OS_STORAGE_DEV_REMOTE_RELAY_ENABLED?: string
    AGENTIC_OS_STORAGE_LOCAL_RUNTIME?: string
  },
): void => {
  if (env.AGENTIC_OS_STORAGE_DEV_REMOTE_RELAY_ENABLED !== 'true') {
    throw new StorageRelayError({ code: 'membership_forbidden', status: 403 })
  }
  assertLoopbackStorageRelayRequest(request, env)
}

export const assertLoopbackStorageRelayRequest = (
  request: Request,
  env: { AGENTIC_OS_STORAGE_LOCAL_RUNTIME?: string } = {},
): void => {
  let requestUrl: URL
  try {
    requestUrl = new URL(request.url)
  } catch {
    throw new StorageRelayError({ code: 'invalid_request', status: 400 })
  }
  const isExplicitLocalRuntime = env.AGENTIC_OS_STORAGE_LOCAL_RUNTIME === 'true'
  if (!LOOPBACK_HOSTS.has(requestUrl.hostname.toLowerCase()) && !isExplicitLocalRuntime) {
    throw new StorageRelayError({ code: 'membership_forbidden', status: 403 })
  }
  const originValue = request.headers.get('origin')
  if (originValue == null) return
  let origin: URL
  try {
    origin = new URL(originValue)
  } catch {
    throw new StorageRelayError({ code: 'membership_forbidden', status: 403 })
  }
  if (!LOOPBACK_HOSTS.has(origin.hostname.toLowerCase())) {
    throw new StorageRelayError({ code: 'membership_forbidden', status: 403 })
  }
}

export const readStorageRelayBearer = (request: Request): string => {
  const authorization = String(request.headers.get('authorization') || '').trim()
  const match = /^Bearer[ \t]+([^\s]+)$/i.exec(authorization)
  if (!match?.[1]) {
    throw new StorageRelayError({ code: 'auth_required', status: 401 })
  }
  return match[1]
}

export const authorizeStorageRelayRequest = async <AuthContext>(args: {
  request: Request
  workspaceId: string
  access: StorageRelayAccess
  hooks: StorageRelayAuthHooks<AuthContext>
  signal: AbortSignal
}): Promise<{ authContext: AuthContext; membership: StorageRelayMembership }> => {
  const bearerToken = readStorageRelayBearer(args.request)
  const authContext = await awaitStorageRelaySignal(args.hooks.authenticate({
      request: args.request,
      bearerToken,
      signal: args.signal,
    }),
    args.signal,
  )
  if (!authContext) throw new StorageRelayError({ code: 'auth_required', status: 401 })
  const membership = await awaitStorageRelaySignal(args.hooks.authorizeMembership({
      authContext,
      workspaceId: args.workspaceId,
      signal: args.signal,
    }),
    args.signal,
  )
  if (!membership || membership.status !== 'active') {
    throw new StorageRelayError({ code: 'membership_forbidden', status: 403 })
  }
  const roles = args.access === 'write' ? WRITE_ROLES : READ_ROLES
  if (!roles.has(membership.role)) {
    throw new StorageRelayError({ code: 'membership_forbidden', status: 403 })
  }
  return { authContext, membership }
}

export const createStorageRelayOperationId = (request: Request): string => {
  const requestedId = String(request.headers.get('x-client-request-id') || '').trim()
  if (OPERATION_ID_PATTERN.test(requestedId)) return requestedId
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `relay:${crypto.randomUUID()}`
  }
  return `relay:${Date.now().toString(36)}`
}

export const storageRelayJsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })

export const storageRelayErrorResponse = (
  error: unknown,
  operationId: string,
  fileKey?: string,
): Response => {
  const relayError = error instanceof StorageRelayError
    ? error
    : new StorageRelayError({ code: 'upstream_unavailable', status: 502, retryable: true })
  return storageRelayJsonResponse(relayError.status, {
    ok: false,
    apiVersion: STORAGE_RELAY_API_VERSION,
    code: relayError.code,
    retryable: relayError.retryable,
    operationId,
    ...(fileKey || relayError.fileKey ? { fileKey: fileKey || relayError.fileKey } : {}),
  })
}
