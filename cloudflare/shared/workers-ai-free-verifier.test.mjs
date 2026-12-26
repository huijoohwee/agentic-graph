import assert from 'node:assert/strict'
import test from 'node:test'
import { createZeroCostWorkersAiBinding } from './workers-ai-cost-gate.mjs'
import { createWorkersAiFreeVerifier } from './workers-ai-free-verifier.mjs'

const accountId = '1'.repeat(32), token = 't'.repeat(40)
const cloudflare = ({ plans = [], neurons = 0, usage, subscriptions, status = 200 } = {}) => {
  const calls = []
  return { calls, fetchImpl: async (url, init) => {
    calls.push({ url, init })
    const body = url.endsWith('/graphql')
      ? usage ?? { data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: neurons ? [{ sum: { totalNeurons: neurons } }] : [] }] } } }
      : subscriptions ?? { success: true, result: plans.map(([id, price = 0]) => ({ price, rate_plan: { id } })), result_info: { total_count: plans.length } }
    return Response.json(body, { status })
  } }
}
const verifierFor = provider => createWorkersAiFreeVerifier({ accountId, token, fetchImpl: provider.fetchImpl })
const run = async provider => {
  let calls = 0
  const verifier = verifierFor(provider)
  const ai = createZeroCostWorkersAiBinding({ async run() { calls += 1; return { response: 'ok' } } },
    { bindingName: 'AI', verifyProviderCostEvidence: verifier.verify })
  const result = await ai.run('@cf/openai/gpt-oss-20b', { prompt: 'hello' }).then(() => null, error => error)
  return { calls, error: result }
}

test('a proven Free plan with headroom satisfies the shared gate using fresh evidence per call', async () => {
  const provider = cloudflare({ plans: [['r2_paid'], ['teams_free'], ['free']], neurons: 6_999.2 })
  assert.deepEqual(await run(provider), { calls: 1, error: null })
  assert.equal(await verifierFor(provider).ready(), true)
  assert.equal(provider.calls.length, 4)
  assert.ok(provider.calls.every(({ url, init }) => url.startsWith('https://api.cloudflare.com/client/v4/')
    && !url.includes(token) && init.redirect === 'error'))
})

test('paid, unknown, incomplete, exhausted or unreadable evidence blocks before any inference', async () => {
  for (const options of [
    { plans: [['workers_paid', 5]] }, { plans: [['free', 5]] }, { plans: [['new_plan']] },
    { subscriptions: { success: true, result: [{}] } }, { subscriptions: { success: false, result: [] } },
    { subscriptions: { success: true, result: [], result_info: { total_count: 1 } } },
    { neurons: 7_001 }, { neurons: 10_000 }, { status: 403 },
    { usage: { data: null, errors: [{ message: 'denied' }] } }, { usage: { data: { viewer: { accounts: [] } } } },
    { usage: { data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [{ sum: {} }] }] } } } },
  ]) {
    const result = await run(cloudflare(options))
    assert.equal(result.calls, 0, JSON.stringify(options)); assert.ok(result.error instanceof Error)
    await assert.rejects(() => verifierFor(cloudflare(options)).ready())
  }
})

test('malformed identity and other providers are rejected', async () => {
  assert.throws(() => createWorkersAiFreeVerifier({ accountId: 'account', token }), /account is malformed/)
  assert.throws(() => createWorkersAiFreeVerifier({ accountId, token: 'short' }), /token is missing/)
  await assert.rejects(async () => verifierFor(cloudflare()).verify({ provider: 'cloudflare-r2' }), /Workers AI only/)
})
