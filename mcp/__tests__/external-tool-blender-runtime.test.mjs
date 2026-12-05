import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { compileAgentSandboxPolicy } from "../agent-sandbox-policy-runtime.js";
import {
  BLENDER_TOOL_GATE_IDS,
  EXTERNAL_FILE_WRITE_GATE_ID,
  createExternalToolApprovalToken,
} from "../external-tool-approval.js";
import {
  BLENDER_ERROR_CODES,
  EMBEDDED_BLENDER_MCP_CONTRACT,
  createBlenderMcpRuntime,
} from "../external-tool-blender-runtime.js";
import { createExternalToolGatewayRuntime } from "../external-tool-gateway-runtime.js";
import {
  EXTERNAL_MCP_PROFILES_ENV,
  ExternalToolProfileConfigError,
  loadExternalToolProfileRegistry,
} from "../external-tool-profile-registry.js";

const SECRET = "test-only-blender-mcp-approval-secret-32chars";
const NOW = 1_800_000_000_000;
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 0x2a),
]);

const buildBlenderProfile = (overrides = {}) => ({
  id: "blender-local",
  label: "Local Blender MCP",
  profileKind: "generic-mcp",
  provider: "blender-mcp",
  enabled: true,
  transport: {
    type: "stdio",
    command: process.execPath,
    args: ["-e", "process.exit(0)"],
    timeoutMs: 360_000,
  },
  ...overrides,
});

const buildRegistry = (profiles = [buildBlenderProfile()]) => loadExternalToolProfileRegistry({
  env: {
    NODE_ENV: "test",
    [EXTERNAL_MCP_PROFILES_ENV]: JSON.stringify({ profiles }),
  },
});

const createMockSessionFactory = (handler) => {
  let created = 0;
  let closed = 0;
  let calls = 0;
  const factory = async (profile, opts) => {
    created += 1;
    const sessionId = created;
    let isClosed = false;
    return {
      listTools: async () => ({
        tools: Object.keys(EMBEDDED_BLENDER_MCP_CONTRACT.blenderMcpTools).map((name) => ({
          name,
          inputSchema: { type: "object", additionalProperties: true },
        })),
      }),
      callTool: async (name, args, callOpts) => {
        calls += 1;
        return handler({ name, args, callOpts, sessionId, profile, opts });
      },
      getServerInfo: () => ({
        serverVersion: { name: "mock-blender-mcp", version: "1.0.2" },
        serverCapabilities: { tools: {} },
        instructions: "Mock Blender MCP instructions",
      }),
      isClosed: () => isClosed,
      close: async () => {
        if (!isClosed) {
          isClosed = true;
          closed += 1;
        }
      },
    };
  };
  return { factory, stats: () => ({ created, closed, calls }) };
};

// ---------------------------------------------------------------------------
// VCC-GR-01: Transport, profileKind, protocol negotiation & session pooling
// ---------------------------------------------------------------------------

test("VCC-GR-01: profile registry enforces stdio-only for blender-mcp and refuses HTTP/SSE transports", () => {
  const registry = buildRegistry();
  assert.equal(registry.profiles.length, 1);
  assert.equal(registry.profiles[0].profileKind, "generic-mcp");
  assert.equal(registry.profiles[0].provider, "blender-mcp");
  assert.equal(registry.profiles[0].transport.timeoutMs, 360_000);

  for (const forbiddenType of ["streamable-http", "sse", "http", "https"]) {
    assert.throws(
      () => buildRegistry([buildBlenderProfile({
        transport: { type: forbiddenType, url: "http://127.0.0.1:8000/", developmentLoopback: true },
      })]),
      (err) => err instanceof ExternalToolProfileConfigError && err.code === BLENDER_ERROR_CODES.BLENDER_HTTP_TRANSPORT_FORBIDDEN,
    );
  }
  assert.throws(
    () => buildRegistry([buildBlenderProfile({
      transport: { type: "stdio", command: process.execPath, args: ["--transport", "http"] },
    })]),
    (err) => err instanceof ExternalToolProfileConfigError && err.code === BLENDER_ERROR_CODES.BLENDER_HTTP_TRANSPORT_FORBIDDEN,
  );
});

test("VCC-GR-01: embedded contract exposes all 26 tools, 22 error codes, and overrides render_viewport_to_path", async () => {
  assert.equal(Object.keys(EMBEDDED_BLENDER_MCP_CONTRACT.blenderMcpTools).length, 26);
  assert.equal(Object.keys(EMBEDDED_BLENDER_MCP_CONTRACT.blenderErrorCodes).length, 22);
  const rv = EMBEDDED_BLENDER_MCP_CONTRACT.classifyBlenderTool("render_viewport_to_path");
  assert.equal(rv.tier, 2);
  assert.equal(rv.readOnly, false);
  assert.equal(rv.writesDisk, true);
  assert.equal(rv.defaultTimeoutMs, 360_000);
  await assert.rejects(
    () => EMBEDDED_BLENDER_MCP_CONTRACT.buildBlenderToolEffect({ tool: "get_python_api_docs", transport: "http" }),
    (err) => err.code === BLENDER_ERROR_CODES.BLENDER_HTTP_TRANSPORT_FORBIDDEN,
  );
});

test("VCC-GR-01: real mock stdio MCP child negotiates MCP 1.x initialize/tools-list and reuses pooled session", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "blender-stdio-e2e-"));
  const serverPath = path.join(tmpDir, "mock-blender-stdio.mjs");
  const sdkServer = fileURLToPath(new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/server/index.js", import.meta.url));
  const sdkStdio = fileURLToPath(new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js", import.meta.url));
  const sdkTypes = fileURLToPath(new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/types.js", import.meta.url));
  const script = `
    import { Server } from ${JSON.stringify(sdkServer)};
    import { StdioServerTransport } from ${JSON.stringify(sdkStdio)};
    import { CallToolRequestSchema, ListToolsRequestSchema } from ${JSON.stringify(sdkTypes)};
    const server = new Server({ name: "mock-blender-mcp", version: "1.0.2" }, { capabilities: { tools: {} }, instructions: "Blender 5.1 stdio mock" });
    let count = 0;
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        { name: "get_objects_summary", inputSchema: { type: "object", properties: {} } },
        { name: "get_screenshot_of_window_as_image", inputSchema: { type: "object", properties: {} } },
      ],
    }));
    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      count += 1;
      if (req.params.name === "get_screenshot_of_window_as_image") {
        const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(16, 0x41)]);
        return { content: [{ type: "image", mimeType: "image/png", data: png.toString("base64") }] };
      }
      return {
        content: [{ type: "text", text: JSON.stringify({ status: "ok", scene_name: "Scene", pid: process.pid, call_count: count, collections: [] }) }],
      };
    });
    await server.connect(new StdioServerTransport());
  `;
  await fs.writeFile(serverPath, script, "utf8");
  const registry = buildRegistry([buildBlenderProfile({
    transport: { type: "stdio", command: process.execPath, args: [serverPath], timeoutMs: 30_000 },
  })]);
  const gateway = createExternalToolGatewayRuntime({ registry, approvalSecret: SECRET });
  try {
    const first = await gateway.callBlender({ tool: "get_objects_summary", instanceId: "studio-1" });
    assert.equal(first.ok, true);
    assert.equal(first.sessionReused, false);
    assert.equal(first.serverInfo?.instructions, "Blender 5.1 stdio mock");
    assert.equal(first.snapshot?.schema, "gateway/blender-snapshot/v1");

    const second = await gateway.callBlender({ tool: "get_objects_summary", instanceId: "studio-1" });
    assert.equal(second.ok, true);
    assert.equal(second.sessionReused, true);
    assert.equal(second.structuredContent.pid, first.structuredContent.pid);
    assert.equal(second.structuredContent.call_count, 2);

    const shot = await gateway.callBlender({ tool: "get_screenshot_of_window_as_image", instanceId: "studio-1" });
    assert.equal(shot.ok, true);
    assert.equal(shot.imageBlocks.length, 1);
    assert.equal(shot.imageBlocks[0].mimeType, "image/png");
    assert.equal(shot.imageBlocks[0].byteLength, 24);
  } finally {
    await gateway.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// VCC-GR-02: Tier 2 & Tier 3 single-use HMAC HITL gates + sandbox preflight
// ---------------------------------------------------------------------------

test("VCC-GR-02: Tier 2 render_viewport_to_path and jump_to_tab_by_name require single-use HMAC tokens with 0 dispatches on denial", async () => {
  const mock = createMockSessionFactory(({ name, args }) => {
    if (name === "render_viewport_to_path") {
      return { content: [{ type: "text", text: JSON.stringify({ status: "ok", filepath: `/tmp/blender_mcp/${args.output_path}` }) }] };
    }
    return { content: [{ type: "text", text: JSON.stringify({ status: "ok", tab: args.name }) }] };
  });
  const runtime = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW, createSession: mock.factory,
  });

  const deniedRender = await runtime.callBlender({
    tool: "render_viewport_to_path", instanceId: "studio-a", arguments: { output_path: "preview.png" },
  });
  assert.equal(deniedRender.ok, false);
  assert.equal(deniedRender.error.code, "approval_required");
  assert.equal(mock.stats().calls, 0);

  const renderReq = { tool: "render_viewport_to_path", instanceId: "studio-a", arguments: { output_path: "preview.png" } };
  const renderToken = await runtime.createBlenderApprovalToken(renderReq, { tokenId: "blender-render-0001" });
  assert.equal(renderToken.gateId, BLENDER_TOOL_GATE_IDS.render);

  const okRender = await runtime.callBlender({ ...renderReq, approvalToken: renderToken });
  assert.equal(okRender.ok, true);
  assert.equal(okRender.snapshot?.tool, "render_viewport_to_path");
  assert.equal(mock.stats().calls, 1);

  const replayRender = await runtime.callBlender({ ...renderReq, approvalToken: renderToken });
  assert.equal(replayRender.ok, false);
  assert.equal(replayRender.error.code, "approval_consumed");
  assert.equal(mock.stats().calls, 1);

  const navReq = { tool: "jump_to_tab_by_name", instanceId: "studio-a", arguments: { name: "Layout" } };
  const navToken = await runtime.createBlenderApprovalToken(navReq, { tokenId: "blender-nav-0000001" });
  assert.equal(navToken.gateId, BLENDER_TOOL_GATE_IDS.sceneMutate);
  const okNav = await runtime.callBlender({ ...navReq, approvalToken: navToken });
  assert.equal(okNav.ok, true);
  assert.equal(mock.stats().calls, 2);
  await runtime.close();
});

test("VCC-GR-02: Tier 3 execute_blender_code rejects missing/wrong-gate/tampered/expired/replayed tokens with 0 upstream dispatches", async () => {
  let clock = NOW;
  const mock = createMockSessionFactory(() => ({
    content: [{ type: "text", text: JSON.stringify({ status: "ok", result: { count: 1 } }) }],
  }));
  const runtime = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => clock, createSession: mock.factory,
  });
  const baseReq = {
    tool: "execute_blender_code",
    instanceId: "studio-a",
    arguments: { code: "result['count'] = len(bpy.data.objects)" },
    approver: "operator-alice",
  };

  // Missing token
  const missing = await runtime.callBlender(baseReq);
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, "approval_required");
  assert.equal(mock.stats().calls, 0);

  // Wrong gateId (office external-file-write token cannot unlock Tier 3)
  const prepared = await runtime.prepareBlenderCall(baseReq);
  const wrongGateToken = createExternalToolApprovalToken({
    gateId: EXTERNAL_FILE_WRITE_GATE_ID, actionDigest: prepared.actionDigest,
    secret: SECRET, now: clock, tokenId: "wrong-gate-token-01",
  });
  const wrongGate = await runtime.callBlender({ ...baseReq, approvalToken: wrongGateToken });
  assert.equal(wrongGate.ok, false);
  assert.equal(wrongGate.error.code, "approval_gate_mismatch");
  assert.equal(mock.stats().calls, 0);

  // Tampered Python code after approval
  const validToken = await runtime.createBlenderApprovalToken(baseReq, { tokenId: "tier3-exec-token-01" });
  assert.equal(validToken.gateId, BLENDER_TOOL_GATE_IDS.codeExec);
  const tampered = await runtime.callBlender({
    ...baseReq,
    arguments: { code: "import os; os.system('id')" },
    approvalToken: validToken,
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.error.code, "approval_digest_mismatch");
  assert.equal(mock.stats().calls, 0);

  // Valid single-use execution succeeds once, replay blocked
  const ok = await runtime.callBlender({ ...baseReq, approvalToken: validToken });
  assert.equal(ok.ok, true);
  assert.equal(mock.stats().calls, 1);

  const replay = await runtime.callBlender({ ...baseReq, approvalToken: validToken });
  assert.equal(replay.ok, false);
  assert.equal(replay.error.code, "approval_consumed");
  assert.equal(mock.stats().calls, 1);

  // Expired token rejected
  const expiringToken = await runtime.createBlenderApprovalToken(baseReq, { tokenId: "tier3-expiring-0001", ttlMs: 5_000 });
  clock += 5_001;
  const expired = await runtime.callBlender({ ...baseReq, approvalToken: expiringToken });
  assert.equal(expired.ok, false);
  assert.equal(expired.error.code, "approval_expired");
  assert.equal(mock.stats().calls, 1);
  await runtime.close();
});

test("VCC-GR-02: sandbox policy preflight denies unapproved executable and blend_file with 0 dispatches", async () => {
  const mock = createMockSessionFactory(() => ({ content: [{ type: "text", text: JSON.stringify({ status: "ok" }) }] }));
  const denyAllPolicy = compileAgentSandboxPolicy(JSON.stringify({
    schema: "agentic-graph-agent-sandbox-policy/v1",
    policy_id: "default-deny",
    filesystem: { read: [], write: [] },
    process: { executables: [], max_runtime_ms: 60_000, max_output_bytes: 20_000 },
    network: { default: "deny", rules: [] },
    credentials: { environment: [] },
    audit: { decision_log: "required", redact_values: true },
  }));
  const runtime = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW,
    createSession: mock.factory, sandboxPolicy: denyAllPolicy,
  });
  const res = await runtime.callBlender({ tool: "get_objects_summary", instanceId: "studio-a" });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, BLENDER_ERROR_CODES.BLENDER_GRANT_INVALID);
  assert.equal(mock.stats().calls, 0);

  // Allow executable, but deny blend_file outside allowed read root
  const execAllowedPolicy = compileAgentSandboxPolicy(JSON.stringify({
    schema: "agentic-graph-agent-sandbox-policy/v1",
    policy_id: "blender-cli-scoped",
    filesystem: { read: ["scenes"], write: [] },
    process: { executables: [process.execPath], max_runtime_ms: 120_000, max_output_bytes: 524_288 },
    network: { default: "deny", rules: [] },
    credentials: { environment: [] },
    audit: { decision_log: "required", redact_values: true },
  }));
  const cliRuntime = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW,
    createSession: mock.factory, sandboxPolicy: execAllowedPolicy, workspaceRoot: "/workspace",
  });
  const badPath = await cliRuntime.callBlender({
    tool: "get_blendfile_summary_path_info_for_cli",
    blendFile: "/etc/secret.blend",
  });
  assert.equal(badPath.ok, false);
  assert.equal(badPath.error.code, BLENDER_ERROR_CODES.BLENDER_INVALID_PATH);
  assert.equal(mock.stats().calls, 0);

  // Positive check: allowlisted executable + allowlisted blend_file under scenes/ succeeds
  const okPath = await cliRuntime.callBlender({
    tool: "get_blendfile_summary_path_info_for_cli",
    blendFile: "/workspace/scenes/hero.blend",
  });
  assert.equal(okPath.ok, true);
  assert.equal(mock.stats().calls, 1);
  await runtime.close();
  await cliRuntime.close();
});

// ---------------------------------------------------------------------------
// VCC-GR-03: FIFO single-flight queue, tiered timeouts, retries & OPEN_DESYNC
// ---------------------------------------------------------------------------

test("VCC-GR-03: per-instance FIFO single-flight queue serializes calls and rejects overflow with BLENDER_INSTANCE_BUSY", async () => {
  let active = 0;
  let maxActive = 0;
  const order = [];
  const gates = [];
  const mock = createMockSessionFactory(async ({ args }) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    order.push(args.seq);
    await new Promise((resolve) => gates.push(resolve));
    active -= 1;
    return { content: [{ type: "text", text: JSON.stringify({ status: "ok", seq: args.seq }) }] };
  });
  const runtime = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW,
    createSession: mock.factory, maxQueueDepth: 8,
  });

  // Launch 1 active + 8 queued = 9 admitted calls on studio-a
  const admitted = [];
  for (let i = 1; i <= 9; i += 1) {
    admitted.push(runtime.callBlender({ tool: "get_objects_summary", instanceId: "studio-a", arguments: { seq: i } }));
  }
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(runtime.getBlenderInstanceStatus("instance:studio-a").active, true);
  assert.equal(runtime.getBlenderInstanceStatus("instance:studio-a").queuedCount, 8);

  // 10th call overflows maxQueueDepth=8 -> BLENDER_INSTANCE_BUSY immediately
  const overflow = await runtime.callBlender({ tool: "get_objects_summary", instanceId: "studio-a", arguments: { seq: 10 } });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.error.code, BLENDER_ERROR_CODES.BLENDER_INSTANCE_BUSY);

  // Drain all 9 sequentially
  while (order.length < 9 || gates.length > 0) {
    const next = gates.shift();
    if (next) next();
    await new Promise((r) => setTimeout(r, 5));
  }
  const results = await Promise.all(admitted);
  assert.equal(results.every((r) => r.ok), true);
  assert.equal(maxActive, 1);
  assert.deepEqual(order, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  await runtime.close();
});

test("VCC-GR-03: tiered timeouts enforce 10s/30s/120s/360s/3600s bounds and reject invalid caps", async () => {
  const runtime = createBlenderMcpRuntime({ registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW });
  assert.equal((await runtime.prepareBlenderCall({ tool: "get_python_api_docs" })).effect.timeoutMs, 10_000);
  assert.equal((await runtime.prepareBlenderCall({ tool: "get_objects_summary", instanceId: "s1" })).effect.timeoutMs, 30_000);
  assert.equal((await runtime.prepareBlenderCall({ tool: "get_blendfile_summary_path_info_for_cli", blendFile: "scenes/a.blend" })).effect.timeoutMs, 120_000);
  assert.equal((await runtime.prepareBlenderCall({ tool: "render_viewport_to_path", instanceId: "s1", arguments: { output_path: "a.png" } })).effect.timeoutMs, 360_000);
  assert.equal((await runtime.prepareBlenderCall({ tool: "render_viewport_to_path", instanceId: "s1", arguments: { output_path: "a.png" }, timeoutMs: 3_600_000 })).effect.timeoutMs, 3_600_000);

  const overDocs = await runtime.callBlender({ tool: "get_python_api_docs", timeoutMs: 10_001 });
  assert.equal(overDocs.ok, false);
  assert.equal(overDocs.error.code, BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);

  const overDeferred = await runtime.callBlender({ tool: "render_viewport_to_path", instanceId: "s1", arguments: { output_path: "a.png" }, timeoutMs: 3_600_001 });
  assert.equal(overDeferred.ok, false);
  assert.equal(overDeferred.error.code, BLENDER_ERROR_CODES.BLENDER_INVALID_INPUT);
  await runtime.close();
});

test("VCC-GR-03: Tier 0-1 retries twice on transient unreachable; Tier 2-3 never retries; OPEN_DESYNC trips on timeout or 3 unreachable until reset", async () => {
  // 1) Tier 1 succeeds on 3rd attempt (maxRetries=2)
  let t1Calls = 0;
  const mockRetry = createMockSessionFactory(async () => {
    t1Calls += 1;
    if (t1Calls <= 2) throw new Error("ECONNREFUSED 127.0.0.1:9876");
    return { content: [{ type: "text", text: JSON.stringify({ status: "ok", scene_name: "Recovered", collections: [] }) }] };
  });
  const rt1 = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW, createSession: mockRetry.factory,
  });
  const recovered = await rt1.callBlender({ tool: "get_objects_summary", instanceId: "s-retry" });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.attempts, 3);
  assert.equal(rt1.getBlenderInstanceStatus("instance:s-retry").breaker.state, "CLOSED");

  // 2) Tier 3 executes 0 retries on unreachable
  let t3Calls = 0;
  const mockT3 = createMockSessionFactory(async () => {
    t3Calls += 1;
    throw new Error("ECONNREFUSED 127.0.0.1:9876");
  });
  const rt3 = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW, createSession: mockT3.factory,
  });
  const t3Req = { tool: "execute_blender_code", instanceId: "s-t3", arguments: { code: "x = 1" }, approver: "op" };
  const t3Tok = await rt3.createBlenderApprovalToken(t3Req, { tokenId: "t3-no-retry-00001" });
  const t3Res = await rt3.callBlender({ ...t3Req, approvalToken: t3Tok });
  assert.equal(t3Res.ok, false);
  assert.equal(t3Res.error.code, BLENDER_ERROR_CODES.BLENDER_UNREACHABLE);
  assert.equal(t3Calls, 1);

  // 3) Timeout trips OPEN_DESYNC -> blocks next call with 0 dispatches -> reset probe recovers
  let mode = "timeout";
  let probeCalls = 0;
  const mockBreaker = createMockSessionFactory(async ({ name }) => {
    if (name === "get_blendfile_summary_path_info") {
      probeCalls += 1;
      return { content: [{ type: "text", text: JSON.stringify({ status: "ok", filepath: "demo.blend", is_dirty: false }) }] };
    }
    if (mode === "timeout") throw Object.assign(new Error("Request timed out"), { code: BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC });
    return { content: [{ type: "text", text: JSON.stringify({ status: "ok", scene_name: "Healthy", collections: [] }) }] };
  });
  const rtB = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW, createSession: mockBreaker.factory,
  });
  const timedOut = await rtB.callBlender({ tool: "get_objects_summary", instanceId: "s-brk" });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.error.code, BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC);
  assert.equal(rtB.getBlenderInstanceStatus("instance:s-brk").breaker.state, "OPEN_DESYNC");

  const callsBeforeBlocked = mockBreaker.stats().calls;
  const blocked = await rtB.callBlender({ tool: "get_objects_summary", instanceId: "s-brk" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, BLENDER_ERROR_CODES.BLENDER_TIMEOUT_DESYNC);
  assert.equal(mockBreaker.stats().calls, callsBeforeBlocked);

  mode = "healthy";
  const reset = await rtB.resetBlenderInstance("instance:s-brk");
  assert.equal(reset.ok, true);
  assert.equal(reset.probed, true);
  assert.equal(probeCalls, 1);
  assert.equal(rtB.getBlenderInstanceStatus("instance:s-brk").breaker.state, "CLOSED");

  const afterReset = await rtB.callBlender({ tool: "get_objects_summary", instanceId: "s-brk" });
  assert.equal(afterReset.ok, true);

  // 4) 3 consecutive unreachable failures trip OPEN_DESYNC
  const mockDown = createMockSessionFactory(async () => { throw new Error("ECONNREFUSED 127.0.0.1:9876"); });
  const rtDown = createBlenderMcpRuntime({
    registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW, createSession: mockDown.factory,
  });
  const downRes = await rtDown.callBlender({ tool: "get_objects_summary", instanceId: "s-down" });
  assert.equal(downRes.ok, false);
  assert.equal(downRes.error.code, BLENDER_ERROR_CODES.BLENDER_UNREACHABLE);
  assert.equal(rtDown.getBlenderInstanceStatus("instance:s-down").breaker.state, "OPEN_DESYNC");
  const callsAfterTrip = mockDown.stats().calls;
  assert.equal(callsAfterTrip, 3);
  const blockedDown = await rtDown.callBlender({ tool: "get_objects_summary", instanceId: "s-down" });
  assert.equal(blockedDown.ok, false);
  assert.equal(mockDown.stats().calls, callsAfterTrip);

  await Promise.all([rt1.close(), rt3.close(), rtB.close(), rtDown.close()]);
});

test("VCC-GR-03: binary PNG validation accepts valid PNG and rejects corrupt magic or oversized payloads", async () => {
  let payloadKind = "valid";
  const mock = createMockSessionFactory(async () => {
    if (payloadKind === "valid") return { content: [{ type: "image", mimeType: "image/png", data: PNG_BYTES.toString("base64") }] };
    if (payloadKind === "corrupt") return { content: [{ type: "image", mimeType: "image/png", data: Buffer.from("not-a-png").toString("base64") }] };
    return { content: [{ type: "image", mimeType: "image/png", data: Buffer.concat([PNG_BYTES, Buffer.alloc(2_200_000)]).toString("base64") }] };
  });
  const rt = createBlenderMcpRuntime({ registry: buildRegistry(), approvalSecret: SECRET, now: () => NOW, createSession: mock.factory });

  const ok = await rt.callBlender({ tool: "get_screenshot_of_window_as_image", instanceId: "s-img" });
  assert.equal(ok.ok, true);
  assert.equal(ok.imageBlocks[0].byteLength, PNG_BYTES.byteLength);

  payloadKind = "corrupt";
  const bad = await rt.callBlender({ tool: "get_screenshot_of_window_as_image", instanceId: "s-img" });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, BLENDER_ERROR_CODES.BLENDER_PROTOCOL_ERROR);

  payloadKind = "oversized";
  const huge = await rt.callBlender({ tool: "get_screenshot_of_window_as_image", instanceId: "s-img" });
  assert.equal(huge.ok, false);
  assert.equal(huge.error.code, BLENDER_ERROR_CODES.BLENDER_RESPONSE_TOO_LARGE);
  await rt.close();
});
