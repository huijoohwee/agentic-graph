import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { authorizeAgentSandboxOperation } from "./agent-sandbox-policy-runtime.js";
import {
  BLENDER_TOOL_GATE_IDS, EXTERNAL_MCP_APPROVAL_SECRET_ENV, ExternalToolApprovalError,
  authorizeExternalToolAction, computeExternalToolActionDigest, createExternalToolApprovalToken, verifyExternalToolApproval,
} from "./external-tool-approval.js";
import { buildExternalToolCapabilityId, buildExternalToolCapabilityRevision, computeExternalToolSchemaDigest } from "./external-tool-profile-registry.js";
import { createExternalToolSession, createExternalToolSessionPool } from "./external-tool-session.js";

const ENCODER = new TextEncoder();
const INSTANCE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const OUTPUT_IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpg|jpeg|exr|webp)$/i;
const HEX64_RE = /^[a-f0-9]{64}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const BLENDER_TEMP_SUBDIR_RE = /(?:^|[/\\])blender_mcp[/\\]([^/\\]+)$/;
const FORBIDDEN_TRANSPORTS = new Set(["http", "https", "sse", "streamable-http"]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const [DEFAULT_MAX_QUEUE_DEPTH, DEFAULT_MAX_READ_RETRIES, DEFAULT_UNREACHABLE_TRIP_COUNT] = [8, 2, 3];
const deepFreeze = (v) => {
  if (!v || typeof v !== "object") return v;
  if (!Object.isFrozen(v)) Object.freeze(v);
  for (const k of Object.keys(v)) deepFreeze(v[k]);
  return v;
};
const sha256Hex = (text) => createHash("sha256").update(String(text)).digest("hex");
const allowedBlendFilePath = (profile, value, root) => {
  try {
    const target = realpathSync(resolve(root, value));
    return (profile.allowedBlendRoots || []).some((entry) => {
      try { const base = realpathSync(resolve(root, entry)), rel = relative(base, target); return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)); } catch { return false; }
    }) ? target : null;
  } catch { return null; }
};

// Compact spec-identical fallback matching agentic-gateway/connectors/blender-mcp.mjs (Stage 1A PR #78).
// Used until Stage 2B adds the agentic-gateway tarball pin to mcp/package.json; dynamically delegates to
// agentic-gateway/connectors/blender-mcp whenever installed or injected via options.contractAdapter.
const BLENDER_MCP_LIMITS = deepFreeze({
  jsonBytes: 524_288, imageBytes: 2_097_152, maxCodeBytes: 65_536,
  maxDeferredTimeoutMs: 3_600_000, maxSnapshotDepth: 32, maxSnapshotNodes: 10_000,
});
const BLENDER_MCP_GLB_BUDGETS = deepFreeze({
  maxBytes: 15_728_640, maxTriangles: 250_000, maxNodes: 1500, maxLights: 4,
  maxAnimations: 32, maxImages: 16, maxImageBytes: 4_194_304, maxImageDimension: 4096,
});
const ERROR_CODE_NAMES = [
  "BLENDER_UNKNOWN_TOOL", "BLENDER_ROUTE_MISMATCH", "BLENDER_HTTP_TRANSPORT_FORBIDDEN",
  "BLENDER_INVALID_INPUT", "BLENDER_INVALID_PATH", "BLENDER_INVALID_CODE", "BLENDER_SCOPE_CONFLICT",
  "BLENDER_WRITE_CONFIRMATION_REQUIRED", "BLENDER_HITL_APPROVAL_REQUIRED",
  "BLENDER_APPROVAL_DIGEST_MISMATCH", "BLENDER_GRANT_INVALID", "BLENDER_GRANT_EXPIRED",
  "BLENDER_BUDGET_EXCEEDED", "BLENDER_INVALID_SNAPSHOT", "BLENDER_UNREACHABLE",
  "BLENDER_ONLINE_ACCESS_DISABLED", "BLENDER_HEADLESS_UNSUPPORTED", "BLENDER_EXEC_ERROR",
  "BLENDER_TIMEOUT_DESYNC", "BLENDER_INSTANCE_BUSY", "BLENDER_RESPONSE_TOO_LARGE",
  "BLENDER_PROTOCOL_ERROR",
];
export const BLENDER_ERROR_CODES = deepFreeze(Object.fromEntries(ERROR_CODE_NAMES.map((code) => [code, code])));

const toolEntry = (tool, tier, route, opts) => [tool, {
  tool, tier, route, readOnly: opts.readOnly, writesDisk: opts.writesDisk, guiOnly: opts.guiOnly,
  requiresHitlApproval: opts.requiresHitlApproval, defaultTimeoutMs: opts.defaultTimeoutMs,
  maxResponseBytes: opts.maxResponseBytes ?? BLENDER_MCP_LIMITS.jsonBytes,
  ...(opts.upstreamHintOverride ? { upstreamHintOverride: opts.upstreamHintOverride } : {}),
}];
const T0 = { readOnly: true, writesDisk: false, guiOnly: false, requiresHitlApproval: false, defaultTimeoutMs: 10_000 };
const T1_LIVE = { readOnly: true, writesDisk: false, guiOnly: false, requiresHitlApproval: false, defaultTimeoutMs: 30_000 };
const T1_CLI = { readOnly: true, writesDisk: false, guiOnly: false, requiresHitlApproval: false, defaultTimeoutMs: 120_000 };
const T1_IMG = { readOnly: true, writesDisk: false, guiOnly: true, requiresHitlApproval: false, defaultTimeoutMs: 30_000, maxResponseBytes: BLENDER_MCP_LIMITS.imageBytes };
const T1_WIN = { readOnly: true, writesDisk: false, guiOnly: true, requiresHitlApproval: false, defaultTimeoutMs: 30_000 };
const T2_RENDER = { readOnly: false, writesDisk: true, guiOnly: false, requiresHitlApproval: false, defaultTimeoutMs: 360_000 };
const T2_NAV = { readOnly: false, writesDisk: false, guiOnly: true, requiresHitlApproval: false, defaultTimeoutMs: 30_000 };
const T3_LIVE = { readOnly: false, writesDisk: true, guiOnly: false, requiresHitlApproval: true, defaultTimeoutMs: 300_000 };
const T3_CLI = { readOnly: false, writesDisk: true, guiOnly: false, requiresHitlApproval: true, defaultTimeoutMs: 120_000 };

const EMBEDDED_TOOLS = deepFreeze(Object.fromEntries([
  ...["get_python_api_docs", "search_api_docs", "search_manual_docs"].map((n) => toolEntry(n, 0, "docs-offline", T0)),
  ...["get_blendfile_summary_datablocks", "get_blendfile_summary_missing_files", "get_blendfile_summary_of_linked_libraries",
    "get_blendfile_summary_path_info", "get_blendfile_summary_usage_guess", "get_objects_summary", "get_object_detail_summary",
  ].map((n) => toolEntry(n, 1, "live-addon", T1_LIVE)),
  ...["get_blendfile_summary_datablocks_for_cli", "get_blendfile_summary_missing_files_for_cli",
    "get_blendfile_summary_of_linked_libraries_for_cli", "get_blendfile_summary_path_info_for_cli",
    "get_blendfile_summary_usage_guess_for_cli",
  ].map((n) => toolEntry(n, 1, "stdio-cli", T1_CLI)),
  ...["get_screenshot_of_area_as_image", "get_screenshot_of_window_as_image"].map((n) => toolEntry(n, 1, "live-addon", T1_IMG)),
  toolEntry("get_screenshot_of_window_as_json", 1, "live-addon", T1_WIN),
  toolEntry("render_viewport_to_path", 2, "live-addon", { ...T2_RENDER, upstreamHintOverride: "readOnlyHint=true overridden: writes under bpy.app.tempdir/blender_mcp/" }),
  toolEntry("render_thumbnail_to_path", 2, "live-addon", T2_RENDER),
  ...["jump_to_tab_by_name", "jump_to_tab_by_space_type", "jump_to_view3d_object_by_name", "jump_to_view3d_object_data_by_name"]
    .map((n) => toolEntry(n, 2, "live-addon", T2_NAV)),
  toolEntry("execute_blender_code", 3, "live-addon", T3_LIVE),
  toolEntry("execute_blender_code_for_cli", 3, "stdio-cli", T3_CLI),
]));
const DEFERRED_TOOLS = new Set(["render_viewport_to_path", "render_thumbnail_to_path", "execute_blender_code"]);
const SNAPSHOT_TOOLS = new Set([
  "get_objects_summary", "get_object_detail_summary",
  "get_blendfile_summary_datablocks", "get_blendfile_summary_missing_files",
  "get_blendfile_summary_of_linked_libraries", "get_blendfile_summary_path_info",
  "get_blendfile_summary_usage_guess", "get_blendfile_summary_datablocks_for_cli",
  "get_blendfile_summary_missing_files_for_cli", "get_blendfile_summary_of_linked_libraries_for_cli",
  "get_blendfile_summary_path_info_for_cli", "get_blendfile_summary_usage_guess_for_cli",
  "get_screenshot_of_window_as_json", "render_viewport_to_path", "render_thumbnail_to_path",
]);
const REQUEST_KEYS = Object.freeze(["tool", "arguments", "route", "transport", "instanceId", "blendFile", "timeoutMs"]);
const ERROR_MATCHERS = [
  [/econnrefused|connection refused|could not connect|9876|enoent|epipe|broken pipe/, BLENDER_ERROR_CODES.BLENDER_UNREACHABLE, "transport"],
  [/online_access|--online-mode|online access/, BLENDER_ERROR_CODES.BLENDER_ONLINE_ACCESS_DISABLED, "addon"],
  [/(deferred.*(unsupported|background)|_deferred_unsupported|screenshot.*(background|headless|window))/, BLENDER_ERROR_CODES.BLENDER_HEADLESS_UNSUPPORTED, "addon"],
  [/timeout|etimedout|timed out|timeouterror|aborted/, BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC, "transport"],
  [/queue.*(full|busy|overflow)|instance.?busy/, BLENDER_ERROR_CODES.BLENDER_INSTANCE_BUSY, "queue"],
  [/too large|max_bytes|exceeds.*byte/, BLENDER_ERROR_CODES.BLENDER_RESPONSE_TOO_LARGE, "transport"],
];

const rejectCode = (code, message = code, extra = null) => {
  throw Object.assign(new Error(message), { code, ...(extra ?? {}) });
};
const isPlainObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const canonicalize = (v, depth = 0, seen = new Set()) => {
  if (depth > BLENDER_MCP_LIMITS.maxSnapshotDepth) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  if (v === null || typeof v === "boolean" || typeof v === "string") return v;
  if (typeof v === "number") { if (!Number.isFinite(v)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT); return v; }
  if (Array.isArray(v)) {
    if (seen.has(v)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
    seen.add(v); const out = v.map((i) => canonicalize(i, depth + 1, seen)); seen.delete(v); return out;
  }
  if (!isPlainObj(v) || seen.has(v)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  seen.add(v);
  const out = {};
  for (const k of Object.keys(v).sort()) {
    if (k === "__proto__" || k === "constructor" || k === "prototype" || v[k] === undefined) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
    out[k] = canonicalize(v[k], depth + 1, seen);
  }
  seen.delete(v);
  return out;
};

const embeddedClassify = (tool) => {
  if (typeof tool !== "string" || !Object.hasOwn(EMBEDDED_TOOLS, tool)) rejectCode(BLENDER_ERROR_CODES.BLENDER_UNKNOWN_TOOL);
  return EMBEDDED_TOOLS[tool];
};
const embeddedBuildEffect = async (request) => {
  if (!isPlainObj(request)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  for (const key of Object.keys(request)) if (!REQUEST_KEYS.includes(key)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  const transport = Object.hasOwn(request, "transport") ? request.transport : "stdio";
  if (typeof transport !== "string") rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  if (FORBIDDEN_TRANSPORTS.has(transport.toLowerCase())) rejectCode(BLENDER_ERROR_CODES.BLENDER_HTTP_TRANSPORT_FORBIDDEN);
  if (transport !== "stdio") rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  const spec = embeddedClassify(request.tool);
  const route = Object.hasOwn(request, "route") ? request.route : spec.route;
  if (route !== spec.route) rejectCode(BLENDER_ERROR_CODES.BLENDER_ROUTE_MISMATCH);
  const normalizedArgs = canonicalize(Object.hasOwn(request, "arguments") ? request.arguments : {});
  let instanceId = null;
  let blendFile = null;
  if (route === "live-addon") {
    if (Object.hasOwn(request, "blendFile") && request.blendFile !== null) rejectCode(BLENDER_ERROR_CODES.BLENDER_SCOPE_CONFLICT);
    if (typeof request.instanceId !== "string" || !INSTANCE_ID_RE.test(request.instanceId)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
    instanceId = request.instanceId;
  } else if (route === "stdio-cli") {
    if (Object.hasOwn(request, "instanceId") && request.instanceId !== null) rejectCode(BLENDER_ERROR_CODES.BLENDER_SCOPE_CONFLICT);
    const p = request.blendFile;
    if (typeof p !== "string" || p.length < 7 || p.length > 1024 || p.trim() !== p || CONTROL_CHARS_RE.test(p)
      || !p.toLowerCase().endsWith(".blend") || p.split(/[/\\]/).includes("..")) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_PATH);
    blendFile = p;
    if (Object.hasOwn(normalizedArgs, "blend_file") && normalizedArgs.blend_file !== blendFile) rejectCode(BLENDER_ERROR_CODES.BLENDER_SCOPE_CONFLICT);
    normalizedArgs.blend_file = blendFile;
  } else if ((Object.hasOwn(request, "instanceId") && request.instanceId !== null) || (Object.hasOwn(request, "blendFile") && request.blendFile !== null)) {
    rejectCode(BLENDER_ERROR_CODES.BLENDER_SCOPE_CONFLICT);
  }
  if ((spec.tool === "render_viewport_to_path" || spec.tool === "render_thumbnail_to_path")
    && (typeof normalizedArgs.output_path !== "string" || !OUTPUT_IMAGE_RE.test(normalizedArgs.output_path))) {
    rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_PATH);
  }
  let codeSha256 = null;
  if (spec.tier === 3) {
    const code = normalizedArgs.code;
    if (typeof code !== "string" || !code.trim() || ENCODER.encode(code).byteLength > BLENDER_MCP_LIMITS.maxCodeBytes) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_CODE);
    codeSha256 = sha256Hex(code);
  }
  let timeoutMs = spec.defaultTimeoutMs;
  if (Object.hasOwn(request, "timeoutMs")) {
    const maxAllowed = DEFERRED_TOOLS.has(spec.tool) ? BLENDER_MCP_LIMITS.maxDeferredTimeoutMs : spec.defaultTimeoutMs;
    if (!Number.isSafeInteger(request.timeoutMs) || request.timeoutMs < 1_000 || request.timeoutMs > maxAllowed) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
    timeoutMs = request.timeoutMs;
  }
  const argumentsJson = JSON.stringify(canonicalize(normalizedArgs));
  if (ENCODER.encode(argumentsJson).byteLength > BLENDER_MCP_LIMITS.jsonBytes) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  return deepFreeze({
    schema: "gateway/blender-mcp-effect/v1", provider: "blender-mcp", transport: "stdio", route,
    tool: spec.tool, tier: spec.tier, readOnly: spec.readOnly, writesDisk: spec.writesDisk, guiOnly: spec.guiOnly,
    requiresHitlApproval: spec.requiresHitlApproval, scope: { instanceId, blendFile },
    timeoutMs, maxResponseBytes: spec.maxResponseBytes, argumentsJson, argumentsSha256: sha256Hex(argumentsJson), codeSha256,
  });
};
const embeddedVerifyGrant = (effect, grant, nowMs = Date.now()) => {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  if (!effect || effect.schema !== "gateway/blender-mcp-effect/v1" || !Object.isFrozen(effect) || !Object.isFrozen(effect.scope)) rejectCode(BLENDER_ERROR_CODES.BLENDER_GRANT_INVALID);
  if (!isPlainObj(grant) || grant.effect !== effect || grant.costUsd !== 0 || grant.offline !== true || grant.reservedCalls !== 1) rejectCode(BLENDER_ERROR_CODES.BLENDER_GRANT_INVALID);
  if (!Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= nowMs) rejectCode(BLENDER_ERROR_CODES.BLENDER_GRANT_EXPIRED);
  if (effect.tier === 2 && grant.writeConfirmed !== true) rejectCode(BLENDER_ERROR_CODES.BLENDER_WRITE_CONFIRMATION_REQUIRED);
  if (effect.tier === 3) {
    const a = grant.hitlApproval;
    if (!isPlainObj(a) || a.approved !== true || a.singleUse !== true || typeof a.approvalId !== "string" || !a.approvalId.trim() || a.approvalId.length > 128
      || typeof a.approver !== "string" || !a.approver.trim() || a.approver.length > 128) rejectCode(BLENDER_ERROR_CODES.BLENDER_HITL_APPROVAL_REQUIRED);
    if (!Number.isSafeInteger(a.expiresAt) || a.expiresAt <= nowMs || a.expiresAt > grant.expiresAt) rejectCode(BLENDER_ERROR_CODES.BLENDER_GRANT_EXPIRED);
    if (!HEX64_RE.test(effect.codeSha256 ?? "") || a.codeSha256 !== effect.codeSha256 || a.argumentsSha256 !== effect.argumentsSha256) rejectCode(BLENDER_ERROR_CODES.BLENDER_APPROVAL_DIGEST_MISMATCH);
  }
  const remainingMs = grant.expiresAt - nowMs;
  return Object.freeze({ ok: true, effect, remainingMs, effectiveTimeoutMs: Math.min(effect.timeoutMs, remainingMs) });
};
const embeddedNormalizeError = (input) => {
  const explicit = typeof input?.code === "string" && Object.hasOwn(BLENDER_ERROR_CODES, input.code) ? input.code : null;
  const raw = typeof input === "string" ? input : [input?.message, input?.stderr, input?.name].filter((v) => typeof v === "string" && v.trim()).join(": ");
  const detail = String(raw || explicit || "Unknown Blender MCP error").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, 512);
  if (explicit) return Object.freeze({ code: explicit, retryable: false, stage: typeof input?.stage === "string" && input.stage.trim() ? input.stage.trim() : "policy", detail });
  const text = detail.toLowerCase();
  for (const [pattern, code, stage] of ERROR_MATCHERS) if (pattern.test(text)) return Object.freeze({ code, retryable: false, stage, detail });
  if (input?.status === "error" || /traceback|syntaxerror|runtimeerror|nameerror|typeerror|valueerror/.test(text)) {
    return Object.freeze({ code: BLENDER_ERROR_CODES.BLENDER_EXEC_ERROR, retryable: false, stage: "execution", detail });
  }
  return Object.freeze({ code: BLENDER_ERROR_CODES.BLENDER_PROTOCOL_ERROR, retryable: false, stage: "protocol", detail });
};
const embeddedProjectSnapshot = (tool, payload, options = {}) => {
  if (!SNAPSHOT_TOOLS.has(tool) || !isPlainObj(payload)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_SNAPSHOT);
  if (payload.status === "error") { const n = embeddedNormalizeError(payload); rejectCode(n.code, n.detail, { normalized: n }); }
  if (payload.status !== "ok") rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_SNAPSHOT);
  const data = canonicalize(payload);
  if (tool === "render_viewport_to_path" || tool === "render_thumbnail_to_path") {
    const match = typeof data.filepath === "string" ? BLENDER_TEMP_SUBDIR_RE.exec(data.filepath) : null;
    if (!match || !OUTPUT_IMAGE_RE.test(match[1]) || (options.expectedBasename && match[1] !== options.expectedBasename)) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_PATH);
  }
  return deepFreeze({ schema: "gateway/blender-snapshot/v1", tool, data });
};

export const EMBEDDED_BLENDER_MCP_CONTRACT = deepFreeze({
  source: "embedded-fallback",
  BLENDER_MCP_LIMITS, BLENDER_MCP_GLB_BUDGETS, blenderErrorCodes: BLENDER_ERROR_CODES, blenderMcpTools: EMBEDDED_TOOLS,
  classifyBlenderTool: embeddedClassify, buildBlenderToolEffect: embeddedBuildEffect,
  verifyBlenderHostGrant: embeddedVerifyGrant, normalizeBlenderError: embeddedNormalizeError,
  projectBlenderSnapshot: embeddedProjectSnapshot,
});

let cachedGatewayContractPromise = null;
const GATEWAY_CONTRACT_SPECIFIER = "agentic-gateway/connectors/blender-mcp";
export async function resolveBlenderMcpContract(contractAdapter = null) {
  if (contractAdapter) return contractAdapter;
  cachedGatewayContractPromise ||= import(/* @vite-ignore */ GATEWAY_CONTRACT_SPECIFIER)
    .then((mod) => ({ ...mod, source: "agentic-gateway/connectors/blender-mcp" }))
    .catch(() => EMBEDDED_BLENDER_MCP_CONTRACT);
  return cachedGatewayContractPromise;
}

export const gateIdForBlenderEffect = (effect) => {
  if (!effect || effect.tier <= 1) return null;
  if (effect.tier === 2) return effect.writesDisk ? BLENDER_TOOL_GATE_IDS.render : BLENDER_TOOL_GATE_IDS.sceneMutate;
  return BLENDER_TOOL_GATE_IDS.codeExec;
};

const combineSignals = (...signals) => {
  const active = signals.filter((s) => s && typeof s.addEventListener === "function");
  if (active.length === 1) return { signal: active[0], dispose: () => {} };
  const controller = new AbortController();
  const listeners = [];
  for (const s of active) {
    const abort = () => { if (!controller.signal.aborted) controller.abort(s.reason); };
    if (s.aborted) abort();
    else { s.addEventListener("abort", abort, { once: true }); listeners.push([s, abort]); }
  }
  return { signal: controller.signal, dispose: () => { for (const [s, fn] of listeners) s.removeEventListener("abort", fn); } };
};

const instanceKeyForEffect = (profile, effect) => {
  if (effect.route === "live-addon") return `instance:${effect.scope.instanceId}`;
  if (effect.route === "stdio-cli") return `cli:${effect.scope.blendFile}`;
  return `docs:${profile.id}`;
};

const parseMcpResponse = (effect, rawResult, contract) => {
  if (rawResult?.isError === true) {
    const text = (Array.isArray(rawResult.content) ? rawResult.content : [])
      .filter((i) => i?.type === "text" && typeof i.text === "string").map((i) => i.text).join("\n");
    const norm = contract.normalizeBlenderError({ message: text || "Blender MCP tool error", status: "error" });
    rejectCode(norm.code, norm.detail, { stage: norm.stage });
  }
  const textBlocks = [];
  const imageBlocks = [];
  let totalBytes = 0;
  for (const block of Array.isArray(rawResult?.content) ? rawResult.content : []) {
    if (block?.type === "text" && typeof block.text === "string") {
      totalBytes += ENCODER.encode(block.text).byteLength;
      if (totalBytes > effect.maxResponseBytes) rejectCode(BLENDER_ERROR_CODES.BLENDER_RESPONSE_TOO_LARGE, "Blender response exceeded maxResponseBytes.");
      textBlocks.push(block.text);
    } else if (block?.type === "image" && typeof block.data === "string") {
      const mimeType = String(block.mimeType || "image/png").trim().toLowerCase();
      const decoded = Buffer.from(block.data, "base64");
      totalBytes += decoded.byteLength;
      if (totalBytes > effect.maxResponseBytes) rejectCode(BLENDER_ERROR_CODES.BLENDER_RESPONSE_TOO_LARGE, "Blender image response exceeded maxResponseBytes.");
      if (mimeType === "image/png" && (decoded.byteLength < 8 || !decoded.subarray(0, 8).equals(PNG_MAGIC))) {
        rejectCode(BLENDER_ERROR_CODES.BLENDER_PROTOCOL_ERROR, "Invalid PNG magic bytes in Blender screenshot image.");
      }
      imageBlocks.push({ mimeType, byteLength: decoded.byteLength, sha256: createHash("sha256").update(decoded).digest("hex"), data: block.data });
    }
  }
  let structuredContent = isPlainObj(rawResult?.structuredContent) ? rawResult.structuredContent : null;
  if (!structuredContent && textBlocks.length === 1) {
    try { const parsed = JSON.parse(textBlocks[0]); if (isPlainObj(parsed)) structuredContent = parsed; } catch { /* plain text */ }
  }
  if (structuredContent && ENCODER.encode(JSON.stringify(structuredContent)).byteLength > effect.maxResponseBytes) {
    rejectCode(BLENDER_ERROR_CODES.BLENDER_RESPONSE_TOO_LARGE, "Structured response exceeded maxResponseBytes.");
  }
  let snapshot = null;
  if (structuredContent && SNAPSHOT_TOOLS.has(effect.tool)) {
    const expectedBasename = JSON.parse(effect.argumentsJson)?.output_path;
    snapshot = contract.projectBlenderSnapshot(effect.tool, structuredContent, typeof expectedBasename === "string" ? { expectedBasename } : {});
  }
  return { structuredContent, textBlocks, imageBlocks, snapshot };
};

export function createBlenderMcpRuntime(options = {}) {
  const env = options.env || process.env;
  const registry = options.registry;
  const approvalSecret = options.approvalSecret ?? env[EXTERNAL_MCP_APPROVAL_SECRET_ENV];
  const consumedTokenIds = options.consumedTokenIds ?? new Set();
  const consumedTokenExpiries = options.consumedTokenExpiries ?? new Map();
  const approvalReservations = options.approvalReservations ?? new Set();
  const maxQueueDepth = Number.isInteger(options.maxQueueDepth) && options.maxQueueDepth >= 1 ? options.maxQueueDepth : DEFAULT_MAX_QUEUE_DEPTH;
  const maxReadRetries = Number.isInteger(options.maxReadRetries) && options.maxReadRetries >= 0 ? options.maxReadRetries : DEFAULT_MAX_READ_RETRIES;
  const unreachableTripCount = Number.isInteger(options.unreachableTripCount) && options.unreachableTripCount >= 1 ? options.unreachableTripCount : DEFAULT_UNREACHABLE_TRIP_COUNT;
  const sandboxPolicy = options.sandboxPolicy ?? null;
  const workspaceRoot = options.workspaceRoot || process.cwd();
  const readNow = () => Math.floor(Number(typeof options.now === "function" ? options.now() : options.now ?? Date.now()));
  const sessionPool = options.sessionPool || createExternalToolSessionPool({
    createSession: options.createSession || ((profile, sOpts) => createExternalToolSession(profile, sOpts)),
    idleTtlMs: options.idleTtlMs, maxSessions: options.maxSessions, now: readNow,
  });
  const instanceStates = new Map();
  const getInstanceState = (instanceKey) => {
    let st = instanceStates.get(instanceKey);
    if (!st) {
      st = { active: false, waiters: [], breaker: { state: "CLOSED", consecutiveUnreachable: 0, reason: null, openedAt: null } };
      instanceStates.set(instanceKey, st);
    }
    return st;
  };
  const enqueueSingleFlight = (instanceKey, fn) => {
    const st = getInstanceState(instanceKey);
    const runNext = () => {
      if (st.active || st.waiters.length === 0) return;
      st.active = true;
      const item = st.waiters.shift();
      Promise.resolve().then(item.fn).then(item.resolve, item.reject).finally(() => { st.active = false; runNext(); });
    };
    if (st.active && st.waiters.length >= maxQueueDepth) {
      rejectCode(BLENDER_ERROR_CODES.BLENDER_INSTANCE_BUSY, `Blender instance queue exceeded max depth (${maxQueueDepth}).`, { stage: "queue" });
    }
    return new Promise((resolve, reject) => { st.waiters.push({ fn, resolve, reject }); runNext(); });
  };

  const resolveProfile = (profileId) => {
    const profiles = (registry?.profiles || []).filter((p) => p.enabled && p.profileKind === "generic-mcp" && p.provider === "blender-mcp");
    const profile = profileId
      ? profiles.find((p) => p.id === String(profileId).trim().toLowerCase())
      : profiles.length === 1 ? profiles[0] : null;
    if (!profile) rejectCode(BLENDER_ERROR_CODES.BLENDER_UNREACHABLE, "No enabled Blender MCP profile matches the request.", { stage: "policy" });
    if (FORBIDDEN_TRANSPORTS.has(String(profile.transport?.type || "").toLowerCase())) {
      rejectCode(BLENDER_ERROR_CODES.BLENDER_HTTP_TRANSPORT_FORBIDDEN, "Blender MCP forbids HTTP/SSE transports.", { stage: "policy" });
    }
    if (profile.transport?.type !== "stdio") rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT, "Blender MCP requires stdio transport.", { stage: "policy" });
    return profile;
  };

  const runSandboxPreflight = (profile, effect) => {
    if (effect.scope.blendFile && !profile.allowedBlendRoots?.length && !sandboxPolicy) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_PATH);
    if (effect.scope.blendFile && profile.allowedBlendRoots?.length && allowedBlendFilePath(profile, effect.scope.blendFile, workspaceRoot) !== effect.scope.blendFile) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_PATH);
    if (!sandboxPolicy) return;
    const procAuth = authorizeAgentSandboxOperation(sandboxPolicy, {
      kind: "process.execute", executable: profile.transport.command, runtime_ms: effect.timeoutMs,
    }, { workspaceRoot });
    if (!procAuth.ok || procAuth.decision !== "allow") {
      rejectCode(BLENDER_ERROR_CODES.BLENDER_GRANT_INVALID, `Sandbox policy denied Blender executable: ${procAuth.reason_code || "denied"}.`, { stage: "policy" });
    }
    if (effect.scope.blendFile) {
      const fsAuth = authorizeAgentSandboxOperation(sandboxPolicy, {
        kind: "filesystem.read", path: effect.scope.blendFile,
      }, { workspaceRoot });
      if (!fsAuth.ok || fsAuth.decision !== "allow") {
        rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_PATH, `Sandbox policy denied blend_file path: ${fsAuth.reason_code || "denied"}.`, { stage: "policy" });
      }
    }
  };

  const prepareBlenderCall = async (args = {}) => {
    const contract = await resolveBlenderMcpContract(options.contractAdapter);
    const profile = resolveProfile(args.profileId);
    const blendFile = typeof args.blendFile === "string" && profile.allowedBlendRoots?.length ? allowedBlendFilePath(profile, args.blendFile, workspaceRoot) : args.blendFile;
    if (typeof args.blendFile === "string" && profile.allowedBlendRoots?.length && !blendFile) rejectCode(BLENDER_ERROR_CODES.BLENDER_INVALID_PATH);
    const effect = await contract.buildBlenderToolEffect({
      tool: args.tool,
      ...(typeof args.arguments !== "undefined" ? { arguments: args.arguments } : {}),
      ...(typeof args.route !== "undefined" ? { route: args.route } : profile.route ? { route: profile.route } : {}),
      ...(typeof args.transport !== "undefined" ? { transport: args.transport } : { transport: profile.transport.type }),
      ...(typeof args.instanceId !== "undefined" ? { instanceId: args.instanceId } : profile.instanceId && (args.route || profile.route) === "live-addon" ? { instanceId: profile.instanceId } : {}),
      ...(typeof blendFile !== "undefined" ? { blendFile } : {}),
      ...(typeof args.timeoutMs !== "undefined" ? { timeoutMs: args.timeoutMs } : {}),
    });
    if (profile.tools.length > 0 && !profile.tools.some((t) => t.enabled && t.name === effect.tool)) {
      rejectCode(BLENDER_ERROR_CODES.BLENDER_UNKNOWN_TOOL, `Tool ${effect.tool} is not enabled on profile ${profile.id}.`, { stage: "policy" });
    }
    const profileTool = profile.tools.find((t) => t.name === effect.tool) || { name: effect.tool };
    const capabilityId = buildExternalToolCapabilityId(profile.id, effect.tool);
    const capabilityRevision = buildExternalToolCapabilityRevision(profile, profileTool);
    const gateId = gateIdForBlenderEffect(effect);
    const idempotencyKey = String(args.idempotencyKey || `${effect.tool}-${effect.argumentsSha256.slice(0, 16)}`).trim();
    const actionDigest = gateId
      ? computeExternalToolActionDigest({ gateId, capabilityId, capabilityRevision, effect, idempotencyKey })
      : effect.argumentsSha256;
    return Object.freeze({
      contract, profile, profileTool, effect, gateId, capabilityId, capabilityRevision,
      idempotencyKey, actionDigest, instanceKey: instanceKeyForEffect(profile, effect),
    });
  };

  const createBlenderApprovalToken = async (callArgs, approvalOptions = {}) => {
    const prepared = await prepareBlenderCall(callArgs);
    if (!prepared.gateId) throw new ExternalToolApprovalError("approval_gate_mismatch", `Tool ${prepared.effect.tool} does not require an approval token.`);
    return createExternalToolApprovalToken({
      gateId: prepared.gateId, actionDigest: prepared.actionDigest,
      secret: approvalOptions.secret ?? approvalSecret, now: approvalOptions.now ?? options.now,
      ttlMs: approvalOptions.ttlMs, tokenId: approvalOptions.tokenId,
    });
  };

  const formatFailure = async (error, fallbackDigest = "") => {
    const contract = await resolveBlenderMcpContract(options.contractAdapter);
    const base = { ok: false, schema: "agentic-graph/generic-mcp-result/v1", ...(fallbackDigest ? { actionDigest: fallbackDigest } : {}) };
    if (error instanceof ExternalToolApprovalError) {
      return { ...base, error: { code: error.code, message: error.message.slice(0, 640), stage: "policy", retryable: false } };
    }
    const n = contract.normalizeBlenderError(error);
    return { ...base, error: { code: n.code, message: n.detail, stage: n.stage, retryable: n.retryable } };
  };

  const callBlender = async (args = {}, internalContext = {}) => {
    let actionDigest = "";
    let reservedTokenId = "";
    try {
      const prepared = await prepareBlenderCall(args);
      ({ actionDigest } = prepared);
      const { contract, profile, profileTool, effect, gateId, instanceKey } = prepared;
      const st = getInstanceState(instanceKey);
      if (st.breaker.state === "OPEN_DESYNC") {
        rejectCode(st.breaker.reason || BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC, `Blender instance ${instanceKey} is in OPEN_DESYNC state; reset required.`, { stage: "breaker" });
      }
      runSandboxPreflight(profile, effect);

      // Verify HMAC token & Gateway host grant BEFORE queuing or contacting upstream (0 dispatches on denial).
      const nowMs = readNow();
      let grant;
      if (gateId) {
        const verified = verifyExternalToolApproval({
          token: args.approvalToken, secret: approvalSecret, actionDigest,
          expectedGateId: gateId, consumedTokenIds, now: options.now,
        });
        if (approvalReservations.has(verified.tokenId)) {
          throw new ExternalToolApprovalError("approval_reserved", "Approval token is already reserved by an in-flight Blender action.", actionDigest);
        }
        approvalReservations.add(verified.tokenId);
        reservedTokenId = verified.tokenId;
        grant = effect.tier === 2
          ? { effect, costUsd: 0, offline: true, reservedCalls: 1, expiresAt: Number(args.approvalToken.expiresAt), writeConfirmed: true }
          : {
              effect, costUsd: 0, offline: true, reservedCalls: 1, expiresAt: Number(args.approvalToken.expiresAt),
              hitlApproval: {
                approved: true, singleUse: true, approvalId: verified.tokenId,
                approver: String(args.approver || "local-operator").trim(),
                codeSha256: effect.codeSha256, argumentsSha256: effect.argumentsSha256,
                expiresAt: Number(args.approvalToken.expiresAt),
              },
            };
      } else {
        grant = { effect, costUsd: 0, offline: true, reservedCalls: 1, expiresAt: nowMs + effect.timeoutMs };
      }
      const grantResult = contract.verifyBlenderHostGrant(effect, grant, nowMs);

      return await enqueueSingleFlight(instanceKey, async () => {
        if (st.breaker.state === "OPEN_DESYNC") {
          rejectCode(st.breaker.reason || BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC, `Blender instance ${instanceKey} tripped OPEN_DESYNC while queued.`, { stage: "breaker" });
        }
        const maxAttempts = effect.tier <= 1 ? 1 + maxReadRetries : 1;
        const parsedArgs = JSON.parse(effect.argumentsJson);
        let tokenConsumed = false;
        let lastError = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
          const lease = await sessionPool.acquire(profile, instanceKey, { env, timeoutMs: grantResult.effectiveTimeoutMs }).catch((err) => {
            const norm = contract.normalizeBlenderError(err);
            rejectCode(norm.code === BLENDER_ERROR_CODES.BLENDER_PROTOCOL_ERROR ? BLENDER_ERROR_CODES.BLENDER_UNREACHABLE : norm.code, norm.detail, { stage: "transport" });
          });
          const { signal: deadlineSignal, dispose: detachSignals } = combineSignals(AbortSignal.timeout(grantResult.effectiveTimeoutMs), args.signal);
          try {
            let liveTools = lease.toolsCache;
            if (!liveTools) {
              const listed = await lease.session.listTools(undefined, { timeoutMs: grantResult.effectiveTimeoutMs, signal: deadlineSignal });
              liveTools = Array.isArray(listed?.tools) ? listed.tools : [];
              lease.setToolsCache(liveTools);
            }
            const liveTool = liveTools.find((t) => t?.name === effect.tool);
            if (!liveTool) rejectCode(BLENDER_ERROR_CODES.BLENDER_UNKNOWN_TOOL, `Upstream Blender MCP does not expose tool ${effect.tool}.`, { stage: "protocol" });
            if (profileTool.upstreamInputSchemaDigest && computeExternalToolSchemaDigest(liveTool.inputSchema) !== profileTool.upstreamInputSchemaDigest) {
              rejectCode(BLENDER_ERROR_CODES.BLENDER_PROTOCOL_ERROR, `Upstream schema drift detected for ${effect.tool}.`, { stage: "protocol" });
            }
            if (gateId && !tokenConsumed) {
              const auth = authorizeExternalToolAction({
                token: args.approvalToken, secret: approvalSecret, actionDigest,
                expectedGateId: gateId, consumedTokenIds, now: options.now,
              });
              consumedTokenExpiries.set(auth.tokenId, Number(args.approvalToken.expiresAt));
              tokenConsumed = true;
              if (typeof internalContext.markSideEffectDispatched === "function") internalContext.markSideEffectDispatched(actionDigest);
            }
            const rawResult = await lease.session.callTool(effect.tool, parsedArgs, { timeoutMs: grantResult.effectiveTimeoutMs, signal: deadlineSignal });
            const parsed = parseMcpResponse(effect, rawResult, contract);
            st.breaker.consecutiveUnreachable = 0;
            return {
              ok: true, schema: "agentic-graph/generic-mcp-result/v1",
              tool: effect.tool, tier: effect.tier, route: effect.route,
              instanceId: effect.scope.instanceId, blendFile: effect.scope.blendFile,
              actionDigest, attempts: attempt, sessionReused: lease.reused,
              serverInfo: typeof lease.session.getServerInfo === "function" ? lease.session.getServerInfo() : null,
              ...parsed,
            };
          } catch (err) {
            lastError = err;
            const norm = contract.normalizeBlenderError(err);
            const timedOut = deadlineSignal.aborted || norm.code === BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC;
            if (timedOut) {
              await sessionPool.invalidate(profile.id, instanceKey);
              st.breaker = { state: "OPEN_DESYNC", consecutiveUnreachable: st.breaker.consecutiveUnreachable, reason: BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC, openedAt: readNow() };
              rejectCode(BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC, norm.detail || "Blender MCP call timed out; instance marked OPEN_DESYNC.", { stage: "transport" });
            }
            if (norm.code === BLENDER_ERROR_CODES.BLENDER_UNREACHABLE) {
              await sessionPool.invalidate(profile.id, instanceKey);
              st.breaker.consecutiveUnreachable += 1;
              if (st.breaker.consecutiveUnreachable >= unreachableTripCount) {
                st.breaker = { state: "OPEN_DESYNC", consecutiveUnreachable: st.breaker.consecutiveUnreachable, reason: BLENDER_ERROR_CODES.BLENDER_UNREACHABLE, openedAt: readNow() };
                rejectCode(BLENDER_ERROR_CODES.BLENDER_UNREACHABLE, `Blender instance ${instanceKey} unreachable ${st.breaker.consecutiveUnreachable} times; breaker OPEN_DESYNC.`, { stage: "breaker" });
              }
              if (attempt < maxAttempts) continue;
            }
            throw err;
          } finally {
            detachSignals();
            lease.release();
          }
        }
        throw lastError || new Error("Blender MCP call failed.");
      });
    } catch (error) {
      return await formatFailure(error, actionDigest);
    } finally {
      if (reservedTokenId) approvalReservations.delete(reservedTokenId);
    }
  };

  const resetBlenderInstance = async (instanceKey, resetOptions = {}) => {
    const key = String(instanceKey || "").trim();
    const st = getInstanceState(key);
    const profile = resolveProfile(resetOptions.profileId);
    await sessionPool.invalidate(profile.id, key);
    const closed = { state: "CLOSED", consecutiveUnreachable: 0, reason: null, openedAt: null };
    if (resetOptions.probe === false) { st.breaker = closed; return { ok: true, instanceKey: key, breaker: { ...st.breaker }, probed: false }; }
    const contract = await resolveBlenderMcpContract(options.contractAdapter);
    const lease = await sessionPool.acquire(profile, key, { env, timeoutMs: 30_000 });
    try {
      const raw = await lease.session.callTool("get_blendfile_summary_path_info", {}, { timeoutMs: 30_000 });
      const parsed = parseMcpResponse({ tool: "get_blendfile_summary_path_info", argumentsJson: "{}", maxResponseBytes: BLENDER_MCP_LIMITS.jsonBytes }, raw, contract);
      if (parsed.structuredContent?.status !== "ok") {
        return { ok: false, instanceKey: key, breaker: { ...st.breaker }, error: { code: BLENDER_ERROR_CODES.BLENDER_UNREACHABLE, message: "Health probe did not return status ok." } };
      }
      st.breaker = closed;
      return { ok: true, instanceKey: key, breaker: { ...st.breaker }, probed: true, snapshot: parsed.snapshot };
    } catch (error) {
      return { ok: false, instanceKey: key, breaker: { ...st.breaker }, error: (await formatFailure(error)).error };
    } finally { lease.release(); }
  };

  const getBlenderInstanceStatus = (instanceKey) => {
    const key = String(instanceKey || "").trim();
    const st = getInstanceState(key);
    return Object.freeze({ instanceKey: key, active: st.active, queuedCount: st.waiters.length, breaker: Object.freeze({ ...st.breaker }) });
  };

  return Object.freeze({
    prepareBlenderCall, createBlenderApprovalToken, callBlender,
    resetBlenderInstance, getBlenderInstanceStatus, close: () => sessionPool.closeAll(),
  });
}
