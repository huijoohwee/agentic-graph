import assert from "node:assert/strict";
import test from "node:test";
import { OPENAPI_IMPORT_MAX_BYTES, buildOpenApiImportDraftTool, parseOpenApiImportDraft } from "../openapi-import-runtime.js";
import { AGENTIC_OS_LOCAL_MCP_TOOL_NAMES, buildAgenticGraphLocalMcpToolDefinitions } from "../local-tool-contract.js";

const document = {
  openapi: "3.1.0",
  servers: [{ url: "https://api.example.test/v1" }],
  paths: {
    "/users/{userId}": {
      parameters: [{ name: "userId", in: "path", required: true, schema: { type: "string", maxLength: 64 } }],
      get: { operationId: "getUser", summary: "Return a user", parameters: [{ name: "include", in: "query", schema: { type: "string", enum: ["profile", "roles"] } }] },
      post: { operationId: "updateUser", requestBody: { required: true } },
    },
  },
};

test("OpenAPI import produces digest-pinned, unapproved GET drafts and skips mutations", () => {
  const result = parseOpenApiImportDraft({ openapiJson: JSON.stringify(document), label: "Example API" });
  assert.equal(result.ok, true);
  assert.equal(result.label, "Example API");
  assert.equal(result.operationCount, 1);
  assert.equal(result.skippedNonGetCount, 1);
  assert.match(result.sourceDigest, /^[a-f0-9]{64}$/u);
  const [operation] = result.operations;
  assert.equal(operation.method, "GET");
  assert.match(operation.gatewayToolId, /^[a-z0-9][a-z0-9_.-]{0,51}$/u);
  assert.equal(operation.reviewStatus, "needs_review");
  assert.equal(operation.executable, false);
  assert.equal(operation.serverUrl, "https://api.example.test/v1");
  assert.deepEqual(operation.inputSchema.required, ["userId"]);
  assert.deepEqual(operation.inputSchema.properties.include.enum, ["profile", "roles"]);
});

test("OpenAPI import blocks unsupported server, path and parameter metadata", () => {
  const fixture = structuredClone(document);
  fixture.servers = [{ url: "http://127.0.0.1/private" }];
  fixture.paths["/users/{userId}"].get.parameters[0] = { name: "token", in: "header", schema: { type: "string" } };
  const result = parseOpenApiImportDraft({ openapiJson: JSON.stringify(fixture) });
  assert.equal(result.ok, true);
  assert.equal(result.operations[0].reviewStatus, "blocked");
  assert.equal(result.operations[0].blockedReason, "review_https_server_required");
});

test("OpenAPI import blocks protocol-relative operation paths", () => {
  const fixture = structuredClone(document);
  fixture.paths["//other.example/operations"] = { get: {} };
  const result = parseOpenApiImportDraft({ openapiJson: JSON.stringify(fixture) });
  assert.equal(result.ok, true);
  assert.equal(result.operations[1].blockedReason, "unsafe_or_unsupported_path");
  assert.equal(result.operations[1].executable, false);
});

test("OpenAPI import fails closed on malformed, unsupported, oversized and over-limit documents", () => {
  assert.equal(parseOpenApiImportDraft({ openapiJson: "{ " }).code, "OPENAPI_JSON_INVALID");
  assert.equal(parseOpenApiImportDraft({ openapiJson: JSON.stringify({ openapi: "2.0", paths: {} }) }).code, "OPENAPI_VERSION_UNSUPPORTED");
  assert.equal(parseOpenApiImportDraft({ openapiJson: " ".repeat(OPENAPI_IMPORT_MAX_BYTES + 1) }).code, "OPENAPI_JSON_SIZE");
  const many = { openapi: "3.0.0", paths: Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`/r${index}`, { get: {} }])) };
  assert.equal(parseOpenApiImportDraft({ openapiJson: JSON.stringify(many) }).code, "OPENAPI_OPERATION_LIMIT");
});

test("OpenAPI import tool is present in the local MCP catalog", () => {
  assert.equal(buildOpenApiImportDraftTool(AGENTIC_OS_LOCAL_MCP_TOOL_NAMES.openApiImportDraft).name, "agentic-graph.openapi.import_draft");
  assert.ok(buildAgenticGraphLocalMcpToolDefinitions().some(tool => tool.name === AGENTIC_OS_LOCAL_MCP_TOOL_NAMES.openApiImportDraft));
});
