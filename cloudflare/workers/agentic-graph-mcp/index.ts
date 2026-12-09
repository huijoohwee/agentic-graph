import { McpAgent } from "agents/mcp";
import { createGraphHostRelayClass, routeGraphHostRelay } from "../../../mcp/agent-graph/host-transport.mjs";
import { timingSafeTokenMatch } from "./agent-runtime-http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import { createZeroCostR2Binding } from "../../shared/r2-cost-gate.mjs";
import {
  buildAgenticGraphMcpToolDefinitions,
  AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME,
  AGENT_RUNTIME_TOOL_NAME,
  AUTHOR_DIAGRAM_TOOL_NAME,
  AGENTIC_OS_MCP_CONTRACT_VERSION,
  AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME,
  AGENTIC_OS_OS_STATUS_TOOL_NAME,
  RUN_NOTE_TOOL_NAME,
} from "./tool-registry.mjs";
import { RUN_NOTE_INPUT, RUN_NOTE_OUTPUT } from "./run-note-tool-schema";
import {
  AGENTIC_CANVAS_OS_DOCS_INPUT,
  AGENTIC_CANVAS_OS_DOCS_OUTPUT,
  AGENT_RUNTIME_INPUT,
  AGENT_RUNTIME_OUTPUT,
  AUTHOR_DIAGRAM_INPUT,
  AUTHOR_DIAGRAM_OUTPUT,
  CHECKOUT_INPUT,
  CHECKOUT_OUTPUT,
  OS_STATUS_INPUT,
  OS_STATUS_OUTPUT,
  PUBLISH_INPUT,
  PUBLISH_OUTPUT,
  RENDER_INPUT,
  RENDER_OUTPUT,
  RESEARCH_INPUT,
  RESEARCH_OUTPUT,
  STORYBOARD_INPUT,
  STORYBOARD_OUTPUT,
  VIDEO_REMIX_RUN_INPUT,
  VIDEO_REMIX_RUN_OUTPUT,
} from "./mcp-zod-schemas";
import { listAgentDefinitions } from "../../../contracts/agent-runtime.schema.js";
import {
  AGENTS_PATH,
  AGENT_RUNS_PATH,
  authorizeRuntimeRequest,
  handleAgentRun,
  handleRunsRead,
  runtimeJsonResponse,
} from "./agent-runtime-http";
import { createWorkersAiRunningAgentRuntime } from "./agent-runtime-adapter";
import { hasWorkersAiModelRuntimeConfiguration } from "./agent-runtime-model-resolver.mjs";
import { handleTravelCommerceServiceRoute } from "./travel-commerce-router.mjs";
import { handleTravelCommerceOfferIngress } from "./travel-commerce-ingress.mjs";
import { commerceDiscoveryHttpRoute, dispatchCommerceDiscoveryMcp, executeCommerceDiscoveryTool } from "./commerce-discovery-provider";
import { isCommerceDiscoveryTool, registerCommerceDiscoveryTools } from "./commerce-discovery-tools";
import {
  defaultPersistenceDiagnosticEmitter,
  defaultStageTransitionDiagnosticEmitter,
  dispatchAgenticGraphMcpToolCall,
  RUN_MANIFEST_PERSISTENCE_DEADLINE_MS,
  RUN_NOTE_EXECUTION_META_KEY,
  RunManifestStore as DurableControlPlaneStore,
} from "./run-manifest-store.mjs";
import { resolveStageClients, createLiveArgsResolver } from "../../../mcp/video-remix/live-clients.js";

export interface AgenticGraphMcpEnv extends Env {
  AGENTIC_OS_AGENT_MODEL_ID?: string;
  EXA_API_KEY?: string;
  EXA_MCP_ENDPOINT?: string;
  AI_GATEWAY_CHAT_URL?: string;
  AI_GATEWAY_VIDEO_URL?: string;
  AI_GATEWAY_TOKEN?: string;
  BYTEPLUS_API_KEY?: string;
  BYTEPLUS_CHAT_MODEL?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  RENDER_PROVIDER?: string;
  STRYTREE_RENDER_URL?: string;
  STRYTREE_API_KEY?: string;
  AGENTIC_OS_PAYMENT_URL?: string;
  AGENTIC_OS_PAYMENT_API_KEY?: string;
  AGENTIC_OS_MEDIA_BUCKET?: string;
  AGENTIC_OS_MEDIA_R2?: R2Bucket;
  emitPersistenceDiagnostic?: (diagnostic: object) => void;
  emitStageTransitionDiagnostic?: (diagnostic: object) => void;
}

export class RunManifestStore extends createGraphHostRelayClass(DurableControlPlaneStore, timingSafeTokenMatch) {}

const MCP_PATH = "/agentic-os/control-plane/mcp";
const RUNS_PATH_PREFIX = `${MCP_PATH}/runs/`;

type ToolHandlerArgs = Record<string, unknown>;
type ToolCallExtra = {
  _meta?: Record<string, unknown>;
  requestInfo?: { headers?: Record<string, string | string[] | undefined> };
};

type ToolCallResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

async function dispatchToolCall(
  toolName: string,
  args: ToolHandlerArgs,
  env: AgenticGraphMcpEnv,
  extra?: ToolCallExtra,
): Promise<ToolCallResult> {
  if (isCommerceDiscoveryTool(toolName)) {
    return executeCommerceDiscoveryTool(toolName, args ?? {}, env);
  }
  const headers = extra?.requestInfo?.headers ?? {};
  const idempotencyValue = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "idempotency-key",
  )?.[1];
  const idempotencyHeader = Array.isArray(idempotencyValue)
    ? idempotencyValue[0]
    : idempotencyValue;
  const executionMetadata = extra?._meta?.[RUN_NOTE_EXECUTION_META_KEY];
  const liveClients = resolveStageClients({
    AGENTIC_OS_LIVE_CLIENTS: env?.AGENTIC_OS_LIVE_CLIENTS,
    EXA_API_KEY: env?.EXA_API_KEY,
    EXA_MCP_ENDPOINT: env?.EXA_MCP_ENDPOINT,
    AI_GATEWAY_CHAT_URL: env?.AI_GATEWAY_CHAT_URL,
    AI_GATEWAY_VIDEO_URL: env?.AI_GATEWAY_VIDEO_URL,
    AI_GATEWAY_TOKEN: env?.AI_GATEWAY_TOKEN,
    BYTEPLUS_API_KEY: env?.BYTEPLUS_API_KEY,
    BYTEPLUS_CHAT_MODEL: env?.BYTEPLUS_CHAT_MODEL,
    CLOUDFLARE_ACCOUNT_ID: env?.CLOUDFLARE_ACCOUNT_ID,
    RENDER_PROVIDER: env?.RENDER_PROVIDER,
    STRYTREE_RENDER_URL: env?.STRYTREE_RENDER_URL,
    STRYTREE_API_KEY: env?.STRYTREE_API_KEY,
    AGENTIC_OS_PAYMENT_URL: env?.AGENTIC_OS_PAYMENT_URL,
    AGENTIC_OS_PAYMENT_API_KEY: env?.AGENTIC_OS_PAYMENT_API_KEY,
    AGENTIC_OS_MEDIA_BUCKET: env?.AGENTIC_OS_MEDIA_BUCKET,
  }, {
    r2Client: createZeroCostR2Binding(env?.AGENTIC_OS_MEDIA_R2, {
      bindingName: "AGENTIC_OS_MEDIA_R2",
      resourceName: "unresolved:AGENTIC_OS_MEDIA_R2",
    }),
  });
  const agentRuntime = createWorkersAiRunningAgentRuntime(env);
  const result = await dispatchAgenticGraphMcpToolCall({
    toolName,
    args: args ?? {},
    namespace: env?.RUN_MANIFEST_STORE,
    emitStageTransitionDiagnostic:
      typeof env?.emitStageTransitionDiagnostic === "function"
        ? env.emitStageTransitionDiagnostic
        : defaultStageTransitionDiagnosticEmitter,
    emitPersistenceDiagnostic:
      typeof env?.emitPersistenceDiagnostic === "function"
        ? env.emitPersistenceDiagnostic
        : defaultPersistenceDiagnosticEmitter,
    readBackPathPrefix: RUNS_PATH_PREFIX,
    resolveLiveArgs: createLiveArgsResolver(liveClients),
    runtimeDeps: {
      clients: liveClients,
      agentModelResolver: agentRuntime.modelResolver,
      runningAgentAdapters: agentRuntime.runningAgentAdapters,
    },
    execution: executionMetadata && typeof executionMetadata === "object"
      ? executionMetadata
      : undefined,
    idempotencyHeader,
  });

  return {
    content: [{ type: "text", text: result.text }],
    structuredContent: result.structuredContent as Record<string, unknown>,
    isError: result.ok === false,
  };
}

export class AgenticGraphMcpAgent extends McpAgent<AgenticGraphMcpEnv> {
  server = new McpServer({
    name: "agentic-graph-control-plane",
    version: "0.1.0",
  });

  async init(): Promise<void> {
    const definitions = buildAgenticGraphMcpToolDefinitions();
    const env = this.env;

    const register = (
      name: string,
      inputSchema: z.ZodRawShape,
      outputSchema: z.ZodRawShape,
    ): void => {
      const def = definitions.find((entry) => entry.name === name);
      this.server.registerTool(
        name,
        {
          title: def?.title ?? name,
          description: def?.description ?? name,
          inputSchema,
          outputSchema,
          annotations: def?.annotations,
        },
        async (args: ToolHandlerArgs, extra) => dispatchToolCall(name, args, env, extra),
      );
    };

    register(AGENT_RUNTIME_TOOL_NAME, AGENT_RUNTIME_INPUT, AGENT_RUNTIME_OUTPUT);
    register(AUTHOR_DIAGRAM_TOOL_NAME, AUTHOR_DIAGRAM_INPUT, AUTHOR_DIAGRAM_OUTPUT);
    register(AGENTIC_OS_MCP_DIRECTOR_TOOL_NAME, VIDEO_REMIX_RUN_INPUT, VIDEO_REMIX_RUN_OUTPUT);
    register("agentic-graph.video_remix.research", RESEARCH_INPUT, RESEARCH_OUTPUT);
    register("agentic-graph.video_remix.storyboard", STORYBOARD_INPUT, STORYBOARD_OUTPUT);
    register("agentic-graph.video_remix.render", RENDER_INPUT, RENDER_OUTPUT);
    register("agentic-graph.video_remix.publish", PUBLISH_INPUT, PUBLISH_OUTPUT);
    register("agentic-graph.video_remix.checkout", CHECKOUT_INPUT, CHECKOUT_OUTPUT);
    register(RUN_NOTE_TOOL_NAME, RUN_NOTE_INPUT, RUN_NOTE_OUTPUT);
    register(AGENTIC_OS_OS_STATUS_TOOL_NAME, OS_STATUS_INPUT, OS_STATUS_OUTPUT);
    register(AGENTIC_CANVAS_OS_DOCS_MCP_TOOL_NAME, AGENTIC_CANVAS_OS_DOCS_INPUT, AGENTIC_CANVAS_OS_DOCS_OUTPUT);
    registerCommerceDiscoveryTools(register);
  }
}

function buildHealthBody(env: AgenticGraphMcpEnv): Record<string, unknown> {
  return {
    status: "pass",
    service: "agentic-mcp-worker",
    contractVersion: AGENTIC_OS_MCP_CONTRACT_VERSION,
    transport: "mcp/streamable-http",
    endpoint: `${(env.AGENTIC_OS_MCP_PUBLIC_BASE_URL ?? "https://airvio.co").replace(/\/+$/, "")}${MCP_PATH}`,
    tools: buildAgenticGraphMcpToolDefinitions().map((tool) => tool.name),
    runManifestPersistence: {
      bound: Boolean(env?.RUN_MANIFEST_STORE),
      readBackEndpoint: `${MCP_PATH}/runs/{id}`,
      deadlineMs: RUN_MANIFEST_PERSISTENCE_DEADLINE_MS,
    },
    agentRuntime: {
      definitions: listAgentDefinitions().map((definition) => definition.id),
      preparedDefinitions: listAgentDefinitions()
        .filter((definition) => definition.modelRequirements)
        .map((definition) => definition.id),
      dryRun: "ready",
      liveAdapter: hasWorkersAiModelRuntimeConfiguration(env) ? "configured" : "blocked_by_configuration",
      endpoint: AGENT_RUNS_PATH,
    },
  };
}

const jsonResponse = (body: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(body, null, 2), {
    status: init?.status ?? 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(init?.headers ?? {}),
    },
  });

export default {
  async fetch(
    request: Request,
    env: AgenticGraphMcpEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const relayResponse = await routeGraphHostRelay(request, env, authorizeRuntimeRequest);
    if (relayResponse) return relayResponse;

    const commerceDiscoveryHttpResponse = await commerceDiscoveryHttpRoute(request, env);
    if (commerceDiscoveryHttpResponse) return commerceDiscoveryHttpResponse;

    const travelOfferResponse = await handleTravelCommerceOfferIngress(request, env, {
      authorize: authorizeRuntimeRequest,
      route: handleTravelCommerceServiceRoute,
    });
    if (travelOfferResponse) return travelOfferResponse;

    const travelCommerceResponse = await handleTravelCommerceServiceRoute(request, env);
    if (travelCommerceResponse) return travelCommerceResponse;

    if (pathname === `${MCP_PATH}/health` || pathname === "/health") {
      return jsonResponse(buildHealthBody(env));
    }

    if (pathname === `${MCP_PATH}/tools` || pathname === "/tools") {
      return jsonResponse({
        contractVersion: AGENTIC_OS_MCP_CONTRACT_VERSION,
        tools: buildAgenticGraphMcpToolDefinitions(),
      });
    }

    if (request.method === "GET" && pathname === AGENTS_PATH) {
      return runtimeJsonResponse({
        contractVersion: "agentic-graph.agent-definition-registry/v1",
        agents: listAgentDefinitions(),
        runEndpoint: AGENT_RUNS_PATH,
      });
    }

    if (request.method === "POST" && pathname === AGENT_RUNS_PATH) {
      return handleAgentRun(request, env);
    }

    if (
      request.method === "GET" &&
      (pathname === `${MCP_PATH}/runs` || pathname.startsWith(RUNS_PATH_PREFIX))
    ) {
      const tail = pathname.slice(RUNS_PATH_PREFIX.length);
      const runId = tail ? decodeURIComponent(tail.split("/")[0] ?? "") : "";
      return handleRunsRead(request, env, runId);
    }

    if (pathname === MCP_PATH || pathname.startsWith(`${MCP_PATH}/`)) {
      const authorization = await authorizeRuntimeRequest(request, env);
      if (!authorization.ok) {
        return jsonResponse(
          { error: authorization.code, message: "Runtime authorization is required." },
          { status: authorization.status, headers: authorization.status === 401 ? { "www-authenticate": "Bearer" } : undefined },
        );
      }
      return dispatchCommerceDiscoveryMcp(request, env, (boundRequest) =>
        AgenticGraphMcpAgent.serve(MCP_PATH, { binding: "MCP_AGENT" }).fetch(boundRequest, env, ctx));
    }

    return jsonResponse(
      {
        error: "not_found",
        endpoint: MCP_PATH,
        message: `Use POST/GET ${MCP_PATH} for MCP Streamable HTTP transport.`,
      },
      { status: 404 },
    );
  },
};
