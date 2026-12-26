const r2Meter = (unit, limit, used, requested = 0) => ({
  scope: 'account', accountId: 'fixture', cap: 'owner-margin', unit, limit, used, reserved: 0, requested,
})
export const r2TestMeters = [
  r2Meter('r2-standard-peak-bytes/31-days', 10_000_000_000, 108_796_587, 5),
  r2Meter('r2-class-a-operations/31-days', 1_000_000, 35, 1),
  r2Meter('r2-class-b-operations/31-days', 10_000_000, 23, 1),
]

export function createMeteredR2TestVerifier(freeAllowances = r2TestMeters) {
  return async request => {
    const { accountAllowance, ...proof } = await createZeroCostR2TestVerifier()(request)
    return {
      ...proof, mode: 'free-allowance', billingPlan: 'metered', providerHardCapUsd: null,
      quotaExhaustion: 'bill', overagesEnabled: true, freeAllowances,
    }
  }
}

export function createZeroCostR2TestVerifier(overrides = {}) {
  return async request => {
    const mode = overrides.mode ?? 'provider-hard-cap'
    return {
      schema: 'agentic-os/verified-effect-cost-evidence/v1',
      status: 'verified-zero-cost',
      provider: request.provider,
      mode,
      ...(mode === 'non-billable' ? {} : { accountAllowance: { scope: 'account', accountId: 'fixture', cap: 'provider-deny', unit: 'calls', limit: 100, used: 1, reserved: 0, requested: 1 } }),
      billingPlan: mode === 'free-fail-closed' ? 'free' : mode === 'non-billable' ? 'none' : 'free',
      providerHardCapUsd: mode === 'provider-hard-cap' ? 0 : null,
      quotaExhaustion: mode === 'free-fail-closed' ? 'deny' : 'not-applicable',
      paidPlanActive: false,
      addOnsActive: false,
      overagesEnabled: false,
      autoUpgradeEnabled: false,
      evidenceDigest: 'a'.repeat(64),
      scopeDigest: request.scopeDigest,
      verifiedAt: request.observedAt,
      expiresAt: new Date(Date.parse(request.observedAt) + 60_000).toISOString(),
    }
  }
}
