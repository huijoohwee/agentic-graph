interface WorkersAiOverflowEnv {
  /** Provision with `wrangler secret put`; must match the travel-commerce caller secret. */
  INFERENCE_OVERFLOW_TOKEN: string
  AI: Ai
  ALLOWED_MODELS_JSON: string
  /** The account that runs this Worker and owns its Workers AI allocation. */
  WORKERS_AI_ACCOUNT_ID: string
  /** Read-only token: Billing Read and Account Analytics Read, scoped to that account. */
  WORKERS_AI_COST_TOKEN: string
}
