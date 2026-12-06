import {
  AGENT_RUN_INPUT_SCHEMA,
  AGENT_RUN_OUTPUT_SCHEMA,
  AGENT_RUNTIME_TOOL_NAME,
  compileAgentRun,
  executeAgentRun,
} from "../../../contracts/agent-runtime.schema.js";
import { compileAuthorDiagramOperation } from "../../../canvas/src/features/agent-ready/authorDiagramAgentReadyContract.mjs";

export { AGENT_RUNTIME_TOOL_NAME };

const RECONCILED_AGENT_RUN_INPUT_SCHEMA = Object.freeze({
  ...AGENT_RUN_INPUT_SCHEMA,
  required: [],
  allOf: [
    { anyOf: [{ required: ["agentDefinitionId"] }, { required: ["invocation"] }] },
    { anyOf: [{ required: ["brief"] }, { required: ["inputPath"] }] },
  ],
  properties: {
    ...AGENT_RUN_INPUT_SCHEMA.properties,
    inputPath: {
      type: "string",
      minLength: 1,
      maxLength: 512,
      description: "Optional brief file path reconciled with local stdio MCP.",
    },
    outputDir: {
      type: "string",
      minLength: 1,
      maxLength: 512,
      description: "Optional output directory hint reconciled with local stdio MCP.",
    },
  },
});

export const AGENT_RUNTIME_TOOL_DEFINITION = Object.freeze({
  name: AGENT_RUNTIME_TOOL_NAME,
  title: "agentic-graph Agent Runtime",
  description:
    "Resolve and run a registered agent through one reusable kernel. Accepts `brief` or `inputPath`. Dry-run is deterministic and zero-spend; live mode requires approval, model resolution, and an exact registered adapter.",
  inputSchema: RECONCILED_AGENT_RUN_INPUT_SCHEMA,
  outputSchema: AGENT_RUN_OUTPUT_SCHEMA,
});

const isDiagramArchitectSelector = (args = {}) => {
  const id = typeof args.agentDefinitionId === "string" ? args.agentDefinitionId.trim().toLowerCase() : "";
  const inv = typeof args.invocation === "string" ? args.invocation.trim().toLowerCase().split(/\s+/, 1)[0] : "";
  if (id && inv && (id === "agent.diagram-architect") !== (inv === "/diagram-architect-agent")) return false;
  return id === "agent.diagram-architect" || inv === "/diagram-architect-agent";
};

const normalizeAgentRuntimeArgs = (rawArgs = {}) => {
  const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
  const diagramArchitectRoute = isDiagramArchitectSelector(args);
  const brief = typeof args.brief === "string" && args.brief.trim()
    ? args.brief
    : typeof args.inputPath === "string" && args.inputPath.trim()
      ? `Brief from inputPath: ${args.inputPath.trim()}`
      : args.brief;
  const { inputPath, outputDir, ...rest } = args;
  if (diagramArchitectRoute) {
    rest.agentDefinitionId = "agent.collaboration-manager";
    delete rest.invocation;
  }
  const nextContext =
    inputPath || outputDir
      ? {
          ...(rest.context && typeof rest.context === "object" && !Array.isArray(rest.context) ? rest.context : {}),
          ...(typeof inputPath === "string" && inputPath.trim() ? { inputPath: inputPath.trim() } : {}),
          ...(typeof outputDir === "string" && outputDir.trim() ? { outputDir: outputDir.trim() } : {}),
        }
      : rest.context;
  return {
    diagramArchitectRoute,
    kernelArgs: {
      ...rest,
      ...(brief !== undefined ? { brief } : {}),
      ...(nextContext !== undefined ? { context: nextContext } : {}),
    },
  };
};

const attachDiagramArtifactIfApplicable = (result, { diagramArchitectRoute, kernelArgs }) => {
  if (!diagramArchitectRoute || !result?.payload) {
    return result;
  }
  const basePayload = {
    ...result.payload,
    agentDefinitionId: "agent.diagram-architect",
    invocation: "/diagram-architect-agent",
  };
  if (basePayload.status !== "planned" && basePayload.status !== "completed") {
    return { ...result, payload: basePayload };
  }
  const sourceText = String(basePayload.result?.text || kernelArgs.brief || "Diagram");
  const parts = sourceText
    .split(/\s*(?:->|→|=>)\s*/)
    .map((part) => part.replace(/\r?\n/g, " ").trim())
    .filter(Boolean);
  const labels = parts.length >= 2 ? parts.slice(0, 12) : ["Input Brief", "Structured Plan", "Canvas Output"];
  const nodes = labels.map((label, index) => ({
    id: `step-${index + 1}`,
    label: label.slice(0, 80),
    type: "Concept",
  }));
  const edges = nodes.slice(1).map((node, index) => ({
    id: `edge-${index + 1}`,
    source: nodes[index].id,
    target: node.id,
    type: "flow",
  }));
  const compiled = compileAuthorDiagramOperation({
    mode: "replace",
    format: "flow",
    title: labels[0] || "Diagram Architect Plan",
    nodes,
    edges,
  });
  return {
    ...result,
    payload: {
      ...basePayload,
      result: {
        ...(basePayload.result || {}),
        canvasDocumentMarkdown: compiled.markdown,
        mermaid: compiled.mermaid,
        diagramSummary: compiled.summary,
      },
    },
  };
};

const toToolResult = (result) => ({
  ok: result.ok,
  structuredContent:
    result.payload || { status: "blocked", error: result.error },
  text: JSON.stringify(result.payload || result.error, null, 2),
});

export function executeAgentRuntimeTool(rawArgs = {}) {
  const normalized = normalizeAgentRuntimeArgs(rawArgs);
  return toToolResult(attachDiagramArtifactIfApplicable(compileAgentRun(normalized.kernelArgs), normalized));
}

export async function executeAgentRuntimeToolAsync(rawArgs = {}, deps = {}) {
  const normalized = normalizeAgentRuntimeArgs(rawArgs);
  const rawResult = await executeAgentRun(normalized.kernelArgs, {
    modelResolver: deps.agentModelResolver,
    runningAgentAdapters: deps.runningAgentAdapters,
  });
  return toToolResult(attachDiagramArtifactIfApplicable(rawResult, normalized));
}
