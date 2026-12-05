import {
  AGENT_RUN_OUTPUT_SCHEMA,
  listAgentDefinitions,
} from "../contracts/agent-runtime.schema.js";

export function buildLocalAgentRuntimeToolDefinition(toolName) {
  const definitions = listAgentDefinitions();
  return {
    name: toolName,
    description:
      "Use this when an MCP host needs model-selectable research, diagram, code, and create tasks through the shared SuperAgent kernel. Accepts either `brief` (inline text/markdown) or `inputPath` (local file path).",
    outputSchema: AGENT_RUN_OUTPUT_SCHEMA,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      anyOf: [
        { required: ["agentDefinitionId"] },
        { required: ["invocation"] },
        {
          properties: { resume: { const: true } },
          required: ["resume", "outputDir"],
        },
      ],
      properties: {
        agentDefinitionId: {
          type: "string",
          enum: [...definitions.map((definition) => definition.id), "agent.diagram-architect"],
          description: "Canonical agent definition id.",
        },
        invocation: {
          type: "string",
          enum: [...definitions.map((definition) => definition.invocation), "/diagram-architect-agent"],
          description: "Canonical slash invocation derived from the agent id.",
        },
        brief: {
          type: "string",
          minLength: 1,
          maxLength: 20000,
          description: "Inline markdown/text brief (reconciled with remote Worker MCP). Required unless inputPath or resume=true is provided.",
        },
        inputPath: {
          type: "string",
          description: "Path to a markdown/text brief. Required unless brief or resume=true is provided.",
        },
        outputDir: {
          type: "string",
          description: "Directory for state, trace, report, and artifacts.",
        },
        goalPath: { type: "string", description: "Optional goal file path." },
        runId: { type: "string", description: "Optional stable run id." },
        providerMode: {
          type: "string",
          enum: ["workers-ai", "byteplus-modelark", "mock"],
          default: "byteplus-modelark",
          description: "Provider selector across Workers AI, BytePlus ModelArk, or deterministic mock fallback.",
        },
        mode: {
          type: "string",
          enum: ["dry-run", "live"],
          default: "dry-run",
        },
        approvals: {
          type: "array",
          items: {
            oneOf: [
              { type: "string" },
              { type: "object", additionalProperties: true },
            ],
          },
        },
        context: {
          type: "object",
          additionalProperties: true,
          description: "Optional structured run context.",
        },
        resume: { type: "boolean", default: false },
        stopAfterStep: { type: "number" },
        failOnceTool: { type: "string" },
        allowExternalInput: { type: "boolean", default: false },
        timeoutMs: { type: "number" },
        tokenBudget: { type: "integer", minimum: 0, maximum: 100000 },
      },
    },
  };
}
