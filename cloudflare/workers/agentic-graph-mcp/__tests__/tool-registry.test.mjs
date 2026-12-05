import { pinnedAgentDocsFetch } from "../../../../mcp/__tests__/fixtures/native-agent-docs.mjs";
import packageJson from "../../../../package.json" with { type: "json" };
import { readAgenticOsSourcePin } from "../../../../contracts/agentic-os-package-pin.mjs";
// Unit tests for the agentic-graph control-plane McpAgent tool registry
// (agentic-graph-acos-mcp-connector spec, task 1.1).
//
// These tests validate the structural guarantees needed for tasks beyond
// task 1.1 to build on:
//
//   - Property 26 / R14.4: every listed tool exposes both its inputSchema
//     and its outputSchema.
//   - Property 1 / R14.6 (narrow boundary slice): a remote invocation of an
//     approval-gated stage tool before approval returns "approval_required",
//     leaves Run_Manifest state unchanged, and records zero paid-provider
//     calls.
//
// Full property-based coverage of Properties 1 and 26 lives in spec task 9.1
// (fast-check). These tests are example-based smoke checks for task 1.1.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_MODEL_RUNTIME_SCHEMA,
  createRunningAgentAdapterRegistry,
} from "../../../../contracts/agent-model-runtime.js";

import {
  buildAgenticGraphMcpToolDefinitions,
  collectApprovedGateIds,
  executeAgenticGraphMcpTool,
  executeAgenticGraphMcpToolAsync,
  AGENT_RUNTIME_TOOL_NAME,
  AUTHOR_DIAGRAM_TOOL_NAME,
  AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME,
  AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME,
  AGENTIC_OS_MCP_STAGE_GATES,
  AGENTIC_OS_MCP_STAGE_TOOL_NAMES,
  AGENTIC_OS_OS_STATUS_TOOL_NAME,
  RUN_NOTE_TOOL_NAME,
} from "../tool-registry.mjs";

test("tool surface lists the agent runtime, author_diagram, Director, stage tools, run note, OS status, and docs", () => {
  const definitions = buildAgenticGraphMcpToolDefinitions();
  const names = definitions.map((tool) => tool.name);
  assert.ok(names.includes(AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME));
  assert.ok(names.includes(AGENT_RUNTIME_TOOL_NAME));
  assert.ok(names.includes(AUTHOR_DIAGRAM_TOOL_NAME));
  for (const stageName of Object.values(AGENTIC_OS_MCP_STAGE_TOOL_NAMES)) {
    assert.ok(names.includes(stageName), `missing stage tool: ${stageName}`);
  }
  assert.ok(names.includes(AGENTIC_OS_OS_STATUS_TOOL_NAME));
  assert.ok(names.includes(RUN_NOTE_TOOL_NAME));
  assert.ok(names.includes(AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME));
  assert.equal(definitions.length, 13);
});

test("Property 26 / R14.4: every listed tool exposes a non-empty input schema AND output schema", () => {
  const definitions = buildAgenticGraphMcpToolDefinitions();

  // The listing surface must cover the Director plus all five stage tools.
  const expectedNames = [
    AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME,
    AGENT_RUNTIME_TOOL_NAME,
    ...Object.values(AGENTIC_OS_MCP_STAGE_TOOL_NAMES),
    RUN_NOTE_TOOL_NAME,
    AGENTIC_OS_OS_STATUS_TOOL_NAME,
    AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME,
    'commerce.flight.discover',
    'commerce.experience.discover',
  ];
  const listedNames = definitions.map((tool) => tool.name);
  for (const expected of expectedNames) {
    assert.ok(
      listedNames.includes(expected),
      `tool surface is missing ${expected}`,
    );
  }

  const hasNonEmptyProperties = (schema, label) => {
    assert.ok(schema, `${label} is missing`);
    assert.equal(schema.type, "object", `${label} must be an object schema`);
    assert.equal(
      typeof schema.properties,
      "object",
      `${label} must declare properties`,
    );
    assert.ok(
      Object.keys(schema.properties).length > 0,
      `${label} must be non-empty`,
    );
  };

  for (const tool of definitions) {
    assert.equal(typeof tool.name, "string");
    // R14.4: each listed tool includes its input schema AND its output schema.
    hasNonEmptyProperties(tool.inputSchema, `${tool.name} inputSchema`);
    hasNonEmptyProperties(tool.outputSchema, `${tool.name} outputSchema`);
  }
});

test("generic agent runtime compiles each registered invocation through one zero-spend tool", () => {
  for (const invocation of ["/investment-research-agent", "/sme-care-agent", "/video-agent"]) {
    const result = executeAgenticGraphMcpTool(AGENT_RUNTIME_TOOL_NAME, {
      invocation,
      brief: "Compile a deterministic dry-run plan.",
      mode: "dry-run",
      runId: `proof-${invocation.slice(1)}`,
    });
    assert.equal(result.ok, true);
    assert.equal(result.structuredContent.status, "planned");
    assert.equal(result.structuredContent.budgetMeters.paidProviderCalls, 0);
  }
});

test("approved SME Care execution prepares a model packet and dispatches through its exact registered adapter", async () => {
  let adapterCalls = 0;
  const result = await executeAgenticGraphMcpToolAsync(
    AGENT_RUNTIME_TOOL_NAME,
    {
      invocation: "/sme-care-agent",
      brief: "Assess the protection gap.",
      mode: "live",
      runId: "registered-adapter-proof",
      approvals: ["paid-model-call"],
    },
    {
      agentModelResolver: async () => ({
        status: "ready",
        packet: {
          schemaVersion: AGENT_MODEL_RUNTIME_SCHEMA,
          provider: { id: "cloudflare-workers-ai", revision: "test/v1", adapterId: "cloudflare-workers-ai" },
          model: { id: "operator-selected-model", features: ["text"] },
          transport: { id: "test-binding", delivery: "complete", connection: "per-run" },
        },
      }),
      runningAgentAdapters: createRunningAgentAdapterRegistry([
        {
          id: "cloudflare-workers-ai",
          execute: async ({ preparedAgent }) => {
            adapterCalls += 1;
            assert.equal(preparedAgent.id, "agent.sme-care");
            assert.equal(preparedAgent.modelRuntime.model.id, "operator-selected-model");
            return { text: "review-ready result" };
          },
        },
      ]),
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.structuredContent.status, "completed");
  assert.equal(result.structuredContent.result.text, "review-ready result");
  assert.equal(adapterCalls, 1);
});

test("collectApprovedGateIds normalizes string and object entries", () => {
  const approved = collectApprovedGateIds([
    "paid-model-call",
    { gateId: "render-action", token: "tok-render", approvalState: "approved" },
    { gateId: "payment-action", approvalState: "rejected", token: "tok-payment" },
    { gateId: "cloud-deploy" },
    "  ",
    null,
  ]);
  assert.deepEqual(
    [...approved].sort(),
    ["cloud-deploy", "paid-model-call", "render-action"].sort(),
  );
});

for (const [stageName, gateId] of Object.entries(AGENTIC_OS_MCP_STAGE_GATES)) {
  test(`Property 1: ${stageName} pre-approval invocation returns approval_required and records 0 paid calls`, () => {
    const result = executeAgenticGraphMcpTool(stageName, { approvals: [] });
    assert.equal(result.ok, false);
    const envelope = result.structuredContent;
    assert.ok(envelope, "structuredContent must be present");
    assert.equal(envelope.status, "approval_required");
    assert.equal(envelope.gateId, gateId);
    assert.equal(envelope.paidProviderCalls, 0);
    assert.equal(envelope.runManifestStateChanged, false);
    assert.equal(envelope.error?.code, "approval_required");
  });
}

test("Property 1 boundary: an approved stage call passes the McpAgent boundary without a paid call", () => {
  const result = executeAgenticGraphMcpTool(
    AGENTIC_OS_MCP_STAGE_TOOL_NAMES.research,
    { approvals: ["paid-model-call"], referenceUrl: "https://example.com/clip" },
  );
  assert.equal(result.ok, true);
  assert.equal(result.structuredContent?.status, "deferred_to_director");
  assert.equal(result.structuredContent?.paidProviderCalls, 0);
  assert.equal(result.structuredContent?.runManifestStateChanged, false);
});

test("Director tool runs the existing video-remix runtime end-to-end (dry-run)", () => {
  const result = executeAgenticGraphMcpTool(AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME, {
    referenceUrl: "https://example.com/reference.mp4",
    brief: "Remix the reference clip with three shots highlighting the hero.",
    mode: "dry-run",
    shotCount: 3,
  });
  assert.equal(result.ok, true);
  const payload = result.structuredContent;
  assert.equal(payload.mode, "dry-run");
  assert.ok(Array.isArray(payload.approvalGates));
  assert.ok(payload.approvalGates.length >= 5);
  assert.equal(payload.budgetMeters.estimatedCostUsd, 0);
});

test("OS status tool is cataloged remotely and returns zero-cost read views", () => {
  const result = executeAgenticGraphMcpTool(AGENTIC_OS_OS_STATUS_TOOL_NAME, { view: "process_list" });

  assert.equal(result.ok, true);
  assert.equal(result.structuredContent?.ok, true);
  assert.ok(Array.isArray(result.structuredContent?.unavailableSources));
  assert.equal(result.structuredContent?.cost_log?.estimated_cost_usd, 0);
  assert.equal(result.structuredContent?.cost_log?.model, "none");
});

test("OS status Cloudflare capabilities view self-lists the OS tool", () => {
  const result = executeAgenticGraphMcpTool(AGENTIC_OS_OS_STATUS_TOOL_NAME, { view: "capabilities" });
  const ids = new Set(result.structuredContent?.entries?.map((entry) => entry.toolId));

  assert.equal(result.ok, true);
  assert.ok(ids.has(AGENTIC_OS_OS_STATUS_TOOL_NAME));
});

test("Agentic Canvas OS docs invocation is cataloged remotely as read-only", () => {
  const definitions = buildAgenticGraphMcpToolDefinitions();
  const descriptor = definitions.find((tool) => tool.name === AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME);

  assert.ok(descriptor, "docs invocation descriptor must exist");
  assert.equal(descriptor.annotations.readOnlyHint, true);
  assert.equal(descriptor.inputSchema.properties.token.type, "string");
});

test("Agentic Canvas OS docs invocation resolves prefixed tokens remotely", async () => {
  const sourceRevision = readAgenticOsSourcePin(packageJson).revision;
  const requestedUrls = [];
  const fetchImpl = pinnedAgentDocsFetch(requestedUrls);
  const result = await executeAgenticGraphMcpToolAsync(
    AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME,
    { token: "/query" },
    { fetchImpl },
  );

  assert.equal(result.ok, true);
  assert.equal(result.structuredContent?.sourceRevision, sourceRevision);
  assert.equal(result.structuredContent?.invocation?.token, "/query");
  assert.equal(result.structuredContent?.invocation?.sourcePath, "DICTIONARY-COMMAND.md#/query");
  assert.equal(requestedUrls.length, 6);
  assert.ok(requestedUrls.every(url => url.startsWith(`https://raw.githubusercontent.com/huijoohwee/agentic-os/${sourceRevision}/`)));
  assert.ok(requestedUrls.includes(`https://raw.githubusercontent.com/huijoohwee/agentic-os/${sourceRevision}/catalog/dictionaries/DICTIONARY-COMMAND.md`));

});

test("Director tool: live mode without approvals halts with zero paid calls (Property 2 / R2.3 sanity check)", () => {
  const result = executeAgenticGraphMcpTool(AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME, {
    referenceUrl: "https://example.com/reference.mp4",
    brief: "Live mode without any approval tokens.",
    mode: "live",
    approvals: [],
  });
  const payload = result.structuredContent;
  assert.equal(payload.state, "blocked");
  assert.equal(payload.budgetMeters.estimatedCostUsd, 0);
  assert.ok(Array.isArray(payload.approvalGates));
  assert.ok(payload.approvalGates.length >= 5);
});

test("unknown tool name yields an unknown_tool envelope", () => {
  const result = executeAgenticGraphMcpTool("agentic-graph.unknown.tool", {});
  assert.equal(result.ok, false);
  assert.equal(result.structuredContent?.status, "unknown_tool");
});

test("approved storyboard stage emits real canvasDocumentMarkdown and flow without mutating Run_Manifest", () => {
  const result = executeAgenticGraphMcpTool(
    AGENTIC_OS_MCP_STAGE_TOOL_NAMES.storyboard,
    {
      brief: "Hero launch sequence",
      evidencePack: { sources: [{ sourceId: "s1", url: "https://airvio.co/agentic-graph" }] },
      shotCount: 3,
      approvals: ["paid-model-call"],
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.structuredContent?.status, "completed");
  assert.equal(result.structuredContent?.runManifestStateChanged, false);
  assert.match(String(result.structuredContent?.canvasDocumentMarkdown || ""), /agentic-os-computing-flow\/v1/);
  assert.equal(result.structuredContent?.flow?.nodes?.length, 3);
  assert.equal(result.structuredContent?.flow?.edges?.length, 2);
});

test("author_diagram and superagent.run diagram-architect / inputPath reconciliation work remotely", () => {
  const authored = executeAgenticGraphMcpTool(AUTHOR_DIAGRAM_TOOL_NAME, {
    mode: "replace",
    format: "structured",
    title: "Service Flow",
    nodes: [
      { id: "gateway", label: "API Gateway" },
      { id: "worker", label: "Worker Runtime" },
    ],
    edges: [{ source: "gateway", target: "worker", label: "RPC" }],
  });
  assert.equal(authored.ok, true);
  assert.equal(authored.structuredContent?.summary?.nodeCount, 2);
  assert.match(String(authored.structuredContent?.markdown || ""), /flow:/);

  const superagent = executeAgenticGraphMcpTool(AGENT_RUNTIME_TOOL_NAME, {
    invocation: "/diagram-architect-agent",
    inputPath: "docs/architecture-brief.md",
    mode: "dry-run",
  });
  assert.equal(superagent.ok, true);
  assert.equal(superagent.structuredContent?.agentDefinitionId, "agent.diagram-architect");
  assert.match(String(superagent.structuredContent?.result?.canvasDocumentMarkdown || ""), /flow:/);
});
