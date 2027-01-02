import { readSignInConfiguration, type SignInBinding, type SignInConfiguration } from 'agentic-gateway/connectors/identity-sign-in'
import { AGENTIC_OS_STORAGE_ROUTE_PATHS, type AgenticGraphStorageWorkerEnv } from './contract'

// Sign-in itself belongs to agentic-gateway. Graph supplies its names, accounts, budget and pages.
export const STORAGE_SIGN_IN: SignInBinding = Object.freeze({
  callbackPath: AGENTIC_OS_STORAGE_ROUTE_PATHS.browserCallback,
  cookieName: '__Host-agentic-storage-oauth',
  purpose: 'storage-oauth-v1',
})
export const readOAuthConfiguration = (env: AgenticGraphStorageWorkerEnv): SignInConfiguration | null => {
  const loopbackPorts = env.AGENTIC_OS_STORAGE_OAUTH_ALLOW_LOOPBACK_PORTS || 'false'
  if (loopbackPorts !== 'true' && loopbackPorts !== 'false') return null
  try {
    return readSignInConfiguration({
      secret: env.AGENTIC_OS_STORAGE_SIGNING_SECRET,
      origins: JSON.parse(env.AGENTIC_OS_STORAGE_OAUTH_ORIGINS || '[]'),
      allowLoopbackPorts: loopbackPorts === 'true',
      clients: {
        github: { id: env.AGENTIC_OS_STORAGE_GITHUB_APP_CLIENT_ID, secret: env.AGENTIC_OS_STORAGE_GITHUB_APP_CLIENT_SECRET },
        google: { id: env.AGENTIC_OS_STORAGE_GOOGLE_CLIENT_ID, secret: env.AGENTIC_OS_STORAGE_GOOGLE_CLIENT_SECRET },
      },
    })
  } catch { return null }
}
