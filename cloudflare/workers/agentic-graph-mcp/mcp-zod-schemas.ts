import { z } from "zod";

const APPROVAL_TOKEN_INPUT = z.union([
  z.string(),
  z
    .object({
      gateId: z.string(),
      token: z.string().optional(),
      approvalState: z.enum(["approved", "rejected", "pending"]).optional(),
    })
    .passthrough(),
]);

export const APPROVALS_INPUT = z.array(APPROVAL_TOKEN_INPUT).optional();

const SOURCE_CARD_INPUT = z
  .object({
    sourceId: z.string(),
    url: z.string().url(),
    platform: z.string().optional(),
    title: z.string().optional(),
    evidenceLevel: z.enum(["A", "B", "C"]).optional(),
    captureTime: z.string().optional(),
    observedFields: z.array(z.string()).optional(),
  })
  .passthrough();

export const VIDEO_REMIX_RUN_INPUT = {
  referenceUrl: z.string().url(),
  brief: z.string().min(1).max(5000),
  mode: z.enum(["live", "dry-run"]).default("dry-run"),
  budgetUsd: z.number().min(0.01).max(100000).optional(),
  approvals: APPROVALS_INPUT,
  shotCount: z.number().int().min(1).max(500).optional(),
  sourceCards: z.array(SOURCE_CARD_INPUT).optional(),
  runId: z.string().optional(),
  failOnceTool: z.string().optional(),
  maxIterations: z.number().int().min(1).max(100).optional(),
  frontendUrl: z.string().url().optional(),
  backendHealthUrl: z.string().url().optional(),
};

export const RESEARCH_INPUT = {
  referenceUrl: z.string().url(),
  query: z.string().optional(),
  maxResults: z.number().int().min(1).max(10).optional(),
  approvals: APPROVALS_INPUT,
  runId: z.string().optional(),
};

export const STORYBOARD_INPUT = {
  brief: z.string().min(1).max(5000),
  evidencePack: z.record(z.string(), z.unknown()),
  shotCount: z.number().int().min(1).max(500).optional(),
  approvals: APPROVALS_INPUT,
  runId: z.string().optional(),
};

export const RENDER_INPUT = {
  shots: z
    .array(
      z
        .object({
          shotId: z.string(),
          prompt: z.string().optional(),
          durationS: z.number().min(1).max(120).optional(),
        })
        .passthrough(),
    )
    .min(1)
    .max(500),
  renderGateToken: z.string().optional(),
  approvals: APPROVALS_INPUT,
  runId: z.string().optional(),
};

export const PUBLISH_INPUT = {
  assets: z
    .array(
      z
        .object({
          shotId: z.string().optional(),
          assetUrl: z.string().url(),
        })
        .passthrough(),
    )
    .min(1),
  approvals: APPROVALS_INPUT,
  runId: z.string().optional(),
};

export const CHECKOUT_INPUT = {
  assetUrl: z.string().url(),
  priceId: z.string().min(1),
  paymentGateToken: z.string().optional(),
  approvals: APPROVALS_INPUT,
  runId: z.string().optional(),
};

export const OS_STATUS_INPUT = {
  view: z.enum(["process_list", "capabilities", "cost_summary", "gate_catalog", "circuit_breakers"]),
  cloudflareMcpUrl: z.string().optional(),
};

export const AGENTIC_CANVAS_OS_DOCS_INPUT = {
  token: z.string().optional(),
  query: z.string().optional(),
  includeContent: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
};

export const AUTHOR_DIAGRAM_INPUT = {
  mode: z.enum(["replace", "merge", "patch"]).default("replace"),
  format: z.enum(["flow", "mermaid", "structured"]).default("structured"),
  title: z.string().max(160).optional(),
  workspacePath: z.string().max(260).optional(),
  markdown: z.string().max(131072).optional(),
  mermaid: z.string().max(65536).optional(),
  nodes: z
    .array(
      z.object({
        id: z.string().min(1).max(96),
        label: z.string().max(200).optional(),
        type: z.string().max(64).optional(),
        shape: z.string().max(48).optional(),
        subgraphId: z.string().max(96).optional(),
        x: z.number().min(-10000).max(10000).optional(),
        y: z.number().min(-10000).max(10000).optional(),
      }),
    )
    .max(128)
    .optional(),
  edges: z
    .array(
      z.object({
        id: z.string().max(128).optional(),
        source: z.string().min(1).max(96),
        target: z.string().min(1).max(96),
        label: z.string().max(160).optional(),
        type: z.string().max(64).optional(),
      }),
    )
    .max(256)
    .optional(),
  subgraphs: z
    .array(
      z.object({
        id: z.string().min(1).max(96),
        label: z.string().max(160).optional(),
        parentId: z.string().max(96).optional(),
        nodeIds: z.array(z.string().min(1).max(96)).max(128).optional(),
      }),
    )
    .max(32)
    .optional(),
  removeNodeIds: z.array(z.string().min(1).max(96)).max(128).optional(),
  removeEdgeIds: z.array(z.string().min(1).max(128)).max(256).optional(),
  applyToCanvas: z.boolean().default(true).optional(),
};

export const AUTHOR_DIAGRAM_OUTPUT = {
  ok: z.boolean(),
  status: z.enum(["applied", "compiled", "failed"]),
  mode: z.enum(["replace", "merge", "patch"]),
  format: z.enum(["flow", "mermaid", "structured"]),
  workspacePath: z.string().nullable().optional(),
  applied: z.boolean().optional(),
  markdown: z.string(),
  mermaid: z.string().nullable().optional(),
  summary: z.object({
    nodeCount: z.number(),
    edgeCount: z.number(),
    subgraphCount: z.number(),
  }),
  error: z.string().optional(),
};

const STAGE_OUTPUT_ENVELOPE = {
  status: z.string().optional(),
  ok: z.boolean().optional(),
  gateId: z.string().optional(),
  paidProviderCalls: z.number().optional(),
  runManifestStateChanged: z.boolean().optional(),
  note: z.string().optional(),
  error: z.record(z.string(), z.unknown()).optional(),
} as const;

export const VIDEO_REMIX_RUN_OUTPUT = {
  contractVersion: z.string().optional(),
  runId: z.string().optional(),
  state: z.string().optional(),
  mode: z.string().optional(),
  approvalGates: z.array(z.record(z.string(), z.unknown())).optional(),
  stages: z.array(z.record(z.string(), z.unknown())).optional(),
  evidencePack: z.record(z.string(), z.unknown()).optional(),
  storyboard: z.record(z.string(), z.unknown()).optional(),
  render: z.record(z.string(), z.unknown()).optional(),
  commerce: z.record(z.string(), z.unknown()).optional(),
  failureHandling: z.record(z.string(), z.unknown()).optional(),
  budgetMeters: z.record(z.string(), z.unknown()).optional(),
  demoPack: z.record(z.string(), z.unknown()).nullable().optional(),
  validation: z.record(z.string(), z.unknown()).optional(),
  persistence: z.record(z.string(), z.unknown()).optional(),
  stageTransitions: z.array(z.record(z.string(), z.unknown())).optional(),
};

export const RESEARCH_OUTPUT = {
  ...STAGE_OUTPUT_ENVELOPE,
  evidencePack: z
    .object({
      sources: z.array(z.record(z.string(), z.unknown())).optional(),
      citations: z.array(z.record(z.string(), z.unknown())).optional(),
      summary: z.string().optional(),
    })
    .passthrough()
    .optional(),
};

export const STORYBOARD_OUTPUT = {
  ...STAGE_OUTPUT_ENVELOPE,
  canvasDocumentMarkdown: z.string().optional(),
  flow: z
    .object({
      nodes: z.array(z.record(z.string(), z.unknown())).optional(),
      edges: z.array(z.record(z.string(), z.unknown())).optional(),
    })
    .passthrough()
    .optional(),
};

export const RENDER_OUTPUT = {
  ...STAGE_OUTPUT_ENVELOPE,
  assets: z.array(z.record(z.string(), z.unknown())).optional(),
};

export const PUBLISH_OUTPUT = {
  ...STAGE_OUTPUT_ENVELOPE,
  publishedUrls: z.array(z.string()).optional(),
};

export const CHECKOUT_OUTPUT = {
  ...STAGE_OUTPUT_ENVELOPE,
  sessionId: z.string().optional(),
  payoutSettled: z.boolean().optional(),
};

export const OS_STATUS_OUTPUT = {
  ok: z.boolean().optional(),
  view: z.string().optional(),
  entries: z.array(z.record(z.string(), z.unknown())).optional(),
  truncated: z.boolean().optional(),
  unavailableSources: z.array(z.record(z.string(), z.unknown())).optional(),
  unreachableCatalogs: z.array(z.string()).optional(),
  totalsByHarness: z.record(z.string(), z.object({ estimated_cost_usd: z.number() }).passthrough()).optional(),
  validationFailures: z.array(z.record(z.string(), z.unknown())).optional(),
  costEmissionGaps: z.array(z.record(z.string(), z.unknown())).optional(),
  gates: z.array(z.record(z.string(), z.unknown())).optional(),
  approvalTokenTtlMs: z.number().optional(),
  breakers: z.array(z.record(z.string(), z.unknown())).optional(),
  cost_log: z.record(z.string(), z.unknown()).optional(),
  errorCode: z.string().optional(),
  message: z.string().optional(),
};

export const AGENTIC_CANVAS_OS_DOCS_OUTPUT = {
  ok: z.boolean().optional(),
  docsRoot: z.string().optional(),
  sourceRootUrl: z.string().optional(),
  absoluteDocsRoot: z.string().optional(),
  token: z.string().optional(),
  invocation: z.record(z.string(), z.unknown()).nullable().optional(),
  catalog: z.array(z.record(z.string(), z.unknown())).optional(),
  counts: z.record(z.string(), z.unknown()).optional(),
  truncated: z.boolean().optional(),
  error: z.record(z.string(), z.unknown()).optional(),
};

export const AGENT_RUNTIME_INPUT = {
  agentDefinitionId: z.string().optional(),
  invocation: z.string().optional(),
  brief: z.string().min(1).max(20_000).optional(),
  inputPath: z.string().min(1).max(512).optional(),
  outputDir: z.string().min(1).max(512).optional(),
  mode: z.enum(["dry-run", "live"]).default("dry-run"),
  runId: z.string().min(1).max(128).optional(),
  providerMode: z.enum(["workers-ai", "byteplus-modelark", "mock"]).optional(),
  approvals: APPROVALS_INPUT,
  context: z.record(z.string(), z.unknown()).optional(),
};

export const AGENT_RUNTIME_OUTPUT = {
  contractVersion: z.string().optional(),
  runId: z.string().optional(),
  agentDefinitionId: z.string().optional(),
  invocation: z.string().optional(),
  mode: z.enum(["dry-run", "live"]).optional(),
  status: z.enum(["planned", "approval_required", "ready", "completed", "blocked"]),
  plan: z.record(z.string(), z.unknown()).optional(),
  budgetMeters: z.record(z.string(), z.unknown()).optional(),
  modelRuntime: z.record(z.string(), z.unknown()).optional(),
  result: z.record(z.string(), z.unknown()).optional(),
  error: z.record(z.string(), z.unknown()).optional(),
};
