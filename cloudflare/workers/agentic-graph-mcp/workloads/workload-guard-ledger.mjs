import { AgentState as BaseAgentState, stateJson } from "agentic-os/agents/agent-state";
import { AGENT_TOOLKIT_DEFAULTS, AGENT_TOOLKIT_RUN_SCHEMA } from "agentic-os/agents/toolkit-contract";
import {
  completeToolkitRun, createToolkitRun, digestToolkitEvidence,
  finishToolkitSpan, projectToolkitRun, startToolkitSpan,
} from "agentic-os/agents/toolkit-ledger";
import { profileToolkitRun } from "agentic-os/agents/toolkit-profiler";
import { canonicalizeJson, normalizeJson, sha256JsonDigest, verifyProviderCostEvidenceBeforeCall } from "agentic-os/context/json";

export const WORKLOAD_RECEIPT_SCHEMA = "agent-workload-receipt/v1";
export const WORKLOAD_TRIGGER_SCHEMA = "agent-workload-trigger/v1";
export const WORKLOAD_ROLLUP_SCHEMA = "agent-workload-rollup/v1";
export const WORKLOAD_EXPORT_SCHEMA = "agent-workload-ledger-export/v1";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000, ROLLUP_MONTH_RETENTION = 13;
export const MAX_TRACE_SPANS = 32, MAX_RETAINED_SUMMARIES = 512;
export const CPU_TRIGGER_MS = 8, MEM_TRIGGER_BYTES = 100 * 1024 * 1024;
export const DEFAULT_ACCOUNT_DAILY_LIMIT = 100_000, DEFAULT_OWNER_SLICE_RATIO = 0.2;
export const DEFAULT_DEGRADE_RATIO = 0.8, DEFAULT_HALT_RATIO = 1.0, DEFAULT_MAX_SUBREQUESTS = 40;
export const MAX_WORKLOAD_BODY_BYTES = 65_536;
export const WORKLOAD_CONTROL_PLANE_INVOKE_PATH = "/agentic-os/control-plane/workloads/invoke";

const TRIGGER_CODES = new Set(["T-QUOTA", "T-CPU", "T-MEM", "T-DEP"]);
const FORBIDDEN_PROMPT_KEYS = new Set(["prompt", "rawPrompt", "promptBody", "messages", "systemPrompt", "systemInstructions", "rawInput", "apiKey"]);
const INTERNAL_DO_URL = "https://agent-state.internal/operation";
const ZERO_DIGEST = "0".repeat(64);

export class WorkloadGuardError extends Error {
  constructor(code, message, status = 400, details = {}) {
    super(message);
    this.name = "WorkloadGuardError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const DEFAULT_ZERO_COST_POLICY = Object.freeze({
  paidPlanActive: false, addOnsActive: false, overagesEnabled: false, autoUpgradeEnabled: false,
  request_limit_fail_open: false, r2Bound: false, paidContainersBound: false,
  billingPlan: "free", mode: "free-fail-closed", quotaExhaustion: "deny", providerHardCapUsd: null,
});

export function assertZeroPromptStorage(value, path = "record") {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) assertZeroPromptStorage(value[i], `${path}[${i}]`);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_PROMPT_KEYS.has(key)) {
      throw new WorkloadGuardError("prompt_retention_forbidden", `HG-4 forbids persisting ${path}.${key} in C-LEDGER.`, 500);
    }
    assertZeroPromptStorage(child, `${path}.${key}`);
  }
}

export function computeDistribution(values) {
  const sorted = (Array.isArray(values) ? values : []).filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const q = (f) => (sorted.length ? sorted[Math.max(0, Math.ceil(f * sorted.length) - 1)] : null);
  return Object.freeze({ count: sorted.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: sorted.at(-1) ?? null });
}

export function createDefaultZeroCostVerifier(policyOverrides = {}) {
  const policy = { ...DEFAULT_ZERO_COST_POLICY, ...policyOverrides };
  return async (request) => {
    if (
      policy.request_limit_fail_open !== false || policy.paidPlanActive !== false
      || policy.addOnsActive !== false || policy.overagesEnabled !== false
      || policy.autoUpgradeEnabled !== false || policy.r2Bound === true || policy.paidContainersBound === true
    ) {
      throw new WorkloadGuardError("billing_guard_failed", "Zero-spend L0 policy rejected paid SKU, overage, or fail-open setting.", 503);
    }
    const parsedMs = Date.parse(request.observedAt);
    const baseMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
    const draft = {
      schema: "agentic-os/verified-effect-cost-evidence/v1", status: "verified-zero-cost",
      provider: request.provider, scopeDigest: request.scopeDigest, mode: policy.mode,
      billingPlan: policy.billingPlan, quotaExhaustion: policy.quotaExhaustion, providerHardCapUsd: policy.providerHardCapUsd,
      paidPlanActive: false, addOnsActive: false, overagesEnabled: false, autoUpgradeEnabled: false,
      verifiedAt: new Date(baseMs).toISOString(), expiresAt: new Date(baseMs + 300_000).toISOString(),
    };
    return Object.freeze({ ...draft, evidenceDigest: await sha256JsonDigest(draft) });
  };
}

export async function verifyWorkloadZeroSpendPreflight({
  provider = "cloudflare-workers-free", effect = "workload-run-start", resource = "agentic-workloads:l0",
  request = {}, policy = {}, verifyProviderCostEvidence, now = () => Date.now(),
} = {}) {
  const merged = { ...DEFAULT_ZERO_COST_POLICY, ...policy };
  if (merged.request_limit_fail_open !== false) throw new WorkloadGuardError("request_limit_fail_open_forbidden", "request_limit_fail_open must be false.", 503);
  if (merged.r2Bound === true || merged.paidContainersBound === true) throw new WorkloadGuardError("l0_paid_sku_forbidden", "R2 and paid containers are forbidden at L0 without HG-2.", 503);
  if (merged.paidPlanActive !== false || merged.overagesEnabled !== false || merged.autoUpgradeEnabled !== false) {
    throw new WorkloadGuardError("billing_guard_failed", "Zero-spend policy requires paidPlanActive/overages/autoUpgrade === false.", 503);
  }
  const verifier = verifyProviderCostEvidence ?? createDefaultZeroCostVerifier(merged);
  try {
    return await verifyProviderCostEvidenceBeforeCall({ provider, effect, resource, request, verifyProviderCostEvidence: verifier, now });
  } catch (error) {
    if (error instanceof WorkloadGuardError) throw error;
    throw new WorkloadGuardError("cost_evidence_unverified", error instanceof Error ? error.message : String(error), 503);
  }
}

export function createSubrequestGuard({ maxSubrequests = DEFAULT_MAX_SUBREQUESTS, fetchImpl = globalThis.fetch } = {}) {
  if (!Number.isInteger(maxSubrequests) || maxSubrequests < 1 || maxSubrequests > 40) throw new RangeError("maxSubrequests must be an integer in 1..40.");
  let count = 0;
  return Object.freeze({
    maxSubrequests, count: () => count,
    fetch: async (input, init) => {
      if (count >= maxSubrequests) throw new WorkloadGuardError("subrequest_cap_exceeded", `Outbound subrequests exceeded L0 guard ceiling (${maxSubrequests}).`, 429, { count, maxSubrequests });
      count += 1;
      if (typeof fetchImpl !== "function") throw new WorkloadGuardError("fetch_unavailable", "Outbound fetch unavailable.", 503);
      return fetchImpl(input, init);
    },
  });
}

export function createTrackedNamespace(namespace, counter = { actorRpcs: 0 }) {
  if (!namespace || typeof namespace.idFromName !== "function" || typeof namespace.get !== "function") {
    throw new WorkloadGuardError("actor_namespace_missing", "AGENT_STATE Durable Object namespace is required.", 503);
  }
  return Object.freeze({
    idFromName: (name) => namespace.idFromName(name),
    get(id) {
      const stub = namespace.get(id);
      return Object.freeze({
        fetch: async (input, init) => {
          counter.actorRpcs += 1;
          return stub.fetch(input instanceof Request ? input : new Request(input, init));
        },
      });
    },
    rpcCount: () => counter.actorRpcs,
  });
}

async function callActorExtension(namespace, scope, operation, value = {}) {
  const stub = namespace.get(namespace.idFromName(String(scope)));
  const response = await stub.fetch(new Request(INTERNAL_DO_URL, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation, value }),
  }));
  const payload = await response.json();
  if (!response.ok) throw new WorkloadGuardError(payload?.code || "actor_operation_failed", payload?.error || `Actor ${operation} failed.`, response.status, payload);
  return payload;
}

export class AgentState extends BaseAgentState {
  async alarm() {
    await super.alarm();
    const now = Date.now();
    await this.transact(async (storage) => {
      const session = await storage.get("session");
      if (session && Number.isFinite(session.expiresAt) && session.expiresAt <= now) await storage.delete("session");
      const bundle = await storage.get("run_bundle");
      if (bundle && Number.isFinite(bundle.expiresAt) && bundle.expiresAt <= now) {
        if (bundle.receipt?.runId) await storage.delete(`workload-receipt:${bundle.receipt.runId}`);
        await storage.delete("run_bundle");
      }
    });
  }

  async handleExtension(operation, value, defaultNow) {
    const at = Number.isFinite(value?.at) ? Number(value.at) : defaultNow;
    if (operation === "workload_put_once") {
      const key = String(value?.key || "once").trim() || "once";
      if (!value?.record || typeof value.record !== "object") return stateJson(400, { error: "invalid record" });
      const outcome = await this.transact(async (storage) => {
        const existing = await storage.get(key);
        if (existing !== undefined && existing !== null) return { stored: false, record: existing };
        const frozen = normalizeJson(value.record, "immutable record");
        await storage.put(key, frozen);
        return { stored: true, record: frozen };
      });
      return stateJson(200, outcome);
    }
    if (operation === "workload_get_key") {
      const key = String(value?.key || "once").trim() || "once";
      const record = await this.transact(async (storage) => {
        const stored = await storage.get(key);
        if (!stored) return null;
        if (Number.isFinite(stored.expiresAt) && stored.expiresAt <= at) { await storage.delete(key); return null; }
        return stored;
      });
      return stateJson(200, { record: record ?? null });
    }
    if (operation === "workload_session_put") {
      const ttlMs = Number.isFinite(value?.ttlMs) ? Math.min(Math.max(1, Math.trunc(value.ttlMs)), SESSION_TTL_MS) : SESSION_TTL_MS;
      const expiresAt = at + ttlMs;
      const record = normalizeJson({
        schema: "agent-workload-session/v1", conversationId: String(value?.conversationId || "default"),
        turn: Number.isInteger(value?.turn) ? value.turn : 1, stateDigest: String(value?.stateDigest || ZERO_DIGEST),
        state: value?.state ?? {}, updatedAt: new Date(at).toISOString(), expiresAt,
      }, "session state");
      await this.transact(async (storage) => { await storage.put("session", record); });
      await this.scheduleExpiry(expiresAt);
      return stateJson(200, { stored: true, record });
    }
    if (operation === "workload_session_get") {
      const record = await this.transact(async (storage) => {
        const stored = await storage.get("session");
        if (!stored) return null;
        if (Number.isFinite(stored.expiresAt) && stored.expiresAt <= at) { await storage.delete("session"); return null; }
        return stored;
      });
      if (!record) await this.scheduleExpiry(null);
      return stateJson(200, { record: record ?? null });
    }
    if (operation === "workload_reserve_slice") {
      const accountDailyLimit = Math.max(1, Math.trunc(Number(value?.accountDailyLimit ?? DEFAULT_ACCOUNT_DAILY_LIMIT)));
      const ownerSliceRatio = Number(value?.ownerSliceRatio ?? DEFAULT_OWNER_SLICE_RATIO);
      const degradeRatio = Number(value?.degradeRatio ?? DEFAULT_DEGRADE_RATIO);
      const haltRatio = Number(value?.haltRatio ?? DEFAULT_HALT_RATIO);
      const sliceLimit = Math.max(1, Math.floor(accountDailyLimit * ownerSliceRatio));
      const units = Math.max(0, Math.trunc(Number(value?.units ?? 1)));
      const seedUsed = value?.seedUsed !== undefined ? Math.max(0, Math.trunc(Number(value.seedUsed))) : null;
      const dayKey = String(value?.dayKey || new Date(at).toISOString().slice(0, 10));
      const outcome = await this.transact(async (storage) => {
        let state = await storage.get("quota_slice");
        if (!state || state.dayKey !== dayKey) state = { dayKey, used: 0, refused: 0, degraded: 0, updatedAt: new Date(at).toISOString() };
        if (seedUsed !== null) state.used = seedUsed;
        const usedBefore = state.used, ratioBefore = usedBefore / sliceLimit;
        const reply = (allowed, mode) => ({
          allowed, mode, dayKey, accountDailyLimit, ownerSliceRatio, sliceLimit,
          usedBefore, usedAfter: state.used, ratio: ratioBefore, refused: state.refused, degraded: state.degraded,
        });
        if (value?.inspectOnly === true) {
          if (seedUsed !== null) await storage.put("quota_slice", state);
          const mode = ratioBefore >= haltRatio ? "halted" : ratioBefore >= degradeRatio ? "degraded" : "normal";
          return reply(mode !== "halted", mode);
        }
        if (ratioBefore >= haltRatio || usedBefore >= sliceLimit) {
          state.refused += 1; state.updatedAt = new Date(at).toISOString();
          await storage.put("quota_slice", state);
          return reply(false, "halted");
        }
        const mode = ratioBefore >= degradeRatio ? "degraded" : "normal";
        state.used = usedBefore + units;
        if (mode === "degraded") state.degraded += 1;
        state.updatedAt = new Date(at).toISOString();
        await storage.put("quota_slice", state);
        return reply(true, mode);
      });
      if (!value?.inspectOnly) await this.scheduleExpiry(at + 2 * 86_400_000);
      return stateJson(200, outcome);
    }
    if (operation === "workload_commit_run") {
      const receipt = value?.receipt, toolkitRun = value?.toolkitRun ?? null, runState = value?.runState ?? null;
      if (!receipt || typeof receipt !== "object" || typeof receipt.runId !== "string") {
        return stateJson(400, { code: "invalid_receipt", error: "Valid receipt is required." });
      }
      assertZeroPromptStorage(receipt, "receipt");
      if (toolkitRun) assertZeroPromptStorage(toolkitRun, "toolkitRun");
      const idempotencyKey = String(value?.idempotencyKey || `${receipt.runId}:terminal`);
      const expiresAt = Number.isFinite(receipt.expiresAt) ? receipt.expiresAt : at + SESSION_TTL_MS;
      const committed = await this.transact(async (storage) => {
        const existing = await storage.get("run_bundle");
        if (existing?.receipt && !(existing.receipt.outcome === "paused" && receipt.outcome !== "paused")) {
          if (existing.idempotencyKey === idempotencyKey && existing.receipt.receiptDigest === receipt.receiptDigest) {
            return { ok: true, replay: true, receipt: existing.receipt, toolkitRun: existing.toolkitRun, runState: existing.runState };
          }
          return { ok: false, existingReceipt: existing.receipt };
        }
        const bundle = normalizeJson({
          idempotencyKey, receipt: { ...receipt, expiresAt }, toolkitRun, runState, updatedAt: new Date(at).toISOString(), expiresAt,
        }, "run bundle");
        await storage.put("run_bundle", bundle);
        await storage.put(`workload-receipt:${receipt.runId}`, bundle.receipt);
        return { ok: true, replay: false, receipt: bundle.receipt, toolkitRun: bundle.toolkitRun, runState: bundle.runState };
      });
      if (!committed.ok) return stateJson(409, { code: "idempotency_conflict", error: "Conflicting mutation for committed runId.", receipt: committed.existingReceipt });
      await this.scheduleExpiry(expiresAt);
      return stateJson(200, committed);
    }
    if (operation === "workload_read_run") {
      const bundle = await this.transact(async (storage) => {
        const existing = await storage.get("run_bundle");
        if (!existing) return null;
        if (Number.isFinite(existing.expiresAt) && existing.expiresAt <= at) {
          if (existing.receipt?.runId) await storage.delete(`workload-receipt:${existing.receipt.runId}`);
          await storage.delete("run_bundle");
          return null;
        }
        return existing;
      });
      return stateJson(200, { bundle: bundle ?? null });
    }
    if (operation === "workload_update_index") {
      const outcome = await this.transact(async (storage) => {
        const index = (await storage.get("ledger_index")) || { rollups: {}, summaries: [], triggers: [], updatedAt: new Date(at).toISOString() };
        if (value?.receipt && value.receipt.outcome !== "paused") {
          const r = value.receipt;
          assertZeroPromptStorage(r, "indexReceipt");
          if (!index.summaries.some((item) => item.runId === r.runId)) {
            const month = String(r.createdAt || new Date(at).toISOString()).slice(0, 7), rollupKey = `workload-rollup:${month}`;
            const bucket = index.rollups[month] || {
              schema: WORKLOAD_ROLLUP_SCHEMA, rollupKey, month, runs: 0, completed: 0, failed: 0, canceled: 0, halted: 0, refused429: 0,
              prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cache_hits: 0, estimated_cost_usd: 0, hosting_cost_usd: 0,
              cpu_ms_total: 0, wall_ms_total: 0, billed_requests_total: 0, updatedAt: new Date(at).toISOString(),
            };
            bucket.runs += 1;
            if (r.outcome === "completed") bucket.completed += 1;
            else if (r.outcome === "failed") bucket.failed += 1;
            else if (r.outcome === "canceled") bucket.canceled += 1;
            else if (String(r.outcome).startsWith("halted:")) {
              bucket.halted += 1;
              if (r.outcome === "halted:quota_slice_exhausted") bucket.refused429 += 1;
            }
            bucket.prompt_tokens += r.prompt_tokens;
            bucket.completion_tokens += r.completion_tokens;
            bucket.total_tokens += r.total_tokens;
            bucket.cache_hits += r.cache_hits;
            bucket.estimated_cost_usd = Number((bucket.estimated_cost_usd + r.estimated_cost_usd).toFixed(8));
            bucket.cpu_ms_total = Number((bucket.cpu_ms_total + r.cpu_ms).toFixed(4));
            bucket.wall_ms_total = Number((bucket.wall_ms_total + r.wall_ms).toFixed(4));
            bucket.billed_requests_total += r.billed_requests;
            bucket.updatedAt = new Date(at).toISOString();
            index.rollups[month] = bucket;
            await storage.put(rollupKey, bucket);
            const months = Object.keys(index.rollups).sort();
            while (months.length > ROLLUP_MONTH_RETENTION) {
              const oldest = months.shift();
              delete index.rollups[oldest];
              await storage.delete(`workload-rollup:${oldest}`);
            }
            index.summaries.push({
              runId: r.runId, conversationId: r.conversationId, agentId: r.agentId, mode: r.mode, model: r.model,
              prompt_tokens: r.prompt_tokens, completion_tokens: r.completion_tokens, total_tokens: r.total_tokens, cache_hits: r.cache_hits,
              estimated_cost_usd: r.estimated_cost_usd, cpu_ms: r.cpu_ms, wall_ms: r.wall_ms,
              orchestration_overhead_ms: r.orchestration_overhead_ms, billed_requests: r.billed_requests,
              outcome: r.outcome, subjectDigest: r.subjectDigest, receiptDigest: r.receiptDigest, createdAt: r.createdAt,
            });
            while (index.summaries.length > MAX_RETAINED_SUMMARIES) index.summaries.shift();
          }
        }
        if (Array.isArray(value?.triggers)) {
          for (const trig of value.triggers) if (trig && !index.triggers.some((t) => t.triggerId === trig.triggerId)) index.triggers.push(trig);
          while (index.triggers.length > 256) index.triggers.shift();
        }
        index.updatedAt = new Date(at).toISOString();
        await storage.put("ledger_index", index);
        return index;
      });
      return stateJson(200, { index: outcome });
    }
    if (operation === "workload_read_index") {
      const index = await this.transact(async (storage) => (await storage.get("ledger_index")) || { rollups: {}, summaries: [], triggers: [], updatedAt: null });
      return stateJson(200, { index });
    }
    return super.handleExtension(operation, value, defaultNow);
  }
}

class LocalMemoryStorage {
  constructor() {
    this.records = new Map();
    this.tail = Promise.resolve();
    this.alarmAt = null;
    this.ops = { get: 0, put: 0, delete: 0, getAlarm: 0, setAlarm: 0, deleteAlarm: 0 };
  }
  async transaction(fn) { const next = this.tail.then(() => fn(this)); this.tail = next.catch(() => {}); return next; }
  async get(key) { this.ops.get += 1; return this.records.get(key); }
  async put(key, val) { this.ops.put += 1; this.records.set(key, structuredClone(val)); }
  async delete(key) { this.ops.delete += 1; return this.records.delete(key); }
  async getAlarm() { this.ops.getAlarm += 1; return this.alarmAt; }
  async setAlarm(val) { this.ops.setAlarm += 1; this.alarmAt = Number(val); }
  async deleteAlarm() { this.ops.deleteAlarm += 1; this.alarmAt = null; }
}

export function createLocalAgentStateNamespace() {
  const stores = new Map(), instances = new Map();
  return Object.freeze({
    idFromName: (name) => String(name),
    get(id) {
      const key = String(id);
      if (!stores.has(key)) stores.set(key, new LocalMemoryStorage());
      if (!instances.has(key)) instances.set(key, new AgentState({ storage: stores.get(key) }));
      return Object.freeze({ fetch: (input, init) => instances.get(key).fetch(input instanceof Request ? input : new Request(input, init)) });
    },
    evict: (id) => instances.delete(String(id)),
    async runAlarm(id) {
      const key = String(id), storage = stores.get(key);
      if (!storage || storage.alarmAt === null) return false;
      if (!instances.has(key)) instances.set(key, new AgentState({ storage }));
      await instances.get(key).alarm();
      return true;
    },
    inspectStorage(id) {
      const s = stores.get(String(id));
      return s ? { alarmAt: s.alarmAt, ops: { ...s.ops }, keys: [...s.records.keys()] } : null;
    },
  });
}

export async function reserveOwnerSlice(namespace, {
  dayKey, accountDailyLimit = DEFAULT_ACCOUNT_DAILY_LIMIT, ownerSliceRatio = DEFAULT_OWNER_SLICE_RATIO,
  degradeRatio = DEFAULT_DEGRADE_RATIO, haltRatio = DEFAULT_HALT_RATIO, units = 1, seedUsed, inspectOnly = false, at = Date.now(),
} = {}) {
  const effectiveDay = dayKey || new Date(at).toISOString().slice(0, 10);
  return callActorExtension(namespace, `quota-slice:${effectiveDay}`, "workload_reserve_slice", {
    dayKey: effectiveDay, accountDailyLimit, ownerSliceRatio, degradeRatio, haltRatio, units,
    ...(seedUsed === undefined ? {} : { seedUsed }), inspectOnly, at,
  });
}

export async function emitTriggerRecord(namespace, {
  triggerId, triggerCode, runId = "system", observedValue, thresholdValue, capabilityTarget = "K-EDGE", details = {}, at = Date.now(),
} = {}) {
  if (!TRIGGER_CODES.has(triggerCode)) throw new WorkloadGuardError("invalid_trigger_code", `Unsupported TriggerRecord code: ${String(triggerCode)}.`, 400);
  const resolvedId = triggerId || `trig-${(await sha256JsonDigest({ triggerCode, runId, observedValue, thresholdValue })).slice(0, 24)}`;
  const body = {
    schema: WORKLOAD_TRIGGER_SCHEMA, triggerId: resolvedId, triggerCode, adrRef: "ADR-002", humanGate: "HG-2",
    capabilityTarget, runId, observedValue, thresholdValue, details: canonicalizeJson(details), immutable: true,
    observedAt: new Date(at).toISOString(),
  };
  const record = Object.freeze({ ...body, digest: await sha256JsonDigest(body) });
  const stored = await callActorExtension(namespace, `trigger:${resolvedId}`, "workload_put_once", { key: `trigger:${resolvedId}`, record, at });
  return Object.freeze({ stored: stored.stored === true, record: stored.record });
}

export async function readTriggerRecord(namespace, triggerId, at = Date.now()) {
  return (await callActorExtension(namespace, `trigger:${triggerId}`, "workload_get_key", { key: `trigger:${triggerId}`, at })).record ?? null;
}

export async function evaluateRuntimeTriggers(namespace, {
  runId, cpuMs = 0, p95CpuMs = null, workingSetBytes = 0, nativeDependencyTool = false, sliceReservation = null, at = Date.now(),
} = {}) {
  const emitted = [];
  if (sliceReservation && (sliceReservation.mode === "degraded" || sliceReservation.mode === "halted")) {
    const res = await emitTriggerRecord(namespace, {
      triggerId: `t-quota-${sliceReservation.dayKey}-${sliceReservation.mode}-${runId}`,
      triggerCode: "T-QUOTA", runId, observedValue: Number(sliceReservation.ratio.toFixed(4)),
      thresholdValue: sliceReservation.mode === "halted" ? 1.0 : DEFAULT_DEGRADE_RATIO, capabilityTarget: "K-EDGE",
      details: { mode: sliceReservation.mode, usedBefore: sliceReservation.usedBefore, sliceLimit: sliceReservation.sliceLimit }, at,
    });
    emitted.push(res.record);
  }
  if (cpuMs > CPU_TRIGGER_MS || (Number.isFinite(p95CpuMs) && p95CpuMs > CPU_TRIGGER_MS)) {
    const res = await emitTriggerRecord(namespace, {
      triggerId: `t-cpu-${runId}`, triggerCode: "T-CPU", runId,
      observedValue: Number.isFinite(p95CpuMs) && p95CpuMs > cpuMs ? p95CpuMs : cpuMs,
      thresholdValue: CPU_TRIGGER_MS, capabilityTarget: "K-EDGE", details: { cpuMs, p95CpuMs }, at,
    });
    emitted.push(res.record);
  }
  if (workingSetBytes > MEM_TRIGGER_BYTES) {
    const res = await emitTriggerRecord(namespace, {
      triggerId: `t-mem-${runId}`, triggerCode: "T-MEM", runId, observedValue: workingSetBytes,
      thresholdValue: MEM_TRIGGER_BYTES, capabilityTarget: "K-BOX", details: { ceilingMiB: 100 }, at,
    });
    emitted.push(res.record);
  }
  if (nativeDependencyTool) {
    const res = await emitTriggerRecord(namespace, {
      triggerId: `t-dep-${runId}`, triggerCode: "T-DEP", runId, observedValue: String(nativeDependencyTool),
      thresholdValue: "zero-native-deps-at-l0", capabilityTarget: "K-BOX", details: { tool: String(nativeDependencyTool) }, at,
    });
    emitted.push(res.record);
  }
  return emitted;
}

export function buildToolkitRunProjection({
  runId, agentId, principalId = "operator-authenticated", spans = [], outcome = "completed",
  model = "stub-s0-v1", promptTokens = 0, completionTokens = 0, cacheHits = 0, estimatedCostUsd = 0,
  admittedAt = Date.now(), completedAt = Date.now(),
}) {
  const safeAgent = String(agentId || "default-agent").replace(/[^A-Za-z0-9._:@/+~-]/g, "-");
  const safeRunId = String(runId).replace(/[^A-Za-z0-9._:@/+~-]/g, "-");
  const limits = { ...AGENT_TOOLKIT_DEFAULTS, maxSpans: MAX_TRACE_SPANS, runTtlMs: SESSION_TTL_MS, clockOrigin: "workload-l0" };
  let record = structuredClone(createToolkitRun({
    request: {
      runId: safeRunId, cohortId: "agentic-workloads-l0",
      target: { kind: "agent", id: safeAgent, revision: "0.2.0", digest: digestToolkitEvidence({ safeAgent }) },
      candidate: { id: safeAgent, revision: "0.2.0", digest: digestToolkitEvidence({ safeAgent, v: "0.2.0" }) },
      adapter: { id: "workload-harness", revision: "0.2.0", digest: digestToolkitEvidence({ adapter: "workload-harness" }) },
      operation: "run.start",
      profile: { id: "bounded-l0", revision: "0.2.0", digest: digestToolkitEvidence({ p: "bounded-l0" }), metric: { id: "cpu_ms", direction: "minimize" } },
    },
    authorization: { policyId: "hmac-bearer", scopeDigest: ZERO_DIGEST },
    principalId, telemetryTrust: "server-observed", limits, at: admittedAt,
  }));
  for (const item of spans) {
    const startAt = Number.isFinite(item.startedAtMs) ? item.startedAtMs : admittedAt;
    const endAt = Number.isFinite(item.completedAtMs) ? item.completedAtMs : Math.max(startAt, completedAt);
    record = structuredClone(startToolkitSpan(record, {
      spanId: item.spanId, kind: item.kind || "other", operation: item.operation || "step",
      component: { id: item.componentId || safeAgent, revision: "0.2.0", digest: digestToolkitEvidence({ c: item.componentId || safeAgent }) },
    }, limits, startAt));
    if (record.spans.some((s) => s.spanId === item.spanId)) {
      record = structuredClone(finishToolkitSpan(record, { spanId: item.spanId, status: item.status || "completed", ...(item.reasonCode ? { reasonCode: item.reasonCode } : {}) }, limits, endAt));
    }
  }
  const terminalStatus = outcome === "completed" ? "completed" : outcome === "canceled" ? "canceled" : "failed";
  if (outcome !== "paused") {
    record = completeToolkitRun(record, {
      runId: safeRunId, operationId: `complete-${safeRunId}`, status: terminalStatus,
      ...(terminalStatus !== "completed" ? { reasonCode: "workflow_failed" } : {}),
      costLog: { model: String(model || "stub-s0-v1"), prompt_tokens: promptTokens, completion_tokens: completionTokens, cache_hits: cacheHits, estimated_cost_usd: estimatedCostUsd },
    }, limits, Math.max(admittedAt, completedAt));
  }
  return Object.freeze({ schema: AGENT_TOOLKIT_RUN_SCHEMA, projected: projectToolkitRun(record), profile: profileToolkitRun(record) });
}

export async function buildAndCommitWorkloadRun(namespace, {
  runId, conversationId = "default-session", agentId = "default-agent", idempotencyKey, inputForDigest = {},
  mode = "normal", model = "stub-s0-v1", promptTokens = 0, completionTokens = 0, cacheHits = 0, estimatedCostUsd = 0,
  cpuMs = 0, wallMs = 0, externalWaitMs = 0, actorRpcsBeforeCommit = 0, subrequests = 0, steps = 0,
  outcome = "completed", spans = [], runState = null, sessionState = undefined, triggers = [], indexScope = "global", at = Date.now(),
}) {
  const commitRpcCount = 1 + (sessionState !== undefined ? 1 : 0) + (outcome !== "paused" || triggers.length > 0 ? 1 : 0);
  const billedRequests = 1 + actorRpcsBeforeCommit + commitRpcCount;
  const subjectDigest = await sha256JsonDigest({ runId, agentId, input: canonicalizeJson(inputForDigest) });
  const roundMs = (n) => Math.max(0, Math.round(Number(n || 0) * 1000) / 1000);
  const safeCpu = roundMs(cpuMs), safeWall = roundMs(wallMs);
  const overheadMs = roundMs(Math.max(0, safeWall - Math.max(0, Number(externalWaitMs || 0))));
  const pTok = Math.max(0, Math.trunc(promptTokens)), cTok = Math.max(0, Math.trunc(completionTokens)), cHits = Math.max(0, Math.trunc(cacheHits));
  const draftReceipt = {
    schema: WORKLOAD_RECEIPT_SCHEMA, runId, conversationId, agentId, mode, model,
    prompt_tokens: pTok, completion_tokens: cTok, total_tokens: pTok + cTok, cache_hits: cHits,
    tokens: { prompt_tokens: pTok, completion_tokens: cTok, total_tokens: pTok + cTok, cache_hits: cHits },
    estimated_cost_usd: Number(Math.max(0, Number(estimatedCostUsd || 0)).toFixed(8)), hosting_cost_usd: 0,
    cpu_ms: safeCpu, wall_ms: safeWall, orchestration_overhead_ms: overheadMs, billed_requests: billedRequests,
    subrequests: Math.max(0, Math.trunc(subrequests)), steps: Math.max(0, Math.trunc(steps)), outcome, subjectDigest,
    createdAt: new Date(at).toISOString(), expiresAt: at + SESSION_TTL_MS,
  };
  assertZeroPromptStorage(draftReceipt, "draftReceipt");
  const receipt = Object.freeze({ ...draftReceipt, receiptDigest: await sha256JsonDigest(draftReceipt) });
  const toolkit = buildToolkitRunProjection({
    runId, agentId, spans, outcome, model, promptTokens: pTok, completionTokens: cTok,
    cacheHits: cHits, estimatedCostUsd: receipt.estimated_cost_usd, admittedAt: Math.max(0, Math.trunc(at - safeWall)), completedAt: at,
  });
  const committed = await callActorExtension(namespace, `workload-run:${runId}`, "workload_commit_run", {
    idempotencyKey: idempotencyKey || `${runId}:terminal`, receipt, toolkitRun: toolkit.projected, runState, at,
  });
  if (sessionState !== undefined && !committed.replay) {
    await callActorExtension(namespace, `session:${conversationId}`, "workload_session_put", {
      conversationId, turn: Number.isInteger(sessionState?.turn) ? sessionState.turn : 1,
      stateDigest: await sha256JsonDigest(sessionState), state: sessionState, ttlMs: SESSION_TTL_MS, at,
    });
  }
  if ((outcome !== "paused" || triggers.length > 0) && !committed.replay) {
    await callActorExtension(namespace, `ledger-index:${indexScope}`, "workload_update_index", {
      receipt: outcome === "paused" ? null : committed.receipt, triggers, at,
    });
  }
  return Object.freeze({ replay: committed.replay === true, receipt: committed.receipt, toolkitRun: committed.toolkitRun, profile: toolkit.profile });
}

export async function readSessionSnapshot(namespace, conversationId, at = Date.now()) {
  return (await callActorExtension(namespace, `session:${conversationId}`, "workload_session_get", { at })).record ?? null;
}
export async function readWorkloadRunBundle(namespace, runId, at = Date.now()) {
  return (await callActorExtension(namespace, `workload-run:${runId}`, "workload_read_run", { at })).bundle ?? null;
}

export async function readLedgerAuditSnapshot(namespace, { indexScope = "global", at = Date.now() } = {}) {
  const { index } = await callActorExtension(namespace, `ledger-index:${indexScope}`, "workload_read_index", { at });
  const summaries = Array.isArray(index.summaries) ? index.summaries : [];
  const rollups = Object.values(index.rollups || {}).sort((a, b) => a.month.localeCompare(b.month));
  const rollupsByKey = Object.fromEntries(rollups.map((r) => [`workload-rollup:${r.month}`, r]));
  const totals = summaries.reduce((acc, s) => ({
    runs: acc.runs + 1, prompt_tokens: acc.prompt_tokens + s.prompt_tokens, completion_tokens: acc.completion_tokens + s.completion_tokens,
    total_tokens: acc.total_tokens + s.total_tokens, cache_hits: acc.cache_hits + s.cache_hits,
    estimated_cost_usd: Number((acc.estimated_cost_usd + s.estimated_cost_usd).toFixed(8)), hosting_cost_usd: 0,
    billed_requests: acc.billed_requests + s.billed_requests,
  }), { runs: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cache_hits: 0, estimated_cost_usd: 0, hosting_cost_usd: 0, billed_requests: 0 });
  return Object.freeze({
    summaries, rollups, rollupsByKey, triggers: Array.isArray(index.triggers) ? index.triggers : [],
    distributions: {
      cpu_ms: computeDistribution(summaries.map((s) => s.cpu_ms)),
      wall_ms: computeDistribution(summaries.map((s) => s.wall_ms)),
      orchestration_overhead_ms: computeDistribution(summaries.map((s) => s.orchestration_overhead_ms)),
    },
    totals, updatedAt: index.updatedAt,
  });
}

export function exportLedgerBundle(snapshot, format = "json") {
  const payload = {
    schema: WORKLOAD_EXPORT_SCHEMA, exportedAt: new Date().toISOString(), monthRetention: ROLLUP_MONTH_RETENTION,
    rollups: snapshot.rollups, summaries: snapshot.summaries, triggers: snapshot.triggers,
    distributions: snapshot.distributions, totals: snapshot.totals,
  };
  if (format === "ndjson") {
    return `${[
      JSON.stringify({ kind: "header", schema: WORKLOAD_EXPORT_SCHEMA, totals: snapshot.totals, distributions: snapshot.distributions }),
      ...snapshot.rollups.map((row) => JSON.stringify({ kind: "rollup", ...row })),
      ...snapshot.summaries.map((row) => JSON.stringify({ kind: "receipt", ...row })),
      ...snapshot.triggers.map((row) => JSON.stringify({ kind: "trigger", ...row })),
    ].join("\n")}\n`;
  }
  return `${JSON.stringify(payload, null, 2)}\n`;
}
