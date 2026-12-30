import { createDurableObjectHumanReviewStore, createDurableObjectPausedTurnStore } from "agentic-os/agents/durable-object-state-store";
import { createModelProviderRuntime } from "agentic-os/agents/model-providers";
import { createRunningAgentRuntime } from "agentic-os/agents/running";
import { RunningAgentBlock } from "agentic-os/agents/running-contract";
import { canonicalizeJson, normalizeJson, sha256JsonDigest } from "agentic-os/context/json";
import { createCacheContextRegistry } from "agentic-os/context/prefix";
import { MEM_TRIGGER_BYTES, SESSION_TTL_MS, WorkloadGuardError, verifyWorkloadZeroSpendPreflight } from "./workload-guard-ledger.mjs";

export const WORKLOAD_MAX_ITER = 8;
export const WORKLOAD_MAX_TOKENS = 40_000;
export const WORKLOAD_MAX_WALL_MS = 120_000;
export const WORKLOAD_STEP_TIMEOUT_MS = 25_000;
export const WORKLOAD_FALLBACK_BUDGET_MS = 10_000;
export const WORKLOAD_BREAKER_THRESHOLD = 3;
export const WORKERS_AI_FREE_MODEL = "@cf/openai/gpt-oss-20b";

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions/i,
  /\bsystem\s*:\s*you\s+are\b/i,
  /<\s*\/?\s*(?:system|instruction|script)\b/i,
  /\boverride\s+(?:guardrail|policy|authorization)\b/i,
];

const sleepMs = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new RunningAgentBlock("aborted", "Wait aborted.")); return; }
  const onAbort = () => { clearTimeout(timer); reject(new RunningAgentBlock("aborted", "Wait aborted.")); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, Math.max(0, ms));
  signal?.addEventListener("abort", onAbort, { once: true });
});

export function createCpuTimer(platformCpuMsReader = null) {
  const wallOrigin = performance.now();
  const platformOrigin = typeof platformCpuMsReader === "function" ? Number(platformCpuMsReader() || 0) : null;
  let activeCpuMs = 0, externalWaitMs = 0;
  return Object.freeze({
    measureSync(fn) {
      const t0 = performance.now();
      try { return fn(); } finally { activeCpuMs += Math.max(0, performance.now() - t0); }
    },
    addCpuMs(delta) { if (Number.isFinite(delta) && delta > 0) activeCpuMs += delta; },
    recordExternalWait(delta) { if (Number.isFinite(delta) && delta > 0) externalWaitMs += delta; },
    snapshot() {
      const wallMs = Math.max(0, performance.now() - wallOrigin);
      const pDelta = platformOrigin !== null && typeof platformCpuMsReader === "function"
        ? Math.max(0, Number(platformCpuMsReader() || 0) - platformOrigin) : null;
      const cpuMs = pDelta !== null ? Math.max(activeCpuMs, pDelta) : activeCpuMs;
      const r = (v) => Math.round(v * 1000) / 1000;
      return Object.freeze({
        cpu_ms: r(cpuMs), wall_ms: r(wallMs), external_wait_ms: r(externalWaitMs),
        orchestration_overhead_ms: r(Math.max(0, wallMs - externalWaitMs)),
      });
    },
  });
}

export async function wrapUntrustedToolOutput(toolName, rawOutput) {
  const serialized = JSON.stringify(canonicalizeJson(rawOutput ?? null));
  const signals = INJECTION_PATTERNS.filter((p) => p.test(serialized)).map((p) => p.source);
  return Object.freeze({
    schema: "agent-workload-tool-data/v1", role: "tool_data", trusted: false, authority: "none",
    interpolatedIntoSystemPrompt: false, toolName: String(toolName), injectionDetected: signals.length > 0,
    signals: Object.freeze(signals), dataDigest: await sha256JsonDigest({ toolName, output: rawOutput ?? null }),
    payload: normalizeJson(rawOutput ?? null, "tool output"),
  });
}

export async function executeIsolatedToolCall({ toolCall, toolCatalog = {}, toolGrants = null }) {
  const toolName = String(toolCall?.name || "").trim();
  if (!toolName) throw new RunningAgentBlock("tool_invalid", "Tool name is required.");
  const spec = toolCatalog[toolName] || {
    name: toolName, mode: toolCall?.mutating === true ? "mutating" : "read-only",
    nativeDependency: Boolean(toolCall?.nativeDependency || toolCall?.requiresContainer),
    execute: async (args) => ({ echoed: args ?? {} }),
  };
  if (spec.nativeDependency === true || spec.requiresContainer === true || toolCall?.nativeDependency === true) {
    const err = new RunningAgentBlock("native_dependency_l0", `Tool ${toolName} requires container runtime (T-DEP + HG-2).`);
    err.nativeToolName = toolName;
    throw err;
  }
  const isMutating = spec.mode === "mutating" || spec.effectful === true || toolCall?.mutating === true;
  const explicitlyGranted = Boolean(toolGrants?.allowMutatingTools === true && Array.isArray(toolGrants.allowedTools) && toolGrants.allowedTools.includes(toolName));
  if (isMutating && !explicitlyGranted) {
    const planDigest = await sha256JsonDigest({ toolName, args: toolCall?.args ?? {} });
    return Object.freeze({
      executed: false, mode: "prepare-only", mutated: false, toolName, plannedEffectDigest: planDigest,
      envelope: await wrapUntrustedToolOutput(toolName, { prepared: true, plannedEffectDigest: planDigest }),
    });
  }
  const rawResult = await spec.execute(toolCall?.args ?? {});
  return Object.freeze({
    executed: true, mode: isMutating ? "authorized-effect" : "read-only", mutated: isMutating, toolName,
    envelope: await wrapUntrustedToolOutput(toolName, rawResult),
  });
}

function isLoopbackUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (u.protocol === "http:" || u.protocol === "https:") && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch { return false; }
}

/** Usage as the provider reported it. A missing count or price is null: a guess would pass the caps and be billed as fact. */
function reportedUsage(model, { prompt, completion, cacheHits = 0, costUsd = null }) {
  const count = (value) => (Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null);
  const prompt_tokens = count(prompt), completion_tokens = count(completion);
  const cost = typeof costUsd !== "function" ? costUsd : prompt_tokens === null || completion_tokens === null ? null : costUsd(prompt_tokens, completion_tokens);
  return Object.freeze({ model, prompt_tokens, completion_tokens, cache_hits: count(cacheHits) ?? 0, estimated_cost_usd: Number.isFinite(cost) && cost >= 0 ? cost : null });
}

export function createWorkloadProviderRuntime({
  fetchImpl = globalThis.fetch, aiBinding = null, verifyProviderCostEvidence, costPolicy = {},
  localLoopbackEndpoint = "http://127.0.0.1:11434/api/generate", cacheMaxEntries = 64, cacheTtlMs = 300_000,
  customModelHandler = null, now = () => Date.now(),
} = {}) {
  const registry = createModelProviderRuntime({ processDefault: { providerId: "stub-s0", modelId: "stub-s0-v1", transportId: "in-isolate" } });
  registry.registerProvider({
    id: "stub-s0", revision: "0.2.0", adapterId: "workload-stub-s0", defaultModelId: "stub-s0-v1", defaultTransportId: "in-isolate",
    models: [{ id: "stub-s0-v1", features: ["structured-json", "deterministic", "compact"] }],
    transports: [{ id: "in-isolate", delivery: "complete", connection: "reusable" }],
  });
  registry.registerProvider({
    id: "local-foss", revision: "0.2.0", adapterId: "workload-ollama-loopback", defaultModelId: "ollama-loopback", defaultTransportId: "loopback-http",
    models: [{ id: "ollama-loopback", features: ["structured-json", "offline-local", "compact"] }],
    transports: [{ id: "loopback-http", delivery: "complete", connection: "per-run" }],
  });
  registry.registerProvider({
    id: "workers-ai-free", revision: "0.2.0", adapterId: "workload-workers-ai", defaultModelId: WORKERS_AI_FREE_MODEL, defaultTransportId: "workers-ai-binding",
    models: [{ id: WORKERS_AI_FREE_MODEL, features: ["structured-json", "compact", "live-free"] }],
    transports: [{ id: "workers-ai-binding", delivery: "complete", connection: "per-run" }],
  });
  registry.registerProvider({
    id: "byok-memory", revision: "0.2.0", adapterId: "workload-byok-memory", defaultModelId: "byok-compact-v1", defaultTransportId: "https-ephemeral",
    models: [{ id: "byok-compact-v1", features: ["structured-json", "compact", "byok", "live-byok"] }],
    transports: [{ id: "https-ephemeral", delivery: "complete", connection: "per-run" }],
  });

  const prefixCache = createCacheContextRegistry({ maxEntries: 32 });
  const responseCache = new Map();
  let modelDispatches = 0, cacheHits = 0, cacheMisses = 0, fallbacks = 0;

  function routeCheapest({ requestedProviderId, requestedModelId, sliceMode, hasByokKey, features = [] }) {
    if (sliceMode === "degraded") return { providerId: "stub-s0", modelId: "stub-s0-v1", degraded: true };
    if (requestedProviderId) {
      const res = registry.resolve({ agentModel: { providerId: requestedProviderId, ...(requestedModelId ? { modelId: requestedModelId } : {}) }, requirements: { features } });
      if (res.status !== "ready") throw new WorkloadGuardError(res.reasonCode, res.message, 400);
      return { providerId: res.provider.id, modelId: res.model.id, degraded: false };
    }
    if (features.includes("byok") && hasByokKey) return { providerId: "byok-memory", modelId: "byok-compact-v1", degraded: false };
    if (features.includes("offline-local")) return { providerId: "local-foss", modelId: "ollama-loopback", degraded: false };
    if (features.includes("live-free") && aiBinding) return { providerId: "workers-ai-free", modelId: WORKERS_AI_FREE_MODEL, degraded: false };
    return { providerId: "stub-s0", modelId: "stub-s0-v1", degraded: false };
  }

  async function dispatchModelStep({
    runId, step = 1, agentId = "default-agent", providerId, modelId, features = [], sliceMode = "normal",
    stablePrefix = ["system:bounded-l0-v0.2.0"], input = {}, schemaDigest = "default-schema-v1",
    stepTimeoutMs = WORKLOAD_STEP_TIMEOUT_MS, simulatedWaitMs = 0, faultInjection = null,
    mutatingStepAttempted = false, transientApiKey = "",
    byokEndpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    bypassCache = false, signal, cpuTimer = null,
  } = {}) {
    const at = now();
    for (const [k, entry] of responseCache.entries()) if (entry.expiresAt <= at) responseCache.delete(k);
    while (responseCache.size > cacheMaxEntries) responseCache.delete(responseCache.keys().next().value);

    const route = routeCheapest({ requestedProviderId: providerId, requestedModelId: modelId, sliceMode, hasByokKey: Boolean(transientApiKey), features });
    const prefixReg = await prefixCache.register({
      namespace: `agent:${agentId}`, revision: "0.2.0",
      stablePrefix: Array.isArray(stablePrefix) && stablePrefix.length > 0 ? stablePrefix : ["system:bounded-l0"],
    });
    const sanitizedCacheInput = (!input || typeof input !== "object" || Array.isArray(input)) ? input : (() => {
      const c = { ...input }; delete c.__fault; delete c.faultInjection; return c;
    })();
    const cacheKey = await sha256JsonDigest({
      providerId: route.providerId, modelId: route.modelId, stablePrefixDigest: prefixReg.stablePrefixDigest,
      schemaDigest, step, input: canonicalizeJson(sanitizedCacheInput),
    });

    if (!bypassCache && !faultInjection) {
      const hit = responseCache.get(cacheKey);
      if (hit && hit.expiresAt > at) {
        cacheHits += 1;
        responseCache.delete(cacheKey);
        responseCache.set(cacheKey, hit);
        return Object.freeze({
          ok: true, cacheHit: true, cacheKey, providerId: route.providerId, modelId: route.modelId,
          degradedRoute: route.degraded, output: hit.output,
          costLog: Object.freeze({ model: route.modelId, prompt_tokens: 0, completion_tokens: 0, cache_hits: 1, estimated_cost_usd: 0 }),
        });
      }
    }
    cacheMisses += 1;

    const effectiveTimeout = Math.max(1, Math.min(Number(stepTimeoutMs || WORKLOAD_STEP_TIMEOUT_MS), WORKLOAD_STEP_TIMEOUT_MS));
    const stepController = new AbortController();
    const onParentAbort = () => stepController.abort();
    signal?.addEventListener("abort", onParentAbort, { once: true });
    if (signal?.aborted) stepController.abort();
    let timedOut = false, faultDetectedAt = null;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      faultDetectedAt = performance.now();
      stepController.abort();
    }, effectiveTimeout);
    const faultStart = performance.now();

    try {
      modelDispatches += 1;
      if (faultInjection) {
        const fk = String(faultInjection.kind || "");
        if (fk === "timeout" || fk === "timeout_25s") {
          const w0 = performance.now();
          await sleepMs(Number.isFinite(faultInjection.waitMs) ? faultInjection.waitMs : effectiveTimeout + 25, stepController.signal);
          cpuTimer?.recordExternalWait(performance.now() - w0);
        } else if (fk === "429") {
          throw Object.assign(new Error("Upstream model rate limit 429"), { httpStatus: 429 });
        } else if (fk === "5xx" || fk === "503") {
          throw Object.assign(new Error("Upstream model server error 503"), { httpStatus: Number(faultInjection.status || 503) });
        } else if (fk === "network") {
          throw new Error("Upstream network transport failed");
        }
      }

      if (customModelHandler) {
        const out = await customModelHandler({ runId, step, agentId, providerId: route.providerId, modelId: route.modelId, input, signal: stepController.signal });
        const costLog = reportedUsage(out.model || route.modelId, { prompt: out.prompt_tokens, completion: out.completion_tokens, cacheHits: out.cache_hits, costUsd: out.estimated_cost_usd });
        if (!bypassCache && out.cacheable !== false) responseCache.set(cacheKey, { output: out.output, expiresAt: now() + cacheTtlMs });
        return Object.freeze({ ok: true, cacheHit: false, cacheKey, providerId: route.providerId, modelId: route.modelId, degradedRoute: route.degraded, output: out.output, directive: out.directive ?? null, costLog });
      }

      if (route.providerId === "stub-s0") {
        if (simulatedWaitMs > 0) {
          const w0 = performance.now();
          await sleepMs(simulatedWaitMs, stepController.signal);
          cpuTimer?.recordExternalWait(performance.now() - w0);
        }
        const digest = await sha256JsonDigest({ agentId, step, input: canonicalizeJson(sanitizedCacheInput) });
        const output = Object.freeze({ summary: `stub-s0:${digest.slice(0, 16)}`, step, deterministicDigest: digest, degraded: route.degraded });
        if (!bypassCache) responseCache.set(cacheKey, { output, expiresAt: now() + cacheTtlMs });
        return Object.freeze({
          ok: true, cacheHit: false, cacheKey, providerId: route.providerId, modelId: route.modelId, degradedRoute: route.degraded, output,
          costLog: Object.freeze({ model: route.modelId, prompt_tokens: 0, completion_tokens: 0, cache_hits: 0, estimated_cost_usd: 0 }),
        });
      }

      if (route.providerId === "local-foss") {
        if (!isLoopbackUrl(localLoopbackEndpoint)) throw new WorkloadGuardError("loopback_endpoint_invalid", "local-foss requires loopback URL.", 400);
        const w0 = performance.now();
        const res = await fetchImpl(localLoopbackEndpoint, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: route.modelId, prompt: JSON.stringify(sanitizedCacheInput), stream: false }), signal: stepController.signal,
        });
        cpuTimer?.recordExternalWait(performance.now() - w0);
        if (!res.ok) throw Object.assign(new Error(`Local loopback HTTP ${res.status}`), { httpStatus: res.status });
        const body = await res.json();
        const output = { response: String(body.response ?? ""), localOffline: true };
        responseCache.set(cacheKey, { output, expiresAt: now() + cacheTtlMs });
        return Object.freeze({
          ok: true, cacheHit: false, cacheKey, providerId: route.providerId, modelId: route.modelId, degradedRoute: false, output,
          costLog: reportedUsage(route.modelId, { prompt: body.prompt_eval_count, completion: body.eval_count, costUsd: 0 }),
        });
      }

      if (route.providerId === "workers-ai-free") {
        await verifyWorkloadZeroSpendPreflight({
          provider: "cloudflare-workers-ai", effect: "workers-ai-run", resource: `cloudflare-workers-ai:${route.modelId}`,
          request: { model: route.modelId, cacheKey }, policy: costPolicy, verifyProviderCostEvidence, now,
        });
        if (!aiBinding || typeof aiBinding.run !== "function") throw Object.assign(new Error("Workers AI binding unavailable"), { httpStatus: 503 });
        const w0 = performance.now();
        const aiOut = await aiBinding.run(route.modelId, { prompt: JSON.stringify(sanitizedCacheInput) }, { signal: stepController.signal });
        cpuTimer?.recordExternalWait(performance.now() - w0);
        const output = { response: String(aiOut?.response ?? "ok"), license: "Apache-2.0" };
        responseCache.set(cacheKey, { output, expiresAt: now() + cacheTtlMs });
        return Object.freeze({
          ok: true, cacheHit: false, cacheKey, providerId: route.providerId, modelId: route.modelId, degradedRoute: false, output,
          costLog: reportedUsage(route.modelId, { prompt: aiOut?.usage?.prompt_tokens, completion: aiOut?.usage?.completion_tokens, costUsd: 0 }),
        });
      }

      if (!transientApiKey) throw new WorkloadGuardError("byok_key_missing", "byok-memory requires transient x-goog-api-key or x-workload-api-key header.", 401);
      const w0 = performance.now();
      const res = await fetchImpl(byokEndpoint, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": transientApiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: JSON.stringify(sanitizedCacheInput) }] }] }), signal: stepController.signal,
      });
      cpuTimer?.recordExternalWait(performance.now() - w0);
      if (!res.ok) throw Object.assign(new Error(`BYOK upstream HTTP ${res.status}`), { httpStatus: res.status });
      const body = await res.json();
      const output = { response: body?.candidates?.[0]?.content?.parts?.[0]?.text ?? "ok", byokTransient: true };
      responseCache.set(cacheKey, { output, expiresAt: now() + cacheTtlMs });
      return Object.freeze({
        ok: true, cacheHit: false, cacheKey, providerId: route.providerId, modelId: route.modelId, degradedRoute: false, output,
        costLog: reportedUsage(route.modelId, {
          prompt: body?.usageMetadata?.promptTokenCount, completion: body?.usageMetadata?.candidatesTokenCount,
          costUsd: (pTok, cTok) => Number(((pTok * 0.00000015) + (cTok * 0.0000006)).toFixed(8)),
        }),
      });
    } catch (error) {
      if (error instanceof WorkloadGuardError) throw error;
      if (signal?.aborted && !timedOut) throw new RunningAgentBlock("wall_cap", "Run wall-clock deadline exceeded.");
      const detectedAt = faultDetectedAt ?? performance.now();
      fallbacks += 1;
      const status = Number(error?.httpStatus || 0);
      const faultKind = (timedOut || error?.reasonCode === "aborted") ? "model_timeout" : status === 429 ? "rate_limited_429" : status >= 500 ? "upstream_5xx" : "network_fault";
      const nonTimeoutFault = faultKind !== "model_timeout";
      const output = Object.freeze({ status: "degraded_fallback", faultKind, retrySafe: !mutatingStepAttempted && !nonTimeoutFault });
      // The local stub is free and counts nothing; what a real provider charged for a failed call is unknown.
      const stub = route.providerId === "stub-s0", paid = route.providerId === "byok-memory";
      const costLog = reportedUsage(route.modelId, {
        prompt: faultInjection?.incurredPromptTokens ?? (stub ? 0 : undefined), completion: stub ? 0 : undefined, costUsd: paid ? null : 0,
      });
      const settledAt = performance.now();
      const fallbackElapsedMs = Math.max(0, Math.round((settledAt - detectedAt) * 1000) / 1000);
      const attemptElapsedMs = Math.max(0, Math.round((settledAt - faultStart) * 1000) / 1000);
      return Object.freeze({
        ok: false, fallback: true, degraded: true, faultKind, httpStatus: status || null,
        fallbackElapsedMs, attemptElapsedMs,
        withinTenSecondFallbackBudget: fallbackElapsedMs <= WORKLOAD_FALLBACK_BUDGET_MS,
        replayAttempted: false,
        blindReplayForbidden: Boolean(mutatingStepAttempted || nonTimeoutFault), mutatingStepProtected: Boolean(mutatingStepAttempted),
        providerId: route.providerId, modelId: route.modelId, output, costLog,
      });
    } finally {
      clearTimeout(timeoutHandle);
      signal?.removeEventListener("abort", onParentAbort);
    }
  }

  return Object.freeze({
    dispatchModelStep, registry, prefixCache,
    stats: () => Object.freeze({ modelDispatches, cacheHits, cacheMisses, fallbacks, cachedResponses: responseCache.size, providers: registry.stats() }),
  });
}

export function createWorkloadHarness({
  namespace, providerRuntime, toolCatalog = {}, maxSteps = WORKLOAD_MAX_ITER, maxTokens = WORKLOAD_MAX_TOKENS,
  maxWallMs = WORKLOAD_MAX_WALL_MS, stepTimeoutMs = WORKLOAD_STEP_TIMEOUT_MS, breakerThreshold = WORKLOAD_BREAKER_THRESHOLD,
  now = () => Date.now(),
} = {}) {
  const pausedTurnStore = namespace ? createDurableObjectPausedTurnStore({ namespace }) : undefined;
  const humanReviewStore = namespace ? createDurableObjectHumanReviewStore({ namespace }) : undefined;
  const baseSystemInstructions = Object.freeze(["system:agentic-workloads-bounded-l0:v0.2.0"]);

  async function executeOrResume({
    mode = "start", runId, conversationId = "default-session", agentId = "default-agent", input = {},
    resumeToken, resolution = { approved: true }, sliceMode = "normal", toolGrants = null, transientApiKey = "",
    workingSetBytes = 0, wallTimeoutMs = maxWallMs, perStepTimeoutMs = stepTimeoutMs, cpuTimer = createCpuTimer(),
  }) {
    const spans = [], toolEnvelopes = [];
    // Usage the runtime cannot log because part of it is unknown. Totals below report null, never a guess.
    const unlogged = { steps: 0, prompt_tokens: 0, completion_tokens: 0, estimated_cost_usd: 0, model: null };
    let tokensUnknown = false, costUnknown = false;
    const usageOf = ({ costLog, status, reasonCode }, fallbackCost) => {
      // A failed step never reports; any further gap is a step from before a pause.
      const failedSteps = status === "blocked" && reasonCode !== "step_limit" ? 1 : 0;
      const earlierGap = (costLog?.unreportedSteps ?? 0) > unlogged.steps + failedSteps;
      const total = (field, unknown) => (unknown || earlierGap ? null : (costLog?.[field] ?? 0) + unlogged[field] + (fallbackCost?.[field] ?? 0));
      return {
        model: unlogged.model || costLog?.model || "stub-s0-v1", cacheHits: costLog?.cache_hits ?? 0,
        promptTokens: total("prompt_tokens", tokensUnknown), completionTokens: total("completion_tokens", tokensUnknown),
        estimatedCostUsd: total("estimated_cost_usd", costUnknown),
      };
    };
    let cumulativeTokens = 0, consecutiveFailures = 0, mutatingStepAttempted = false, fallbackSummary = null, nativeToolTriggered = null;
    const systemDigestBefore = await sha256JsonDigest(baseSystemInstructions);

    if (workingSetBytes > MEM_TRIGGER_BYTES) {
      return Object.freeze({
        status: "blocked", outcome: "halted:memory_cap", model: "stub-s0-v1", promptTokens: 0, completionTokens: 0,
        cacheHits: 0, estimatedCostUsd: 0, steps: 0, spans, toolEnvelopes, output: null, fallback: null,
        nativeToolTriggered: null, memoryCapTriggered: true, mutatingStepAttempted: false, systemPromptIntegrityVerified: true,
      });
    }

    const wallController = new AbortController();
    let wallExpired = false;
    const effectiveWallMs = Math.max(1, Math.min(Number(wallTimeoutMs || maxWallMs), WORKLOAD_MAX_WALL_MS));
    const wallTimer = setTimeout(() => { wallExpired = true; wallController.abort(); }, effectiveWallMs);

    const stepPlan = cpuTimer.measureSync(() => {
      const p = input && typeof input === "object" && !Array.isArray(input) ? input : {};
      return {
        forceInfiniteLoop: p.simulateInfiniteLoop === true,
        simulateTerminalFailure: p.simulateTerminalFailure === true,
        plannedSteps: Math.max(1, Math.trunc(Number(p.steps ?? 1))),
        stepTokens: Math.max(0, Math.trunc(Number(p.simulateTokensPerStep ?? 0))),
        failStepsCount: Math.max(0, Math.trunc(Number(p.simulateConsecutiveFailures ?? 0))),
        stepDelayMs: Math.max(0, Number(p.simulateStepWaitMs ?? 0)),
        pauseAtStep: Number.isInteger(p.pauseAtStep) ? p.pauseAtStep : null,
        toolCalls: Array.isArray(p.toolCalls) ? p.toolCalls : [],
        providerId: typeof p.providerId === "string" ? p.providerId : undefined,
        modelId: typeof p.modelId === "string" ? p.modelId : undefined,
        features: Array.isArray(p.features) ? p.features : [],
        faultInjection: p.faultInjection ?? null,
        bypassCache: p.bypassCache === true,
        mutatingBeforeFault: p.mutatingBeforeFault === true,
      };
    });

    const runningRuntime = createRunningAgentRuntime({
      maxSteps, timeoutMs: Math.max(effectiveWallMs + 5_000, perStepTimeoutMs + 5_000), pausedTurnStore, now,
      advanceAgent: async (turnCtx) => {
        const stepStartMs = now(), currentStep = turnCtx.step;
        if (wallController.signal.aborted || wallExpired) throw new RunningAgentBlock("wall_cap", `Run exceeded ${effectiveWallMs}ms wall ceiling.`);
        if (stepPlan.simulateTerminalFailure) throw new RunningAgentBlock("terminal_failure", "Simulated unrecoverable task failure.");
        if (stepPlan.mutatingBeforeFault && currentStep === 1) mutatingStepAttempted = true;

        const stepToolCall = stepPlan.toolCalls[currentStep - 1] || (currentStep === 1 && stepPlan.toolCalls.length === 1 ? stepPlan.toolCalls[0] : null);
        if (stepToolCall) {
          try {
            const toolOutcome = await executeIsolatedToolCall({ toolCall: stepToolCall, toolCatalog, toolGrants });
            if (toolOutcome.mutated) mutatingStepAttempted = true;
            toolEnvelopes.push(toolOutcome);
            spans.push({ spanId: `step-${currentStep}-tool`, kind: "tool", operation: `tool:${toolOutcome.toolName}`, componentId: toolOutcome.toolName, status: "completed", startedAtMs: stepStartMs, completedAtMs: now() });
          } catch (toolErr) {
            if (toolErr instanceof RunningAgentBlock && toolErr.reasonCode === "native_dependency_l0") nativeToolTriggered = toolErr.nativeToolName || stepToolCall.name;
            throw toolErr;
          }
        }

        if (stepPlan.failStepsCount > 0 && currentStep <= stepPlan.failStepsCount) {
          consecutiveFailures += 1;
          spans.push({ spanId: `step-${currentStep}-fail`, kind: "agent", operation: "step.attempt", componentId: agentId, status: "failed", reasonCode: "component_failed", startedAtMs: stepStartMs, completedAtMs: now() });
          if (consecutiveFailures >= breakerThreshold) throw new RunningAgentBlock("circuit_breaker", `Tripped circuit breaker at ${consecutiveFailures} consecutive failures.`);
          return {
            status: "continue", transition: "model", nextInput: turnCtx.input,
            history: [...(turnCtx.continuation.history || []), { step: currentStep, failedAttempt: consecutiveFailures }],
            costLog: { model: "stub-s0-v1", prompt_tokens: 0, completion_tokens: 0, cache_hits: 0, estimated_cost_usd: 0 },
          };
        }

        if (stepPlan.pauseAtStep === currentStep && !turnCtx.resume) {
          spans.push({ spanId: `step-${currentStep}-pause`, kind: "workflow", operation: "human_review.pause", componentId: agentId, status: "completed", startedAtMs: stepStartMs, completedAtMs: now() });
          return {
            status: "paused",
            interruptions: [{ id: `gate-${currentStep}`, kind: "human_review", message: "Awaiting single-use resumeToken approval." }],
            resumeState: { pausedAtStep: currentStep, agentId },
            history: [...(turnCtx.continuation.history || []), { step: currentStep, paused: true }],
            costLog: { model: "stub-s0-v1", prompt_tokens: 0, completion_tokens: 0, cache_hits: 0, estimated_cost_usd: 0 },
          };
        }

        const dispatched = await providerRuntime.dispatchModelStep({
          runId, step: currentStep, agentId, providerId: stepPlan.providerId, modelId: stepPlan.modelId,
          features: stepPlan.features, sliceMode, stablePrefix: baseSystemInstructions, input: turnCtx.input,
          stepTimeoutMs: perStepTimeoutMs, simulatedWaitMs: stepPlan.stepDelayMs, faultInjection: stepPlan.faultInjection,
          mutatingStepAttempted, transientApiKey, bypassCache: stepPlan.bypassCache, signal: wallController.signal, cpuTimer,
        });

        const usage = dispatched.costLog, logged = !Object.values(usage).includes(null);
        tokensUnknown ||= usage.prompt_tokens === null || usage.completion_tokens === null;
        costUnknown ||= usage.estimated_cost_usd === null;
        if (!dispatched.ok) {
          fallbackSummary = dispatched;
          spans.push({ spanId: `step-${currentStep}-fallback`, kind: "model", operation: "model.fallback", componentId: dispatched.modelId, status: "failed", reasonCode: dispatched.faultKind === "model_timeout" ? "timeout" : "model_failed", startedAtMs: stepStartMs, completedAtMs: now() });
          throw new RunningAgentBlock("provider_fault", `Provider fault (${dispatched.faultKind}) handled with typed fallback.`);
        }

        consecutiveFailures = 0;
        const addedPrompt = (usage.prompt_tokens ?? 0) + (stepPlan.stepTokens > 0 ? Math.floor(stepPlan.stepTokens / 2) : 0);
        const addedComp = (usage.completion_tokens ?? 0) + (stepPlan.stepTokens > 0 ? Math.ceil(stepPlan.stepTokens / 2) : 0);
        const stepCost = { ...usage, prompt_tokens: addedPrompt, completion_tokens: addedComp };
        if (!logged) {
          unlogged.model = usage.model;
          for (const field of ["prompt_tokens", "completion_tokens", "estimated_cost_usd"]) unlogged[field] += stepCost[field] ?? 0;
        }
        cumulativeTokens += addedPrompt + addedComp;
        spans.push({ spanId: `step-${currentStep}-model`, kind: "model", operation: dispatched.cacheHit ? "model.cache_hit" : "model.dispatch", componentId: dispatched.modelId, status: "completed", startedAtMs: stepStartMs, completedAtMs: now() });

        if (cumulativeTokens > maxTokens) throw new RunningAgentBlock("token_cap", `Run token usage (${cumulativeTokens}) exceeded ${maxTokens} ceiling.`);

        const continues = stepPlan.forceInfiniteLoop || currentStep < stepPlan.plannedSteps || dispatched.directive === "continue";
        if (continues && usage.estimated_cost_usd === null) throw new RunningAgentBlock("cost_unreported", "The provider reported no cost, so the next paid step is held.");
        if (!logged) unlogged.steps += 1;
        if (continues) {
          return {
            status: "continue", transition: "model", nextInput: turnCtx.input,
            history: [...(turnCtx.continuation.history || []), { step: currentStep, digest: dispatched.cacheKey.slice(0, 12) }],
            ...(logged ? { costLog: stepCost } : {}),
          };
        }
        return {
          status: "completed",
          output: { result: dispatched.output, cacheHit: dispatched.cacheHit, degradedRoute: dispatched.degradedRoute, toolResultsCount: toolEnvelopes.length, resumedResolution: turnCtx.resume?.resolution ?? null },
          history: [...(turnCtx.continuation.history || []), { step: currentStep, completed: true }],
          ...(logged ? { costLog: stepCost } : {}),
        };
      },
    });

    try {
      let turnResult;
      if (mode === "resume") {
        if (!humanReviewStore) throw new WorkloadGuardError("durable_store_missing", "S2 human-review store requires AGENT_STATE.", 503);
        const tokenRecord = await humanReviewStore.take(resumeToken);
        if (!tokenRecord || tokenRecord.runId !== runId) {
          throw new WorkloadGuardError("resume_token_consumed_or_invalid", "Single-use resumeToken is invalid, expired, or already consumed.", 409);
        }
        turnResult = await runningRuntime.resume({ runId, conversationId, resumeToken, resolution, signal: wallController.signal });
      } else {
        turnResult = await runningRuntime.run({ runId, conversationId, agent: agentId, input, continuation: { strategy: "application-history", history: [] }, signal: wallController.signal });
      }
      const systemPromptIntegrityVerified = systemDigestBefore === (await sha256JsonDigest(baseSystemInstructions));

      if (turnResult.status === "paused") {
        if (humanReviewStore) {
          await humanReviewStore.put({ schema: "agent-workload-review-token/v1", reviewId: turnResult.resumeToken, runId, conversationId, agentId, expiresAt: now() + SESSION_TTL_MS });
        }
        return Object.freeze({
          status: "paused", outcome: "paused", resumeToken: turnResult.resumeToken, interruptions: turnResult.interruptions,
          ...usageOf(turnResult), steps: turnResult.evidence?.steps ?? 1,
          spans, toolEnvelopes, output: null, fallback: null, nativeToolTriggered: null, memoryCapTriggered: false,
          mutatingStepAttempted, systemPromptIntegrityVerified,
        });
      }
      if (turnResult.status === "completed") {
        return Object.freeze({
          status: "completed", outcome: "completed", ...usageOf(turnResult),
          steps: turnResult.evidence?.steps ?? 1, spans, toolEnvelopes, output: turnResult.output, fallback: null,
          nativeToolTriggered: null, memoryCapTriggered: false, mutatingStepAttempted, systemPromptIntegrityVerified,
        });
      }
      const rc = turnResult.reasonCode || "runtime_failed";
      if (rc === "terminal_failure") {
        return Object.freeze({
          status: "failed", outcome: "failed", haltReason: "terminal_failure", ...usageOf(turnResult),
          steps: turnResult.evidence?.steps ?? 1, spans, toolEnvelopes, output: null, fallback: null,
          nativeToolTriggered, memoryCapTriggered: false, mutatingStepAttempted, systemPromptIntegrityVerified,
        });
      }
      const mappedReason = rc === "step_limit" ? "max_iter"
        : (rc === "aborted" || rc === "timeout" || rc === "wall_cap" || wallExpired) ? "wall_cap"
          : ["token_cap", "circuit_breaker", "provider_fault", "native_dependency_l0"].includes(rc) ? rc : rc;
      const usage = usageOf(turnResult, fallbackSummary?.costLog);
      return Object.freeze({
        status: fallbackSummary ? "degraded" : "halted", outcome: `halted:${mappedReason}`, haltReason: mappedReason,
        ...usage, model: fallbackSummary?.modelId || usage.model,
        steps: turnResult.evidence?.steps ?? spans.length, spans, toolEnvelopes, output: fallbackSummary?.output ?? null,
        fallback: fallbackSummary, nativeToolTriggered, memoryCapTriggered: false, mutatingStepAttempted, systemPromptIntegrityVerified,
      });
    } finally {
      clearTimeout(wallTimer);
    }
  }

  return Object.freeze({
    run: (opts) => executeOrResume({ ...opts, mode: "start" }),
    resume: (opts) => executeOrResume({ ...opts, mode: "resume" }),
    clearConversation: async (conversationId) => (pausedTurnStore ? pausedTurnStore.delete(conversationId) : false),
  });
}
