import {
  AUTHOR_DIAGRAM_INPUT_SCHEMA,
  AUTHOR_DIAGRAM_OUTPUT_SCHEMA,
  AUTHOR_DIAGRAM_TOOL_NAME,
  compileAuthorDiagramOperation,
} from "../../../canvas/src/features/agent-ready/authorDiagramAgentReadyContract.mjs";

export { AUTHOR_DIAGRAM_INPUT_SCHEMA, AUTHOR_DIAGRAM_OUTPUT_SCHEMA, AUTHOR_DIAGRAM_TOOL_NAME };

export const AUTHOR_DIAGRAM_TOOL_DEFINITION = Object.freeze({
  name: AUTHOR_DIAGRAM_TOOL_NAME,
  title: "agentic-graph Author or Patch Diagram",
  description:
    "Deterministically compile, merge, or patch a diagram in flow: YAML Markdown or Mermaid syntax from structured nodes/edges/subgraphs or inline source.",
  inputSchema: AUTHOR_DIAGRAM_INPUT_SCHEMA,
  outputSchema: AUTHOR_DIAGRAM_OUTPUT_SCHEMA,
});

export function executeAuthorDiagramMcpTool(rawArgs = {}) {
  try {
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const existingMarkdown = typeof args.existingMarkdown === "string" ? args.existingMarkdown : "";
    const { existingMarkdown: _ignored, ...cleanArgs } = args;
    const compiled = compileAuthorDiagramOperation(cleanArgs, { existingMarkdown });
    return {
      ok: true,
      structuredContent: compiled,
      text: compiled.markdown,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || "Diagram authoring failed");
    const failure = {
      ok: false,
      status: "failed",
      mode: typeof rawArgs?.mode === "string" ? rawArgs.mode : "replace",
      format: typeof rawArgs?.format === "string" ? rawArgs.format : "structured",
      workspacePath: typeof rawArgs?.workspacePath === "string" ? rawArgs.workspacePath : null,
      applied: false,
      markdown: "",
      mermaid: null,
      summary: { nodeCount: 0, edgeCount: 0, subgraphCount: 0 },
      error: message,
    };
    return {
      ok: false,
      structuredContent: failure,
      text: `Error: ${message}`,
    };
  }
}
