import { oauthPageHeaders as headers, oauthLoginPage, oauthLoginOptions, oauthErrorBody } from './storageOAuthPages'
import { registerOAuthPersonalWorkspace } from './storageOAuthSignup'
import { AGENTIC_OS_STORAGE_ROUTE_PATHS } from './contract'
import { hashAgenticGraphStorageAuthSessionToken, readAgenticGraphStorageBrowserSessionToken } from './chatAuth'
import { queryFirst, readActiveAuthSessionByHash, readAuthIdentityUser, type D1DatabaseLike } from './db'
import { admitOAuthRequest, consumeOAuthChallenge, saveOAuthChallenge } from './storageOAuthQuota'
import { STORAGE_SIGN_IN as binding } from './storageOAuthConfiguration'
import { completeSignIn, isAllowedSignInOrigin, openSignInCallback, safeSignInReturnTo, signInCookie, SignInFailure, signInRandom,
  startSignIn, SIGN_IN_PROVIDERS, type SignInConfiguration, type SignInFetch } from 'agentic-gateway/connectors/identity-sign-in'

const noAccess = (name: string): string => `Your ${name} sign-in worked, but it is not connected to a workspace yet. `
  + `If you already sign in another way, use that first, then open the sign-in page again and connect ${name}. If you are new, create an account there.`
export const oauthFailureResponse = (status: number, message: string, clear = false, returnTo = '/', origin = ''): Response => new Response(oauthErrorBody(message, returnTo, origin), {
  status, headers: { ...headers, 'content-type': 'text/html; charset=utf-8',
    ...(status === 429 ? { 'retry-after': '86400' } : {}), ...(clear ? { 'set-cookie': signInCookie(binding, '') } : {}) },
})
export const runOAuthFlow = async (args: { request: Request; db: D1DatabaseLike; config: SignInConfiguration;
  now: number; fetcher?: SignInFetch }): Promise<Response | { userId: string; returnTo: string }> => {
  const { request, db, config, now } = args, url = new URL(request.url)
  const callback = url.pathname === AGENTIC_OS_STORAGE_ROUTE_PATHS.browserCallback
  let failureReturnTo = '/', retryOrigin = url.origin
  try {
    if (callback) {
      const state = await openSignInCallback({ request, config, binding, now })
      failureReturnTo = state.returnTo; retryOrigin = state.origin
      if (!await admitOAuthRequest(db, request, config.secret, now)) throw new SignInFailure(429, 'Sign-in budget reached. Local files remain available.')
      const identityKey = await completeSignIn({ request, state, config, binding, fetcher: args.fetcher, now,
        consumeChallenge: (stateHash, at) => consumeOAuthChallenge(db, stateHash, at) })
      if (state.linkSessionHash) {
        // The authenticated session is sealed into state; re-check revocation at callback.
        const session = await readActiveAuthSessionByHash(db, state.linkSessionHash, new Date(now).toISOString())
        if (!session || session.user_status !== 'active') throw new SignInFailure(403, 'Sign in again before connecting another account.')
        const stamp = new Date(now).toISOString()
        await queryFirst(db, `INSERT INTO auth_identities (id, user_id, provider, issuer, subject, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (
            SELECT 1 FROM auth_sessions JOIN users ON users.id = auth_sessions.user_id
            WHERE auth_sessions.session_hash = ? AND auth_sessions.user_id = ?
              AND auth_sessions.revoked_at IS NULL AND auth_sessions.expires_at > ? AND users.status = 'active'
          ) ON CONFLICT(provider, issuer, subject) DO NOTHING RETURNING id`,
        [`oauth:${signInRandom()}`, session.user_id, identityKey.provider, identityKey.issuer, identityKey.subject, stamp, stamp,
          state.linkSessionHash, session.user_id, stamp])
        const linked = await readAuthIdentityUser(db, identityKey)
        if (!linked) throw new SignInFailure(403, 'Sign in again before connecting another account.')
        if (linked.user_id !== session.user_id) throw new SignInFailure(409, 'This identity is already connected to another account.')
        return new Response(null, { status: 303, headers: { ...headers, location: state.returnTo, 'set-cookie': signInCookie(binding, '') } })
      }
      if (state.signup) return { userId: await registerOAuthPersonalWorkspace({ db, identity: identityKey, now }), returnTo: state.returnTo }
      const identity = await readAuthIdentityUser(db, identityKey)
      if (!identity || identity.user_status !== 'active') throw new SignInFailure(403,
        noAccess(SIGN_IN_PROVIDERS[state.provider].label))
      return { userId: identity.user_id, returnTo: state.returnTo }
    }
    const origin = url.searchParams.get('return_origin') || url.origin
    const returnTo = safeSignInReturnTo(url.searchParams.get('return_to') || '/')
    if (!returnTo || !isAllowedSignInOrigin(origin, config)) throw new SignInFailure(400, 'Sign-in origin or return path is not allowed.')
    failureReturnTo = returnTo; retryOrigin = origin
    const token = readAgenticGraphStorageBrowserSessionToken(request)
    const sessionHash = token ? await hashAgenticGraphStorageAuthSessionToken(token) : ''
    const session = sessionHash ? await readActiveAuthSessionByHash(db, sessionHash, new Date(now).toISOString()) : null
    const canLink = session?.user_status === 'active'
    const provider = url.searchParams.get('provider')
    const signup = url.searchParams.get('intent') === 'signup'
    if (!provider && request.method === 'GET') {
      if (url.searchParams.get('format') === 'json') return Response.json(oauthLoginOptions(config, origin, returnTo, canLink, signup), { headers })
      return oauthLoginPage(config, origin, returnTo, canLink, signup)
    }
    if (!provider || !Object.hasOwn(config.clients, provider)) throw new SignInFailure(400, 'Choose a configured sign-in provider.')
    const linking = url.searchParams.get('intent') === 'link'
    if (linking && (request.method !== 'POST' || request.headers.get('origin') !== url.origin || !canLink)) {
      throw new SignInFailure(403, 'Connecting an account requires an active same-origin session.')
    }
    if (signup && (request.method !== 'POST' || request.headers.get('origin') !== url.origin))
      throw new SignInFailure(403, 'Creating an account requires an explicit same-origin request.')
    if (!linking && !signup && request.method !== 'GET') throw new SignInFailure(405, 'Sign in requires GET.')
    if (!await admitOAuthRequest(db, request, config.secret, now)) throw new SignInFailure(429, 'Sign-in budget reached. Local files remain available.')
    const started = await startSignIn({ provider, origin, returnTo, config, binding, now, signup,
      ...(linking ? { linkSessionHash: sessionHash } : {}),
      saveChallenge: (stateHash, expiresAt) => saveOAuthChallenge(db, stateHash, expiresAt, now) })
    return new Response(null, { status: 303, headers: { ...headers, location: started.location, 'set-cookie': started.cookie } })
  } catch (error) {
    return error instanceof SignInFailure ? oauthFailureResponse(error.status, error.message, callback, failureReturnTo, retryOrigin)
      : oauthFailureResponse(503, 'Sign-in storage is unavailable. Your local files remain available.', callback, failureReturnTo, retryOrigin)
  }
}
