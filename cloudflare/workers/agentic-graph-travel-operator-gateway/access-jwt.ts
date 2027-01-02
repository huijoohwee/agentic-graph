// Cloudflare Access settings. Token and key checks belong to agentic-gateway.
import { probeSignedIdentityKeys, resetSignedIdentityKeyCacheForTest, verifySignedIdentityToken }
  from 'agentic-gateway/connectors/signed-identity-token'

const BASE64URL = /^[A-Za-z0-9_-]+$/

export type AccessJwtConfiguration = Readonly<{
  issuer: string
  audience: string
  jwksTimeoutMs: number
  jwksCacheTtlMs: number
}>

export type AccessJwtConfigurationResult =
  | Readonly<{ ok: true; value: AccessJwtConfiguration }>
  | Readonly<{ ok: false; fields: readonly string[] }>

export type AccessJwtEnv = Readonly<{
  ACCESS_ISSUER?: string
  ACCESS_AUDIENCE?: string
  ACCESS_JWKS_TIMEOUT_MS?: string
  ACCESS_JWKS_CACHE_TTL_MS?: string
}>

type JwksFetch = (request: Request) => Promise<Response>

const configuredIssuer = (value: unknown): string | null => {
  const candidate = typeof value === 'string' ? value.trim() : ''
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'https:' || url.username || url.password || url.port
      || url.pathname !== '/' || url.search || url.hash
      || !url.hostname.endsWith('.cloudflareaccess.com')
      || url.hostname.startsWith('replace-with-')) return null
    return url.origin
  } catch {
    return null
  }
}

const configuredAudience = (value: unknown): string | null => {
  const candidate = typeof value === 'string' ? value.trim() : ''
  return candidate.length >= 16 && candidate.length <= 256
    && BASE64URL.test(candidate) && !candidate.startsWith('replace-with-')
    ? candidate
    : null
}

const configuredInteger = (
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number | null => {
  const candidate = value == null || value === '' ? fallback : Number(value)
  return Number.isInteger(candidate) && candidate >= minimum && candidate <= maximum
    ? candidate
    : null
}

export const readAccessJwtConfiguration = (env: AccessJwtEnv): AccessJwtConfigurationResult => {
  const issuer = configuredIssuer(env.ACCESS_ISSUER)
  const audience = configuredAudience(env.ACCESS_AUDIENCE)
  const jwksTimeoutMs = configuredInteger(env.ACCESS_JWKS_TIMEOUT_MS, 3_000, 100, 5_000)
  const jwksCacheTtlMs = configuredInteger(env.ACCESS_JWKS_CACHE_TTL_MS, 300_000, 60_000, 3_600_000)
  const fields: string[] = []
  if (!issuer) fields.push('ACCESS_ISSUER')
  if (!audience) fields.push('ACCESS_AUDIENCE')
  if (jwksTimeoutMs === null) fields.push('ACCESS_JWKS_TIMEOUT_MS')
  if (jwksCacheTtlMs === null) fields.push('ACCESS_JWKS_CACHE_TTL_MS')
  if (!issuer || !audience || jwksTimeoutMs === null || jwksCacheTtlMs === null) {
    return Object.freeze({ ok: false, fields: Object.freeze(fields) })
  }
  return Object.freeze({
    ok: true,
    value: Object.freeze({ issuer, audience, jwksTimeoutMs, jwksCacheTtlMs }),
  })
}

const signedIdentity = (config: AccessJwtConfiguration) => ({ ...config, jwksUrl: `${config.issuer}/cdn-cgi/access/certs` })

export const verifyAccessJwt = async (
  token: string,
  config: AccessJwtConfiguration,
  fetchJwks?: JwksFetch,
  nowMs?: () => number,
): Promise<Readonly<{ ok: true; sub: string }> | Readonly<{ ok: false }>> => {
  const verified = await verifySignedIdentityToken(token, signedIdentity(config), fetchJwks, nowMs)
  return verified.ok ? Object.freeze({ ok: true, sub: verified.sub }) : verified
}

export const probeAccessJwks = (
  config: AccessJwtConfiguration,
  fetchJwks?: JwksFetch,
  nowMs?: () => number,
): Promise<boolean> => probeSignedIdentityKeys(signedIdentity(config), fetchJwks, nowMs)

export const resetAccessJwksCacheForTest = resetSignedIdentityKeyCacheForTest
