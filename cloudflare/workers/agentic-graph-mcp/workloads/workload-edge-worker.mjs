import { normalizeJson, sha256JsonDigest } from "agentic-os/context/json";
import { parseInvocationToken } from "agentic-os/invocation";
import {
  AgentState, DEFAULT_ACCOUNT_DAILY_LIMIT, DEFAULT_DEGRADE_RATIO, DEFAULT_HALT_RATIO,
  DEFAULT_MAX_SUBREQUESTS, DEFAULT_OWNER_SLICE_RATIO, MAX_TRACE_SPANS, MAX_WORKLOAD_BODY_BYTES,
  WORKLOAD_CONTROL_PLANE_INVOKE_PATH, WorkloadGuardError,
  buildAndCommitWorkloadRun, createLocalAgentStateNamespace, createSubrequestGuard,
  createTrackedNamespace, evaluateRuntimeTriggers, exportLedgerBundle,
  readLedgerAuditSnapshot, readSessionSnapshot, readWorkloadRunBundle,
  reserveOwnerSlice, verifyWorkloadZeroSpendPreflight,
} from "./workload-guard-ledger.mjs";
import {
  WORKLOAD_BREAKER_THRESHOLD, WORKLOAD_MAX_ITER, WORKLOAD_MAX_TOKENS, WORKLOAD_MAX_WALL_MS,
  createCpuTimer, createWorkloadHarness, createWorkloadProviderRuntime,
} from "./workload-harness-provider.mjs";

export { AgentState };

const CANONICAL_COMMANDS = Object.freeze({
  "/run.start": { mode: "mutating", handler: "start" },
  "/run.cancel": { mode: "mutating", handler: "cancel" },
  "/run.retry": { mode: "mutating", handler: "retry" },
  "/run.status": { mode: "read-only", handler: "status" },
  "/run.query": { mode: "read-only", handler: "query" },
  "/run.trace": { mode: "read-only", handler: "trace" },
  "/cost.audit": { mode: "read-only", handler: "costAudit" },
  "/tool.gateway.audit": { mode: "read-only", handler: "gatewayAudit" },
});

const GATEWAY_FEDERATION_CATALOG = Object.freeze([
  Object.freeze({
    id: "mcp/cloudflare-streamable-http", owner: "agentic-gateway",
    sourceCatalogs: Object.freeze(["agentic-gateway/connectors/profiles.json", "agentic-gateway/connectors/hosted-mcp.mjs"]),
    transport: "streamable-http", proxyHops: 0, reserveEffectZeroCost: true, defaultMode: "prepare-only",
  }),
  Object.freeze({
    id: "mcp/github-local-stdio", owner: "agentic-gateway",
    sourceCatalogs: Object.freeze(["agentic-gateway/connectors/github-mcp.mjs"]),
    transport: "stdio-read-only", proxyHops: 0, reserveEffectZeroCost: true, defaultMode: "read-only",
  }),
  Object.freeze({
    id: "commerce/hitpay", owner: "agentic-gateway",
    sourceCatalogs: Object.freeze(["agentic-gateway/connectors/profiles.json"]),
    transport: "library-first-resolver", proxyHops: 0, reserveEffectZeroCost: true, defaultMode: "prepare-only",
  }),
  Object.freeze({
    id: "control-plane/agentic-mcp", owner: "agentic-graph",
    sourceCatalogs: Object.freeze(["agentic-graph/cloudflare/workers/agentic-graph-mcp/tool-registry.mjs"]),
    transport: "streamable-http", proxyHops: 0, reserveEffectZeroCost: true, defaultMode: "prepare-only",
  }),
]);

const JSON_HEADERS = Object.freeze({
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  vary: "authorization, origin",
});
const AUTH_MESSAGE = new TextEncoder().encode("agentic-workloads-l0-bearer-v1");
const EXPECTED_KEY_CACHE = new Map();

const jsonResponse = (body, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extraHeaders } });

async function timingSafeBearerVerify(actual, expected) {
  if (!actual || !expected) return false;
  const enc = new TextEncoder();
  const algo = { name: "HMAC", hash: "SHA-256" };
  let expectedSig = EXPECTED_KEY_CACHE.get(expected);
  if (!expectedSig) {
    const expectedKey = await crypto.subtle.importKey("raw", enc.encode(expected), algo, false, ["sign"]);
    expectedSig = await crypto.subtle.sign("HMAC", expectedKey, AUTH_MESSAGE);
    if (EXPECTED_KEY_CACHE.size >= 8) EXPECTED_KEY_CACHE.delete(EXPECTED_KEY_CACHE.keys().next().value);
    EXPECTED_KEY_CACHE.set(expected, expectedSig);
  }
  const actualKey = await crypto.subtle.importKey("raw", enc.encode(actual), algo, false, ["verify"]);
  return crypto.subtle.verify("HMAC", actualKey, expectedSig, AUTH_MESSAGE);
}

async function authorizeRequest(request, env) {
  const expected = String(env?.WORKLOAD_BEARER_TOKEN || env?.AGENTIC_OS_AGENT_RUNTIME_BEARER_TOKEN || "").trim();
  if (!expected) return { ok: false, status: 503, code: "runtime_auth_not_configured" };
  const header = request.headers.get("authorization") || "";
  const actual = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return (await timingSafeBearerVerify(actual, expected)) ? { ok: true, status: 200 } : { ok: false, status: 401, code: "unauthorized" };
}

async function readStreamingBoundedJson(request, maxBytes = MAX_WORKLOAD_BODY_BYTES) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new WorkloadGuardError("request_too_large", `Payload exceeds ${maxBytes} bytes.`, 413, { maxBytes });
  }
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new WorkloadGuardError("request_too_large", `Payload exceeds ${maxBytes} bytes.`, 413, { maxBytes });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  if (total === 0) return {};
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  let parsed;
  try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(merged)); }
  catch { throw new WorkloadGuardError("invalid_json", "Request body must be valid UTF-8 JSON.", 400); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new WorkloadGuardError("invalid_json", "Request body must be a JSON object.", 400);
  }
  return parsed;
}

export function validateWorkloadInvocation({ command, semantics = [], bindings = [] }) {
  if (typeof command === "string" && command.startsWith("/agent-")) {
    throw new WorkloadGuardError("unsupported_forked_token", `Forked route token ${command} is unsupported; use canonical TAD-5 tokens.`, 400);
  }
  const parsedCmd = parseInvocationToken(command);
  if (parsedCmd.error || parsedCmd.kind !== "command" || parsedCmd.argument !== null) {
    throw new WorkloadGuardError("invalid_command_token", `Invalid canonical command token: ${String(command)}.`, 400);
  }
  const spec = CANONICAL_COMMANDS[parsedCmd.canonical];
  if (!spec) throw new WorkloadGuardError("unknown_command_token", `Unsupported workload command token: ${parsedCmd.canonical}.`, 404);

  const parsedSemantics = [];
  for (const sem of semantics) {
    if (typeof sem === "string" && sem.startsWith("#run-")) throw new WorkloadGuardError("unsupported_forked_token", `Forked semantic token ${sem} is unsupported.`, 400);
    const p = parseInvocationToken(sem);
    if (p.error || p.kind !== "semantic" || p.argument !== null) throw new WorkloadGuardError("invalid_semantic_token", `Invalid semantic token: ${String(sem)}.`, 400);
    parsedSemantics.push(p.canonical);
  }
  if (spec.mode === "read-only" && parsedSemantics.includes("#mutating")) throw new WorkloadGuardError("semantic_mode_mismatch", `${parsedCmd.canonical} forbids #mutating.`, 400);
  if (spec.mode === "mutating" && parsedSemantics.includes("#read-only")) throw new WorkloadGuardError("semantic_mode_mismatch", `${parsedCmd.canonical} forbids #read-only.`, 400);

  const extractedBindings = {};
  for (const bind of bindings) {
    if (typeof bind === "string" && bind.startsWith("@agent-")) throw new WorkloadGuardError("unsupported_forked_token", `Forked binding token ${bind} is unsupported.`, 400);
    const p = parseInvocationToken(bind);
    if (p.error || p.kind !== "binding") throw new WorkloadGuardError("invalid_binding_token", `Invalid binding token: ${String(bind)}.`, 400);
    extractedBindings[p.canonical.endsWith(":") ? p.canonical.slice(1, -1) : p.canonical.slice(1)] = p.argument;
  }
  return Object.freeze({
    command: parsedCmd.canonical, mode: spec.mode, handler: spec.handler,
    semantics: Object.freeze(parsedSemantics.length ? parsedSemantics : [`#${spec.mode}`]),
    bindings: Object.freeze(extractedBindings),
  });
}

function parseEnvelopePayload(pathname, url, rawBody) {
  if (pathname === "/invoke" || pathname === WORKLOAD_CONTROL_PLANE_INVOKE_PATH) {
    let command = rawBody.command;
    const semantics = Array.isArray(rawBody.semantics) ? [...rawBody.semantics] : [];
    const bindings = Array.isArray(rawBody.bindings) ? [...rawBody.bindings] : [];
    if (typeof rawBody.invocation === "string") {
      for (const token of rawBody.invocation.trim().split(/\s+/).filter(Boolean)) {
        if (token.startsWith("/")) command = token;
        else if (token.startsWith("#")) semantics.push(token);
        else if (token.startsWith("@")) bindings.push(token);
        else throw new WorkloadGuardError("invalid_invocation_tuple", `Invalid token in invocation: ${token}`, 400);
      }
    }
    const validated = validateWorkloadInvocation({ command, semantics, bindings });
    let mergedInput = rawBody.input && typeof rawBody.input === "object" ? { ...rawBody.input } : {};
    if (typeof validated.bindings.input === "string" && validated.bindings.input.trim()) {
      let parsedArg;
      try { parsedArg = JSON.parse(validated.bindings.input); }
      catch { throw new WorkloadGuardError("invalid_binding_json", "@input: binding must contain valid JSON.", 400); }
      if (parsedArg && typeof parsedArg === "object" && !Array.isArray(parsedArg)) mergedInput = { ...parsedArg, ...mergedInput };
    }
    if (validated.bindings.agent && !mergedInput.agentId) mergedInput.agentId = validated.bindings.agent;
    return { validated, input: mergedInput };
  }
  const combined = { ...Object.fromEntries(url.searchParams.entries()), ...rawBody };
  const validated = validateWorkloadInvocation({
    command: pathname,
    semantics: Array.isArray(combined.semantics) ? combined.semantics : [],
    bindings: Array.isArray(combined.bindings) ? combined.bindings : [],
  });
  return { validated, input: combined };
}

const extractQuotaConfig = (env, override = {}) => ({
  accountDailyLimit: Number(override.accountDailyLimit ?? env?.WORKLOAD_ACCOUNT_DAILY_REQUEST_POOL ?? DEFAULT_ACCOUNT_DAILY_LIMIT),
  ownerSliceRatio: Number(override.ownerSliceRatio ?? env?.WORKLOAD_OWNER_SLICE_RATIO ?? DEFAULT_OWNER_SLICE_RATIO),
  degradeRatio: Number(override.degradeRatio ?? env?.WORKLOAD_DEGRADE_RATIO ?? DEFAULT_DEGRADE_RATIO),
  haltRatio: Number(override.haltRatio ?? env?.WORKLOAD_HALT_RATIO ?? DEFAULT_HALT_RATIO),
});

function extractCostPolicy(env, override = {}) {
  const failOpenRaw = override.request_limit_fail_open ?? env?.REQUEST_LIMIT_FAIL_OPEN;
  return {
    paidPlanActive: Boolean(override.paidPlanActive === true || env?.WORKLOAD_PAID_PLAN_ACTIVE === "true"),
    addOnsActive: Boolean(override.addOnsActive === true || env?.WORKLOAD_ADDONS_ACTIVE === "true"),
    overagesEnabled: Boolean(override.overagesEnabled === true || env?.WORKLOAD_OVERAGES_ENABLED === "true"),
    autoUpgradeEnabled: Boolean(override.autoUpgradeEnabled === true || env?.WORKLOAD_AUTO_UPGRADE_ENABLED === "true"),
    request_limit_fail_open: failOpenRaw === true || failOpenRaw === "true",
    r2Bound: Boolean(override.r2Bound === true || env?.R2_BUCKET || env?.PROVENANCE_ARCHIVE),
    paidContainersBound: Boolean(override.paidContainersBound === true || env?.PAID_CONTAINER),
  };
}

/** Pure zero-token read & discovery surface: zero reference to C-PROVIDER. */
async function handleZeroTokenReadSurface({ handler, input, url, trackedNamespace, quotaConfig, costPolicy, at }) {
  const zeroCostLog = Object.freeze({ model: "none", prompt_tokens: 0, completion_tokens: 0, cache_hits: 0, estimated_cost_usd: 0 });
  if (handler === "agentCard") {
    return jsonResponse({
      schema: "agentic-workloads-discovery-card/v1", name: "agentic-workloads", version: "0.2.0",
      lane: "authoring", trustBoundary: "public_read_discovery", effectAuthority: "none", tokenCost: 0, hostingCostUsd: 0,
      segments: {
        public_read_discovery: ["GET /.well-known/agent-card.json", "GET /ready"],
        authenticated_control_plane: ["POST /invoke", `POST ${WORKLOAD_CONTROL_PLANE_INVOKE_PATH}`, ...Object.keys(CANONICAL_COMMANDS).map((c) => `POST ${c}`)],
        local_loopback_foss: ["stub-s0", "local-foss"],
        browser_embedded_read: ["/run.status", "/cost.audit", "/tool.gateway.audit"],
      },
      canonicalTokens: Object.keys(CANONICAL_COMMANDS),
      ceilings: {
        maxIterations: WORKLOAD_MAX_ITER, maxTokensPerRun: WORKLOAD_MAX_TOKENS, maxWallMs: WORKLOAD_MAX_WALL_MS,
        maxBodyBytes: MAX_WORKLOAD_BODY_BYTES, maxSubrequests: DEFAULT_MAX_SUBREQUESTS, ownerSliceRatio: quotaConfig.ownerSliceRatio,
      },
      cost_log: zeroCostLog,
    });
  }
  if (handler === "ready") {
    const view = url.searchParams.get("view") || "summary";
    const audit = await readLedgerAuditSnapshot(trackedNamespace, { at });
    const slice = await reserveOwnerSlice(trackedNamespace, { ...quotaConfig, inspectOnly: true, at });
    return jsonResponse({
      ok: true, schema: "agentic-os-status-surface/v1", service: "agentic-workloads", view, lane: "authoring",
      readiness: { agenticOsReady: true, aiAgentReady: true, mcpGatewayReady: true },
      gates: [
        { gateId: "HG-1", state: "closed", scope: "B1/B2 mirror & delivery promotion" },
        { gateId: "HG-2", state: "closed", scope: "first paid plan, container, or card-gated SKU" },
        { gateId: "HG-3", state: "closed", scope: "hosted untrusted-code sandbox or native workflow lock-in" },
        { gateId: "HG-4", state: "closed", scope: "raw prompt/PII retention expansion" },
      ],
      deployBoundaries: { B1: "closed", B2: "closed" },
      circuitBreakers: {
        maxIterations: WORKLOAD_MAX_ITER, consecutiveFailureBreaker: WORKLOAD_BREAKER_THRESHOLD,
        maxRunTokens: WORKLOAD_MAX_TOKENS, maxWallMs: WORKLOAD_MAX_WALL_MS, maxSubrequests: DEFAULT_MAX_SUBREQUESTS,
      },
      quotaSlice: slice, zeroSpendPolicy: costPolicy, rollupTotals: audit.totals, distributions: audit.distributions,
      triggersCount: audit.triggers.length,
      unavailableSources: [{ sourceRef: "cloudflare-graphql-live-meter", reason: "7-day live cloud billing meter requires HG-1/B2 deployment." }],
      cost_log: zeroCostLog,
    });
  }
  if (handler === "gatewayAudit") {
    const sourceCatalogs = [...new Set(GATEWAY_FEDERATION_CATALOG.flatMap((entry) => entry.sourceCatalogs))].sort();
    return jsonResponse({
      ok: true, schema: "agent-workload-gateway-audit/v1", architecture: "library-first-zero-proxy", centralProxyHops: 0,
      inboundServerStatus: { id: "GATEWAY-MCP-SERVER-001", owner: "agentic-gateway", status: "authored-in-sibling-lane" },
      reserveEffectContractVerified: GATEWAY_FEDERATION_CATALOG.every((c) => c.reserveEffectZeroCost === true),
      sourceCatalogs, capabilities: GATEWAY_FEDERATION_CATALOG, catalogDigest: await sha256JsonDigest(GATEWAY_FEDERATION_CATALOG),
      cost_log: zeroCostLog,
    });
  }
  if (handler === "status") {
    const runId = String(input.runId || "").trim();
    if (!runId) throw new WorkloadGuardError("missing_run_id", "runId is required.", 400);
    const bundle = await readWorkloadRunBundle(trackedNamespace, runId, at);
    if (!bundle) return jsonResponse({ ok: false, error: { code: "run_not_found", runId }, cost_log: zeroCostLog }, 404);
    const o = bundle.receipt.outcome;
    return jsonResponse({
      ok: true, runId, status: o === "paused" ? "paused" : o === "completed" ? "completed" : o === "canceled" ? "canceled" : o === "failed" ? "failed" : "halted",
      outcome: o, receipt: bundle.receipt, runState: bundle.runState, cost_log: zeroCostLog,
    });
  }
  if (handler === "query") {
    const limit = Math.min(MAX_TRACE_SPANS, Math.max(1, Math.trunc(Number(input.limit ?? 20))));
    const snapshot = await readLedgerAuditSnapshot(trackedNamespace, { at });
    const filtered = snapshot.summaries.filter((item) => (!input.agentId || item.agentId === input.agentId) && (!input.status || item.outcome === input.status));
    return jsonResponse({ ok: true, schema: "agent-workload-query/v1", total: filtered.length, items: filtered.slice(-limit), distributions: snapshot.distributions, cost_log: zeroCostLog });
  }
  if (handler === "trace") {
    const runId = String(input.runId || "").trim();
    if (!runId) throw new WorkloadGuardError("missing_run_id", "runId is required.", 400);
    const limit = Math.min(MAX_TRACE_SPANS, Math.max(1, Math.trunc(Number(input.limit ?? MAX_TRACE_SPANS))));
    const bundle = await readWorkloadRunBundle(trackedNamespace, runId, at);
    if (!bundle?.toolkitRun) return jsonResponse({ ok: false, error: { code: "run_not_found", runId }, cost_log: zeroCostLog }, 404);
    const allSpans = Array.isArray(bundle.toolkitRun.spans) ? bundle.toolkitRun.spans : [];
    const spans = allSpans.slice(0, limit);
    return jsonResponse({
      ok: true, schema: bundle.toolkitRun.schema, runId, subjectDigest: bundle.toolkitRun.subjectDigest,
      spans, spanCount: spans.length, maxSpans: MAX_TRACE_SPANS, traceTruncated: Boolean(bundle.toolkitRun.traceTruncated || allSpans.length > limit), cost_log: zeroCostLog,
    });
  }
  const format = String(input.format || url.searchParams.get("format") || "").toLowerCase();
  const snapshot = await readLedgerAuditSnapshot(trackedNamespace, { at });
  const slice = await reserveOwnerSlice(trackedNamespace, { ...quotaConfig, inspectOnly: true, at });
  if (format === "ndjson") {
    return new Response(exportLedgerBundle(snapshot, "ndjson"), { status: 200, headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
  }
  return jsonResponse({
    ok: true, schema: "agent-workload-cost-audit/v1", zeroSpendPolicy: costPolicy, quotaSlice: slice, monthRetention: 13,
    rollups: snapshot.rollups, rollupsByKey: snapshot.rollupsByKey, summaries: snapshot.summaries, triggers: snapshot.triggers,
    distributions: snapshot.distributions, totals: snapshot.totals,
    ...(input.includeExport === true ? { portableExportJson: exportLedgerBundle(snapshot, "json") } : {}),
    cost_log: zeroCostLog,
  });
}

export function createWorkloadEdgeWorker(options = {}) {
  const fallbackLocalNamespace = createLocalAgentStateNamespace();
  const providerRuntimeByEnv = new WeakMap();

  function getProviderRuntime(env, subrequestGuard, costPolicy, nowFn) {
    if (options.providerRuntime) return options.providerRuntime;
    if (env && typeof env === "object" && providerRuntimeByEnv.has(env)) return providerRuntimeByEnv.get(env);
    const rt = createWorkloadProviderRuntime({
      fetchImpl: subrequestGuard.fetch, aiBinding: env?.AI ?? null,
      verifyProviderCostEvidence: options.verifyProviderCostEvidence, costPolicy,
      customModelHandler: options.customModelHandler ?? null, now: nowFn,
    });
    if (env && typeof env === "object") providerRuntimeByEnv.set(env, rt);
    return rt;
  }

  async function fetch(request, env = {}, _ctx = {}) {
    const nowFn = options.now ?? (() => Date.now());
    const cpuTimer = createCpuTimer(options.platformCpuMsReader ?? null);
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();
    const costPolicy = extractCostPolicy(env, options.costPolicy);
    const quotaConfig = extractQuotaConfig(env, options.quotaConfig);

    try {
      if (costPolicy.request_limit_fail_open !== false) {
        return jsonResponse({ ok: false, error: { code: "request_limit_fail_open_forbidden", message: "request_limit_fail_open must be false." } }, 503);
      }
      if (pathname.startsWith("/agent-")) {
        return jsonResponse({ ok: false, error: { code: "unsupported_forked_token", message: "Forked /agent-* routes are retired; use canonical TAD-5 tokens." } }, 400);
      }

      const rawNamespace = env?.AGENT_STATE ?? fallbackLocalNamespace;
      const rpcCounter = { actorRpcs: 0 };
      const trackedNamespace = createTrackedNamespace(rawNamespace, rpcCounter);

      if (pathname === "/.well-known/agent-card.json") {
        if (method !== "GET") return jsonResponse({ ok: false, error: { code: "method_not_allowed" } }, 405);
        return handleZeroTokenReadSurface({ handler: "agentCard", input: {}, url, trackedNamespace, quotaConfig, costPolicy, at: nowFn() });
      }
      if (pathname === "/ready" || pathname === "/api/ready") {
        if (method !== "GET") return jsonResponse({ ok: false, error: { code: "method_not_allowed" } }, 405);
        return handleZeroTokenReadSurface({ handler: "ready", input: {}, url, trackedNamespace, quotaConfig, costPolicy, at: nowFn() });
      }

      const auth = await authorizeRequest(request, env);
      if (!auth.ok) return jsonResponse({ ok: false, error: { code: auth.code } }, auth.status, auth.status === 401 ? { "www-authenticate": "Bearer" } : {});

      const rawBody = method === "GET" ? {} : await readStreamingBoundedJson(request, MAX_WORKLOAD_BODY_BYTES);
      const { validated, input } = cpuTimer.measureSync(() => parseEnvelopePayload(pathname, url, rawBody));

      if (validated.mode === "read-only") {
        return handleZeroTokenReadSurface({ handler: validated.handler, input, url, trackedNamespace, quotaConfig, costPolicy, at: nowFn() });
      }
      if (method !== "POST") return jsonResponse({ ok: false, error: { code: "method_not_allowed" } }, 405);

      const runId = String(input.runId || crypto.randomUUID()).trim();
      const conversationId = String(input.conversationId || `conv-${runId}`).trim();
      const agentId = String(input.agentId || input.agent?.agentId || "default-agent").trim();
      const at = nowFn();

      if (validated.handler === "cancel") {
        const existing = await readWorkloadRunBundle(trackedNamespace, runId, at);
        if (existing && existing.receipt.outcome !== "paused") {
          return jsonResponse({ ok: true, idempotentReplay: true, runId, status: "canceled", outcome: existing.receipt.outcome, receipt: existing.receipt });
        }
        const dummyHarness = createWorkloadHarness({ namespace: trackedNamespace, providerRuntime: { dispatchModelStep: async () => { throw new Error("unreachable"); } }, now: nowFn });
        await dummyHarness.clearConversation(conversationId);
        const timing = cpuTimer.snapshot();
        const committed = await buildAndCommitWorkloadRun(trackedNamespace, {
          runId, conversationId, agentId, idempotencyKey: String(input.operationId || `${runId}:cancel`),
          inputForDigest: { action: "cancel", reason: input.reason || "operator_cancelled" },
          mode: "normal", model: "none", cpuMs: timing.cpu_ms, wallMs: timing.wall_ms, actorRpcsBeforeCommit: rpcCounter.actorRpcs,
          outcome: "canceled", spans: [{ spanId: "cancel-1", kind: "workflow", operation: "run.cancel", componentId: agentId, status: "canceled", reasonCode: "operator_cancelled", startedAtMs: at, completedAtMs: at }], at,
        });
        return jsonResponse({ ok: true, runId, status: "canceled", outcome: "canceled", receipt: committed.receipt });
      }

      await verifyWorkloadZeroSpendPreflight({
        provider: "cloudflare-workers-free", effect: validated.handler === "retry" ? "workload-run-retry" : "workload-run-start",
        resource: `agentic-workloads:${validated.command}`, request: { runId, agentId, command: validated.command },
        policy: { ...costPolicy, ...(input.costPolicyOverride || {}) }, verifyProviderCostEvidence: options.verifyProviderCostEvidence, now: nowFn,
      });

      const existingBundle = await readWorkloadRunBundle(trackedNamespace, runId, at);
      if (validated.handler === "start" && existingBundle && existingBundle.receipt.outcome !== "paused") {
        if (input.idempotencyKey && existingBundle.idempotencyKey === input.idempotencyKey) {
          return jsonResponse({ ok: true, idempotentReplay: true, runId, outcome: existingBundle.receipt.outcome, receipt: existingBundle.receipt });
        }
        return jsonResponse({ ok: false, error: { code: "idempotency_conflict", runId }, receipt: existingBundle.receipt }, 409);
      }
      if (validated.handler === "retry" && !input.resumeToken && existingBundle?.runState?.mutatingStepAttempted && existingBundle?.runState?.faultKind !== "model_timeout") {
        return jsonResponse({ ok: false, error: { code: "non_timeout_mutation_replay_forbidden", message: "Blind replay of non-timeout mutating run is forbidden." }, receipt: existingBundle.receipt }, 409);
      }

      const maxSubrequests = Math.min(DEFAULT_MAX_SUBREQUESTS, Math.max(1, Math.trunc(Number(env?.WORKLOAD_MAX_SUBREQUESTS ?? DEFAULT_MAX_SUBREQUESTS))));
      const subrequestGuard = createSubrequestGuard({ maxSubrequests, fetchImpl: options.fetchImpl ?? globalThis.fetch });
      const sliceReservation = await reserveOwnerSlice(trackedNamespace, {
        ...quotaConfig, ...(input.quotaOverride || {}), units: Number(input.sliceUnits ?? 1),
        ...(input.seedSliceUsed === undefined ? {} : { seedUsed: input.seedSliceUsed }), at,
      });
      const sliceHeaders = {
        "x-workload-slice-mode": sliceReservation.mode,
        "x-workload-slice-ratio": sliceReservation.ratio.toFixed(4),
        "x-workload-slice-limit": String(sliceReservation.sliceLimit),
      };

      if (!sliceReservation.allowed || sliceReservation.mode === "halted") {
        const triggers = await evaluateRuntimeTriggers(trackedNamespace, { runId, sliceReservation, at });
        const timing = cpuTimer.snapshot();
        const committed = await buildAndCommitWorkloadRun(trackedNamespace, {
          runId, conversationId, agentId, idempotencyKey: input.idempotencyKey || `${runId}:quota-halted`,
          inputForDigest: input.goal ? { goal: input.goal } : input, mode: "halted", model: "none",
          cpuMs: timing.cpu_ms, wallMs: timing.wall_ms, actorRpcsBeforeCommit: rpcCounter.actorRpcs,
          subrequests: subrequestGuard.count(), outcome: "halted:quota_slice_exhausted",
          spans: [{ spanId: "guard-429", kind: "other", operation: "quota.halt", componentId: "c-guard", status: "failed", reasonCode: "aborted", startedAtMs: at, completedAtMs: nowFn() }],
          triggers, at: nowFn(),
        });
        return jsonResponse({
          ok: false, status: "halted", outcome: "halted:quota_slice_exhausted",
          error: { code: "quota_slice_exhausted", slice: sliceReservation }, triggers, receipt: committed.receipt,
        }, 429, { ...sliceHeaders, "retry-after": "60" });
      }

      const priorSession = await readSessionSnapshot(trackedNamespace, conversationId, at);
      const transientApiKey = String(request.headers.get("x-goog-api-key") || request.headers.get("x-workload-api-key") || "").trim();
      if (Number.isFinite(input.simulateCpuMs) && input.simulateCpuMs > 0) cpuTimer.addCpuMs(Number(input.simulateCpuMs));

      const providerRuntime = getProviderRuntime(env, subrequestGuard, costPolicy, nowFn);
      const harness = createWorkloadHarness({
        namespace: trackedNamespace, providerRuntime, toolCatalog: options.toolCatalog ?? {},
        maxSteps: Number(input.maxSteps ?? env?.WORKLOAD_MAX_ITER ?? WORKLOAD_MAX_ITER),
        maxTokens: Number(input.maxTokens ?? env?.WORKLOAD_MAX_TOKENS ?? WORKLOAD_MAX_TOKENS),
        maxWallMs: Number(input.maxWallMs ?? env?.WORKLOAD_MAX_WALL_MS ?? WORKLOAD_MAX_WALL_MS),
        stepTimeoutMs: Number(input.stepTimeoutMs ?? 25_000), now: nowFn,
      });

      const runPayload = normalizeJson(input.input ?? { goal: input.goal ?? "bounded-task" }, "workload input");
      const execution = validated.handler === "retry" && input.resumeToken
        ? await harness.resume({
          runId, conversationId, agentId, resumeToken: String(input.resumeToken), resolution: input.resolution ?? { approved: true },
          sliceMode: sliceReservation.mode, toolGrants: input.toolGrants ?? null, transientApiKey,
          workingSetBytes: Number(input.workingSetBytes ?? 0), wallTimeoutMs: input.wallTimeoutMs, perStepTimeoutMs: input.stepTimeoutMs, cpuTimer,
        })
        : await harness.run({
          runId, conversationId, agentId, input: runPayload, sliceMode: sliceReservation.mode,
          toolGrants: input.toolGrants ?? null, transientApiKey, workingSetBytes: Number(input.workingSetBytes ?? 0),
          wallTimeoutMs: input.wallTimeoutMs, perStepTimeoutMs: input.stepTimeoutMs, cpuTimer,
        });

      const timing = cpuTimer.snapshot();
      const triggers = await evaluateRuntimeTriggers(trackedNamespace, {
        runId, cpuMs: timing.cpu_ms, workingSetBytes: Number(input.workingSetBytes ?? 0),
        nativeDependencyTool: execution.nativeToolTriggered || false, sliceReservation, at: nowFn(),
      });

      const nextTurn = (priorSession?.turn ?? 0) + 1;
      const nextSessionState = {
        turn: nextTurn, lastRunId: runId, lastOutcome: execution.outcome,
        ...(input.sessionPatch && typeof input.sessionPatch === "object" ? input.sessionPatch : {}),
      };

      const committed = await buildAndCommitWorkloadRun(trackedNamespace, {
        runId, conversationId, agentId, idempotencyKey: input.idempotencyKey || `${runId}:${validated.handler}:${nextTurn}`,
        inputForDigest: runPayload, mode: sliceReservation.mode, model: execution.model,
        promptTokens: execution.promptTokens, completionTokens: execution.completionTokens,
        cacheHits: execution.cacheHits, estimatedCostUsd: execution.estimatedCostUsd,
        cpuMs: timing.cpu_ms, wallMs: timing.wall_ms, externalWaitMs: timing.external_wait_ms,
        actorRpcsBeforeCommit: rpcCounter.actorRpcs, subrequests: subrequestGuard.count(), steps: execution.steps,
        outcome: execution.outcome, spans: execution.spans,
        runState: {
          status: execution.status, resumeToken: execution.resumeToken ?? null, interruptions: execution.interruptions ?? [],
          mutatingStepAttempted: execution.mutatingStepAttempted, faultKind: execution.fallback?.faultKind ?? null,
          systemPromptIntegrityVerified: execution.systemPromptIntegrityVerified,
        },
        sessionState: nextSessionState, triggers, at: nowFn(),
      });

      return jsonResponse({
        ok: execution.status === "completed" || execution.status === "paused" || execution.status === "degraded",
        runId, conversationId, agentId, status: execution.status, outcome: execution.outcome, sliceMode: sliceReservation.mode,
        resumeToken: execution.resumeToken ?? null, interruptions: execution.interruptions ?? null,
        output: execution.output, fallback: execution.fallback ?? null, toolEnvelopes: execution.toolEnvelopes,
        systemPromptIntegrityVerified: execution.systemPromptIntegrityVerified, triggers,
        session: { turn: nextTurn, restoredFromPriorTurn: Boolean(priorSession) }, receipt: committed.receipt,
      }, 200, {
        ...sliceHeaders,
        "x-workload-cpu-ms": String(committed.receipt.cpu_ms),
        "x-workload-billed-requests": String(committed.receipt.billed_requests),
      });
    } catch (error) {
      if (error instanceof WorkloadGuardError) {
        return jsonResponse({ ok: false, error: { code: error.code, message: error.message, details: error.details } }, error.status);
      }
      return jsonResponse({ ok: false, error: { code: "internal_workload_error", message: error instanceof Error ? error.message : String(error) } }, 500);
    }
  }

  return Object.freeze({
    fetch, localNamespace: fallbackLocalNamespace,
    providerStats: (env) => (env && providerRuntimeByEnv.has(env) ? providerRuntimeByEnv.get(env).stats() : options.providerRuntime?.stats() ?? null),
  });
}

const defaultWorker = createWorkloadEdgeWorker();
export default defaultWorker;
