import { runVideoRemix, runVideoRemixAsync } from "../../../mcp/video-remix-runtime.js";
import { buildShotPlan, buildStoryboardFlow, buildStoryboardMarkdown } from "../../../mcp/video-remix/storyboard.js";
import { AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME, AGENTIC_CANVAS_OS_DOCS_TOOL_DEFINITION } from "../../../mcp/agentic-canvas-os-docs-contract.mjs";
import { buildAgenticCanvasOsDocsDynamicResolutionPayload } from "../../../mcp/agentic-canvas-os-docs-core.mjs";
import { executeCloudflareOsStatusTool, AGENTIC_OS_OS_STATUS_TOOL_NAME, OS_STATUS_TOOL_DEFINITION } from "./os-status-tool.mjs";
import { AGENT_RUNTIME_TOOL_DEFINITION, AGENT_RUNTIME_TOOL_NAME, executeAgentRuntimeTool, executeAgentRuntimeToolAsync } from "./agent-runtime-tool.mjs";
import { AUTHOR_DIAGRAM_TOOL_DEFINITION, AUTHOR_DIAGRAM_TOOL_NAME, executeAuthorDiagramMcpTool } from "./author-diagram-tool.mjs";
import { RUN_NOTE_TOOL_DEFINITION, RUN_NOTE_TOOL_NAME } from "./run-note-execution.mjs";
import { COMMERCE_DISCOVERY_TOOL_DEFINITIONS } from "./commerce-discovery-contract.mjs";
import {
  AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME,
  AGENTIC_OS_MCP_STAGE_TOOL_NAMES,
  DIRECTOR_TOOL_DEFINITION,
  STAGE_TOOL_DEFINITIONS,
} from "./video-remix-tool-schemas.mjs";

export const AGENTIC_OS_MCP_CONTRACT_VERSION = "agentic-graph.mcp.video_remix/v0.1";
export {
  AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME,
  AGENT_RUNTIME_TOOL_NAME,
  AUTHOR_DIAGRAM_TOOL_NAME,
  AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME,
  AGENTIC_OS_MCP_STAGE_TOOL_NAMES,
  AGENTIC_OS_OS_STATUS_TOOL_NAME,
  RUN_NOTE_TOOL_NAME,
};

export const AGENTIC_OS_MCP_STAGE_GATES = Object.freeze({
  [AGENTIC_OS_MCP_STAGE_TOOL_NAMES.research]: "paid-model-call",
  [AGENTIC_OS_MCP_STAGE_TOOL_NAMES.storyboard]: "paid-model-call",
  [AGENTIC_OS_MCP_STAGE_TOOL_NAMES.render]: "render-action",
  [AGENTIC_OS_MCP_STAGE_TOOL_NAMES.publish]: "cloud-deploy",
  [AGENTIC_OS_MCP_STAGE_TOOL_NAMES.checkout]: "payment-action",
});

const DEFAULT_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
  idempotentHint: true,
});

export function buildAgenticGraphMcpToolDefinitions() {
  const decorate = (tool) => ({
    ...tool,
    annotations: { ...DEFAULT_TOOL_ANNOTATIONS },
    _meta: {
      contractVersion: AGENTIC_OS_MCP_CONTRACT_VERSION,
      gateId: AGENTIC_OS_MCP_STAGE_GATES[tool.name] ?? null,
    },
  });
  return [
    AGENT_RUNTIME_TOOL_DEFINITION,
    AUTHOR_DIAGRAM_TOOL_DEFINITION,
    DIRECTOR_TOOL_DEFINITION,
    ...STAGE_TOOL_DEFINITIONS,
    ...COMMERCE_DISCOVERY_TOOL_DEFINITIONS,
    RUN_NOTE_TOOL_DEFINITION,
    OS_STATUS_TOOL_DEFINITION,
    AGENTIC_CANVAS_OS_DOCS_TOOL_DEFINITION,
  ].map((tool) => {
    const decorated = decorate(tool);
    return tool.name === AGENTIC_OS_OS_STATUS_TOOL_NAME || tool.name === AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME
      ? { ...decorated, annotations: { ...decorated.annotations, readOnlyHint: true } }
      : decorated;
  });
}

export function gateIdForTool(toolName) {
  return AGENTIC_OS_MCP_STAGE_GATES[toolName] ?? null;
}

export function collectApprovedGateIds(approvals) {
  const out = new Set();
  if (!Array.isArray(approvals)) return out;
  for (const entry of approvals) {
    if (typeof entry === "string") {
      const id = entry.trim();
      if (id) out.add(id);
      continue;
    }
    if (entry && typeof entry === "object") {
      const id = String(entry.gateId || entry.id || "").trim();
      const stateValue = String(entry.approvalState || entry.state || "approved").trim();
      const tokenValue = String(entry.token || entry.approvalToken || id || "").trim();
      if (id && stateValue === "approved" && tokenValue) out.add(id);
    }
  }
  return out;
}

function buildApprovalRequiredEnvelope({ toolName, gateId, reason }) {
  return {
    status: "approval_required",
    ok: false,
    gateId,
    paidProviderCalls: 0,
    runManifestStateChanged: false,
    error: {
      code: "approval_required",
      message:
        reason ||
        `Stage tool ${toolName} is gated by ${gateId}. Present a verified, unexpired, unconsumed Approval_Token before invoking.`,
    },
  };
}

function executeStoryboardStage(args, gateId) {
  const brief = String(args.brief || "Create a storyboard flow").trim();
  const rawSources = Array.isArray(args.evidencePack?.sources) ? args.evidencePack.sources : [];
  const sourceCount = Math.max(3, rawSources.length);
  const requestedShots = Number(args.shotCount);
  const shotCount = Number.isFinite(requestedShots) && requestedShots >= 1
    ? Math.min(500, Math.floor(requestedShots))
    : 3;
  const shots = buildShotPlan({ brief, sourceCount, shotCount });
  const runId = String(args.runId || "storyboard-stage").trim() || "storyboard-stage";
  const referenceUrl = String(rawSources[0]?.url || "https://airvio.co/agentic-graph").trim();
  const canvasDocumentMarkdown = buildStoryboardMarkdown({ runId, referenceUrl, brief, shots });
  const flow = buildStoryboardFlow(shots);
  const envelope = {
    status: "completed",
    ok: true,
    gateId,
    paidProviderCalls: 0,
    runManifestStateChanged: false,
    canvasDocumentMarkdown,
    flow,
  };
  return {
    ok: true,
    structuredContent: envelope,
    text: canvasDocumentMarkdown,
  };
}

export function executeAgenticGraphMcpTool(toolName, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};

  if (toolName === AGENT_RUNTIME_TOOL_NAME) return executeAgentRuntimeTool(args);
  if (toolName === AUTHOR_DIAGRAM_TOOL_NAME) return executeAuthorDiagramMcpTool(args);

  if (toolName === AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME) {
    const result = runVideoRemix(args);
    return {
      ok: result.payload?.validation?.ok !== false,
      structuredContent: result.payload,
      text: result.text,
    };
  }

  if (toolName === AGENTIC_OS_OS_STATUS_TOOL_NAME) {
    return executeCloudflareOsStatusTool(args, { toolDefinitions: buildAgenticGraphMcpToolDefinitions() });
  }

  const gateId = AGENTIC_OS_MCP_STAGE_GATES[toolName];
  if (!gateId) {
    return {
      ok: false,
      structuredContent: {
        status: "unknown_tool",
        ok: false,
        paidProviderCalls: 0,
        error: { code: "unknown_tool", message: `Unknown tool: ${toolName}` },
      },
      text: `Unknown tool: ${toolName}`,
    };
  }

  const approved = collectApprovedGateIds(args.approvals);
  if (!approved.has(gateId)) {
    const envelope = buildApprovalRequiredEnvelope({ toolName, gateId });
    return {
      ok: false,
      structuredContent: envelope,
      text: envelope.error.message,
    };
  }

  if (toolName === AGENTIC_OS_MCP_STAGE_TOOL_NAMES.storyboard) {
    return executeStoryboardStage(args, gateId);
  }

  const envelope = {
    status: "deferred_to_director",
    ok: true,
    gateId,
    paidProviderCalls: 0,
    runManifestStateChanged: false,
    note:
      "Approval_Token accepted at the McpAgent boundary. Invoke `agentic-graph.video_remix.run` to execute the Director-owned full pipeline.",
  };
  return {
    ok: true,
    structuredContent: envelope,
    text: envelope.note,
  };
}

export async function executeAgenticGraphMcpToolAsync(toolName, rawArgs = {}, deps = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  if (toolName === AGENT_RUNTIME_TOOL_NAME) return executeAgentRuntimeToolAsync(args, deps);
  if (toolName === AUTHOR_DIAGRAM_TOOL_NAME) return executeAuthorDiagramMcpTool(args);
  if (toolName === AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME) {
    const result = await runVideoRemixAsync(args, deps);
    return {
      ok: result.payload?.validation?.ok !== false,
      structuredContent: result.payload,
      text: result.text,
    };
  }

  if (toolName === AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME) {
    const payload = await buildAgenticCanvasOsDocsDynamicResolutionPayload(args, { fetchImpl: deps?.fetchImpl });
    return { ok: payload.ok, structuredContent: payload, text: JSON.stringify(payload, null, 2) };
  }

  return executeAgenticGraphMcpTool(toolName, args);
}
