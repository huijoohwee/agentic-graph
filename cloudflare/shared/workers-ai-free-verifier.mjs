import { readBoundedJsonResponse, sha256JsonDigest } from 'agentic-os/context/json'

const API = 'https://api.cloudflare.com/client/v4'
const PROVIDER = 'cloudflare-workers-ai'
export const WORKERS_AI_FREE_DAILY_NEURONS = 10_000
// Worst case for the bounded gpt-oss-20b request: 72,000 input and 2,048 output tokens.
export const WORKERS_AI_REQUEST_NEURONS = 1_500
// Usage analytics lag, so headroom is also kept for calls that are not reported yet.
export const WORKERS_AI_UNREPORTED_NEURONS = 1_500
// These plans do not change Workers AI billing. Every other plan blocks until it is reviewed here.
const UNRELATED_PLANS = new Set(['r2_paid', 'teams_free'])
const USAGE_QUERY = `query ($account: string!, $day: Date!) { viewer { accounts(filter: { accountTag: $account }) {
  aiInferenceAdaptiveGroups(limit: 1, filter: { date_geq: $day }) { sum { totalNeurons } } } } }`

/**
 * Workers Free denies Workers AI calls beyond the daily allocation, so a proven Free plan is a
 * provider-side USD 0 stop. Both facts are read from Cloudflare for every call; any doubt throws.
 */
export function createWorkersAiFreeVerifier({ accountId, token, fetchImpl = fetch, now = Date.now, timeoutMs = 5_000 } = {}) {
  if (!/^[a-f0-9]{32}$/u.test(accountId ?? '')) throw new TypeError('Workers AI cost account is malformed.')
  if (typeof token !== 'string' || token.length < 32) throw new TypeError('Workers AI cost token is missing.')

  const call = async (path, init = {}) => {
    const response = await fetchImpl(`${API}${path}`, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } })
    if (!response.ok) throw new Error(`Workers AI cost evidence request failed with HTTP ${response.status}.`)
    return readBoundedJsonResponse(response)
  }

  const assertFreePlan = async () => {
    const body = await call(`/accounts/${accountId}/subscriptions?per_page=50`)
    if (body.success !== true || !Array.isArray(body.result) || (body.result_info?.total_count ?? 0) > body.result.length) {
      throw new Error('Cloudflare subscription evidence is incomplete.')
    }
    return body.result.map(item => {
      const plan = item?.rate_plan?.id
      if (typeof plan !== 'string' || !(UNRELATED_PLANS.has(plan) || (plan === 'free' && item.price === 0))) {
        throw new Error(`Cloudflare plan ${typeof plan === 'string' ? plan : 'unknown'} is not proven free for Workers AI.`)
      }
      return plan
    }).sort()
  }

  const readUsedNeurons = async day => {
    const body = await call('/graphql', { method: 'POST',
      body: JSON.stringify({ query: USAGE_QUERY, variables: { account: accountId, day } }) })
    const accounts = body.data?.viewer?.accounts
    if (body.errors?.length || !Array.isArray(accounts) || accounts.length !== 1
      || !Array.isArray(accounts[0].aiInferenceAdaptiveGroups)) throw new Error('Workers AI usage evidence is unavailable.')
    const groups = accounts[0].aiInferenceAdaptiveGroups
    const used = groups.length ? groups[0]?.sum?.totalNeurons : 0
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) throw new Error('Workers AI usage evidence is malformed.')
    return Math.ceil(used)
  }

  const observe = async () => {
    const day = new Date(now()).toISOString().slice(0, 10)
    const [plans, used] = await Promise.all([assertFreePlan(), readUsedNeurons(day)])
    const allowance = { scope: 'account', accountId, cap: 'provider-deny', unit: 'neurons', limit: WORKERS_AI_FREE_DAILY_NEURONS,
      used, reserved: WORKERS_AI_UNREPORTED_NEURONS, requested: WORKERS_AI_REQUEST_NEURONS }
    if (allowance.requested > allowance.limit - allowance.used - allowance.reserved) {
      throw new Error('Workers AI free daily allocation has no safe headroom.')
    }
    return { day, plans, allowance }
  }

  return Object.freeze({
    /** Proves plan and headroom without spending any neurons. */
    async ready() { await observe(); return true },
    async verify(request) {
      if (request?.provider !== PROVIDER) throw new Error('This verifier covers Workers AI only.')
      const observed = await observe(), verifiedAt = now()
      return {
        schema: 'agentic-os/verified-effect-cost-evidence/v1', status: 'verified-zero-cost', provider: PROVIDER,
        mode: 'free-fail-closed', billingPlan: 'free', providerHardCapUsd: null, quotaExhaustion: 'deny',
        paidPlanActive: false, addOnsActive: false, overagesEnabled: false, autoUpgradeEnabled: false,
        accountAllowance: observed.allowance, scopeDigest: request.scopeDigest,
        evidenceDigest: await sha256JsonDigest({ ...observed, scopeDigest: request.scopeDigest }),
        verifiedAt: new Date(verifiedAt).toISOString(), expiresAt: new Date(verifiedAt + 30_000).toISOString(),
      }
    },
  })
}
