import fs from "node:fs/promises";
import path from "node:path";
import {
  AUTHOR_DIAGRAM_INPUT_SCHEMA,
  AUTHOR_DIAGRAM_OUTPUT_SCHEMA,
  AUTHOR_DIAGRAM_TOOL_NAME,
  compileAuthorDiagramOperation,
} from "../canvas/src/features/agent-ready/authorDiagramAgentReadyContract.mjs";

export { AUTHOR_DIAGRAM_TOOL_NAME };

const ALLOWED_LOCAL_ROOTS = new Set(["diagrams", "docs", "chat-log", "data"]);

export const buildAuthorDiagramLocalToolDefinition = () => ({
  name: AUTHOR_DIAGRAM_TOOL_NAME,
  title: "Author or Patch Workspace Diagram",
  description:
    "Create, merge, or patch a diagram document in flow: YAML Markdown or Mermaid syntax, optionally persisting to an authorized local workspace path.",
  inputSchema: AUTHOR_DIAGRAM_INPUT_SCHEMA,
  outputSchema: AUTHOR_DIAGRAM_OUTPUT_SCHEMA,
});

const resolveAuthorizedDiagramPath = async (rawWorkspacePath, rootDir) => {
  const raw = String(rawWorkspacePath || "").trim();
  if (!raw) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw) || raw.includes("\\") || /%(?:2e|2f|5c|00)/i.test(raw)) {
    throw new Error("Invalid or unsafe diagram workspacePath.");
  }
  const stripped = raw.replace(/^workspace:/i, "").replace(/^\/+/, "");
  const parts = stripped.split("/").filter(Boolean);
  if (parts.length < 2 || parts.some((part) => part === "." || part === ".." || part.startsWith("."))) {
    throw new Error("Diagram workspacePath must target a non-hidden file under diagrams/, docs/, chat-log/, or data/outputs/.");
  }
  if (!ALLOWED_LOCAL_ROOTS.has(parts[0])) {
    throw new Error(`Unsupported local diagram root: ${parts[0]}`);
  }
  if (parts[0] === "data" && parts[1] !== "outputs") {
    throw new Error("Local data diagram writes must stay under data/outputs/.");
  }
  const filename = parts[parts.length - 1];
  const withExt = /\.(?:md|mmd|mermaid|markdown)$/i.test(filename) ? parts : [...parts.slice(0, -1), `${filename}.md`];
  const resolvedRoot = path.resolve(rootDir);
  const resolvedFile = path.resolve(resolvedRoot, ...withExt);
  if (!resolvedFile.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Diagram workspacePath escapes repository root.");
  }
  let cursor = resolvedRoot;
  for (const segment of withExt) {
    cursor = path.join(cursor, segment);
    try {
      const stat = await fs.lstat(cursor);
      if (stat.isSymbolicLink()) {
        throw new Error("Symlinked diagram paths are forbidden.");
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return {
    absolutePath: resolvedFile,
    workspacePath: `/${withExt.join("/")}`,
  };
};

export async function runAuthorDiagramLocalTool(rawArgs = {}, { rootDir } = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const resolvedTarget = args.workspacePath && rootDir
    ? await resolveAuthorizedDiagramPath(args.workspacePath, rootDir)
    : null;

  let existingMarkdown = "";
  if (resolvedTarget && (args.mode === "merge" || args.mode === "patch")) {
    try {
      existingMarkdown = await fs.readFile(resolvedTarget.absolutePath, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  const compiled = compileAuthorDiagramOperation(args, { existingMarkdown });
  let applied = false;
  if (resolvedTarget && args.applyToCanvas !== false) {
    await fs.mkdir(path.dirname(resolvedTarget.absolutePath), { recursive: true });
    const tempPath = `${resolvedTarget.absolutePath}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(tempPath, compiled.markdown, "utf8");
    await fs.rename(tempPath, resolvedTarget.absolutePath);
    applied = true;
  }

  return {
    ok: true,
    status: applied ? "applied" : "compiled",
    mode: compiled.mode,
    format: compiled.format,
    workspacePath: resolvedTarget ? resolvedTarget.workspacePath : compiled.workspacePath,
    applied,
    markdown: compiled.markdown,
    mermaid: compiled.mermaid,
    summary: compiled.summary,
  };
}
