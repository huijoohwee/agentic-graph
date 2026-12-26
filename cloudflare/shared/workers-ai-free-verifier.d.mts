import type { ProviderCostEvidenceVerifier } from './workers-ai-cost-gate.mjs'

export const WORKERS_AI_FREE_DAILY_NEURONS: number
export const WORKERS_AI_REQUEST_NEURONS: number
export const WORKERS_AI_UNREPORTED_NEURONS: number
export function createWorkersAiFreeVerifier(options: {
  accountId: string
  token: string
  fetchImpl?: typeof fetch
  now?: () => number
  timeoutMs?: number
}): Readonly<{ ready(): Promise<true>; verify: ProviderCostEvidenceVerifier }>
