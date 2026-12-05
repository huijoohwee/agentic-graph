import { VIDEO_WORKFLOW_INPUT_SCHEMA } from "../../../mcp/video-remix-runtime.js";

export const AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME = "agentic-graph.video_remix.run";

export const AGENTIC_OS_MCP_STAGE_TOOL_NAMES = Object.freeze({
  research: "agentic-graph.video_remix.research",
  storyboard: "agentic-graph.video_remix.storyboard",
  render: "agentic-graph.video_remix.render",
  publish: "agentic-graph.video_remix.publish",
  checkout: "agentic-graph.video_remix.checkout",
});

const APPROVAL_TOKEN_SCHEMA = Object.freeze({
  oneOf: [
    { type: "string", description: "Verified Approval_Token gate id." },
    {
      type: "object",
      additionalProperties: true,
      required: ["gateId"],
      properties: {
        gateId: { type: "string" },
        token: { type: "string" },
        approvalState: {
          type: "string",
          enum: ["approved", "rejected", "pending"],
        },
      },
    },
  ],
});

const APPROVALS_ARRAY_SCHEMA = Object.freeze({
  type: "array",
  items: APPROVAL_TOKEN_SCHEMA,
  description:
    "Approval_Token entries (issued by the HITL Gate Service). A stage tool invoked without its matching, unconsumed token is withheld at the McpAgent boundary (Property 1 / R14.6).",
});

const SOURCE_CARD_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["sourceId", "url"],
  properties: {
    sourceId: { type: "string" },
    url: { type: "string", format: "uri" },
    platform: { type: "string" },
    title: { type: "string" },
    evidenceLevel: { type: "string", enum: ["A", "B", "C"] },
    captureTime: { type: "string" },
    observedFields: { type: "array", items: { type: "string" } },
  },
});

const VIDEO_REMIX_RUN_INPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["referenceUrl", "brief"],
  properties: {
    referenceUrl: { type: "string", format: "uri", description: "Absolute reference video URL (R2.1)." },
    brief: { type: "string", minLength: 1, maxLength: 5000, description: "Creative brief (R2.1)." },
    mode: { type: "string", enum: ["live", "dry-run"], default: "dry-run", description: "Run mode (R2.1, R2.6)." },
    budgetUsd: { type: "number", minimum: 0.01, maximum: 100000.0, description: "Budget cap in USD; range follows R2.1." },
    approvals: APPROVALS_ARRAY_SCHEMA,
    shotCount: { type: "number", minimum: 1, maximum: 500 },
    sourceCards: { type: "array", items: SOURCE_CARD_SCHEMA },
    runId: { type: "string" },
    failOnceTool: { type: "string" },
    maxIterations: { type: "number", minimum: 1, maximum: 100 },
    workflow: VIDEO_WORKFLOW_INPUT_SCHEMA,
    frontendUrl: { type: "string", format: "uri" },
    backendHealthUrl: { type: "string", format: "uri" },
  },
});

const VIDEO_REMIX_RUN_OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: [
    "contractVersion",
    "runId",
    "state",
    "mode",
    "approvalGates",
    "evidencePack",
    "storyboard",
    "budgetMeters",
    "validation",
  ],
  properties: {
    contractVersion: { type: "string" },
    runId: { type: "string" },
    state: { type: "string" },
    mode: { type: "string" },
    approvalGates: { type: "array", items: { type: "object", additionalProperties: true } },
    stages: { type: "array", items: { type: "object", additionalProperties: true } },
    evidencePack: { type: "object", additionalProperties: true },
    storyboard: { type: "object", additionalProperties: true },
    render: { type: "object", additionalProperties: true },
    commerce: { type: "object", additionalProperties: true },
    failureHandling: { type: "object", additionalProperties: true },
    budgetMeters: { type: "object", additionalProperties: true },
    demoPack: { type: ["object", "null"], additionalProperties: true },
    validation: { type: "object", additionalProperties: true },
    stageTransitions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: true,
        required: ["runId", "fromStage", "toStage", "utcTimestamp", "outcomeStatus"],
        properties: {
          runId: { type: ["string", "null"] },
          fromStage: { type: ["string", "null"] },
          toStage: { type: ["string", "null"] },
          utcTimestamp: { type: "string", format: "date-time" },
          outcomeStatus: { type: "string" },
        },
      },
    },
  },
});

const RESEARCH_INPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["referenceUrl"],
  properties: {
    referenceUrl: { type: "string", format: "uri" },
    query: { type: "string" },
    maxResults: { type: "number", minimum: 1, maximum: 10 },
    approvals: APPROVALS_ARRAY_SCHEMA,
    runId: { type: "string" },
  },
});

const RESEARCH_OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["status", "evidencePack"],
  properties: {
    status: { type: "string" },
    gateId: { type: "string" },
    paidProviderCalls: { type: "number" },
    evidencePack: {
      type: "object",
      additionalProperties: true,
      properties: {
        sources: { type: "array", items: SOURCE_CARD_SCHEMA },
        citations: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: true,
            properties: {
              sourceId: { type: "string" },
              url: { type: "string", format: "uri" },
            },
          },
        },
        summary: { type: "string" },
      },
    },
  },
});

const STORYBOARD_INPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["brief", "evidencePack"],
  properties: {
    brief: { type: "string", minLength: 1, maxLength: 5000 },
    evidencePack: { type: "object", additionalProperties: true },
    shotCount: { type: "number", minimum: 1, maximum: 500 },
    approvals: APPROVALS_ARRAY_SCHEMA,
    runId: { type: "string" },
  },
});

const STORYBOARD_OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["status", "canvasDocumentMarkdown", "flow"],
  properties: {
    status: { type: "string" },
    gateId: { type: "string" },
    paidProviderCalls: { type: "number" },
    canvasDocumentMarkdown: { type: "string" },
    flow: {
      type: "object",
      additionalProperties: true,
      required: ["nodes", "edges"],
      properties: {
        nodes: { type: "array", items: { type: "object", additionalProperties: true } },
        edges: { type: "array", items: { type: "object", additionalProperties: true } },
      },
    },
  },
});

const RENDER_INPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["shots"],
  properties: {
    shots: {
      type: "array",
      minItems: 1,
      maxItems: 500,
      items: {
        type: "object",
        additionalProperties: true,
        required: ["shotId"],
        properties: {
          shotId: { type: "string" },
          prompt: { type: "string" },
          durationS: { type: "number", minimum: 1, maximum: 120 },
        },
      },
    },
    renderGateToken: { type: "string" },
    approvals: APPROVALS_ARRAY_SCHEMA,
    runId: { type: "string" },
  },
});

const RENDER_OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["status", "assets"],
  properties: {
    status: { type: "string" },
    gateId: { type: "string" },
    paidProviderCalls: { type: "number" },
    assets: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: true,
        required: ["shotId", "assetUrl", "ledgerEventId"],
        properties: {
          shotId: { type: "string" },
          assetUrl: { type: "string", format: "uri" },
          ledgerEventId: { type: "string" },
          costCents: { type: "number", minimum: 0 },
        },
      },
    },
  },
});

const PUBLISH_INPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["assets"],
  properties: {
    assets: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: true,
        required: ["assetUrl"],
        properties: {
          shotId: { type: "string" },
          assetUrl: { type: "string", format: "uri" },
        },
      },
    },
    approvals: APPROVALS_ARRAY_SCHEMA,
    runId: { type: "string" },
  },
});

const PUBLISH_OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["status", "publishedUrls"],
  properties: {
    status: { type: "string" },
    gateId: { type: "string" },
    paidProviderCalls: { type: "number" },
    publishedUrls: {
      type: "array",
      items: { type: "string", format: "uri" },
    },
  },
});

const CHECKOUT_INPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["assetUrl", "priceId"],
  properties: {
    assetUrl: { type: "string", format: "uri" },
    priceId: { type: "string", minLength: 1 },
    paymentGateToken: { type: "string" },
    approvals: APPROVALS_ARRAY_SCHEMA,
    runId: { type: "string" },
  },
});

const CHECKOUT_OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: true,
  required: ["status", "sessionId"],
  properties: {
    status: { type: "string" },
    gateId: { type: "string" },
    paidProviderCalls: { type: "number" },
    sessionId: { type: "string" },
    payoutSettled: { type: "boolean" },
  },
});

export const STAGE_TOOL_DEFINITIONS = Object.freeze([
  {
    name: AGENTIC_OS_MCP_STAGE_TOOL_NAMES.research,
    title: "agentic-graph Video Remix - Research Stage",
    description:
      "Run the Research_Harness over Exa via Cloudflare AI Gateway. Gated by `paid-model-call`; without a verified Approval_Token the McpAgent withholds execution and returns approval_required.",
    inputSchema: RESEARCH_INPUT_SCHEMA,
    outputSchema: RESEARCH_OUTPUT_SCHEMA,
  },
  {
    name: AGENTIC_OS_MCP_STAGE_TOOL_NAMES.storyboard,
    title: "agentic-graph Video Remix - Storyboard Stage",
    description:
      "Run the Storyboard_Harness, emitting an agentic-os-computing-flow/v1 canvas document. Gated by `paid-model-call`.",
    inputSchema: STORYBOARD_INPUT_SCHEMA,
    outputSchema: STORYBOARD_OUTPUT_SCHEMA,
  },
  {
    name: AGENTIC_OS_MCP_STAGE_TOOL_NAMES.render,
    title: "agentic-graph Video Remix - Render Stage",
    description:
      "Dispatch per-shot media generation via the Strytree external video provider queue. Gated by `render-action`.",
    inputSchema: RENDER_INPUT_SCHEMA,
    outputSchema: RENDER_OUTPUT_SCHEMA,
  },
  {
    name: AGENTIC_OS_MCP_STAGE_TOOL_NAMES.publish,
    title: "agentic-graph Video Remix - Publish Stage",
    description:
      "Publish rendered assets behind the consumer surface. Gated by `cloud-deploy`.",
    inputSchema: PUBLISH_INPUT_SCHEMA,
    outputSchema: PUBLISH_OUTPUT_SCHEMA,
  },
  {
    name: AGENTIC_OS_MCP_STAGE_TOOL_NAMES.checkout,
    title: "agentic-graph Video Remix - Checkout Stage",
    description:
      "Create the Stripe checkout session and settle payout. Gated by `payment-action`.",
    inputSchema: CHECKOUT_INPUT_SCHEMA,
    outputSchema: CHECKOUT_OUTPUT_SCHEMA,
  },
]);

export const DIRECTOR_TOOL_DEFINITION = Object.freeze({
  name: AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME,
  title: "agentic-graph Video Remix - Director Run",
  description:
    "Reference URL + brief + budget -> approval-gated research/storyboard/render/publish/checkout pipeline returning a Run_Manifest. Reuses `mcp/video-remix-runtime.js`.",
  inputSchema: VIDEO_REMIX_RUN_INPUT_SCHEMA,
  outputSchema: VIDEO_REMIX_RUN_OUTPUT_SCHEMA,
});
