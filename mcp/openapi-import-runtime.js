import { createHash } from "node:crypto";

export const OPENAPI_IMPORT_MAX_BYTES = 500 * 1024;
export const OPENAPI_IMPORT_MAX_OPERATIONS = 32;
const MAX_PARAMETERS = 12;
const METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
const PARAMETER_NAME = /^[A-Za-z0-9_.-]{1,64}$/u;
const OPERATION_ID = /^[A-Za-z0-9_.-]{1,128}$/u;

const fail = (code, message) => Object.assign(new Error(message), { code });
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const digest = value => createHash("sha256").update(value, "utf8").digest("hex");

function readServerUrl(document) {
  const servers = Array.isArray(document.servers) ? document.servers : [];
  if (servers.length !== 1 || typeof servers[0]?.url !== "string") return null;
  const raw = servers[0].url.trim();
  if (!raw || raw.length > 2048 || raw.includes("{") || raw.includes("}")) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/$/u, "");
  } catch {
    return null;
  }
}

function parameterSchema(parameter) {
  if (!isRecord(parameter) || parameter.$ref || !PARAMETER_NAME.test(parameter.name ?? "")) return null;
  if (!["path", "query"].includes(parameter.in)) return null;
  const schema = parameter.schema;
  if (!isRecord(schema) || schema.$ref || !["string", "integer", "number", "boolean"].includes(schema.type)) return null;
  const output = { type: schema.type };
  if (schema.type === "string") {
    if (schema.maxLength !== undefined && (!Number.isInteger(schema.maxLength) || schema.maxLength < 1 || schema.maxLength > 1024)) return null;
    if (schema.maxLength !== undefined) output.maxLength = schema.maxLength;
    if (Array.isArray(schema.enum)) {
      if (schema.enum.length < 1 || schema.enum.length > 16 || schema.enum.some(value => typeof value !== "string" || value.length > 128)) return null;
      output.enum = [...schema.enum];
    }
  } else {
    for (const key of ["minimum", "maximum"]) {
      if (schema[key] !== undefined && (typeof schema[key] !== "number" || !Number.isFinite(schema[key]))) return null;
      if (schema[key] !== undefined) output[key] = schema[key];
    }
    if (output.minimum !== undefined && output.maximum !== undefined && output.minimum > output.maximum) return null;
    if (schema.type === "integer" && (output.minimum % 1 || output.maximum % 1)) return null;
  }
  return { name: parameter.name, location: parameter.in, required: parameter.in === "path" || parameter.required === true, schema: output };
}

function safePathTemplate(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 1024 || /[?#\\\x00-\x1f]/u.test(path)) return false;
  if (path.split("/").some(segment => segment === "." || segment === "..")) return false;
  const stripped = path.replace(/\{[A-Za-z0-9_.-]+\}/gu, "");
  return !/[{}]/u.test(stripped);
}

function combineParameters(pathParameters, operationParameters) {
  if (![pathParameters, operationParameters].every(value => value === undefined || Array.isArray(value))) return null;
  const combined = new Map();
  for (const parameter of [...(pathParameters ?? []), ...(operationParameters ?? [])]) {
    const parsed = parameterSchema(parameter);
    if (!parsed) return null;
    const key = `${parsed.location}:${parsed.name}`;
    combined.set(key, parsed);
  }
  const values = [...combined.values()];
  if (values.length > MAX_PARAMETERS || new Set(values.map(value => value.name)).size !== values.length) return null;
  return values;
}

function hasUnsupportedSecurityRequirements(documentSecurity, operation) {
  const requirements = Object.hasOwn(operation, "security") ? operation.security : documentSecurity;
  if (requirements === undefined) return false;
  if (!Array.isArray(requirements)) return true;
  return requirements.some(requirement => !isRecord(requirement) || Object.keys(requirement).length > 0);
}

function operationIdFor(method, path, operation, sourceDigest) {
  const provided = typeof operation.operationId === "string" ? operation.operationId.trim() : "";
  if (provided && OPERATION_ID.test(provided)) return provided;
  const slug = `${method}-${path}`.toLowerCase().replace(/\{([^}]+)\}/gu, "$1").replace(/[^a-z0-9_.-]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 100);
  return `${slug || "operation"}-${sourceDigest.slice(0, 8)}`;
}

function makeOperationDraft({ method, path, operation, pathItem, serverUrl, sourceDigest, documentSecurity }) {
  const id = operationIdFor(method, path, operation, sourceDigest);
  const parameters = combineParameters(pathItem.parameters, operation.parameters);
  const pathNames = [...path.matchAll(/\{([A-Za-z0-9_.-]+)\}/gu)].map(match => match[1]);
  const parameterNames = new Set((parameters ?? []).filter(item => item.location === "path").map(item => item.name));
  const pathMatches = parameters !== null && pathNames.length === parameterNames.size && pathNames.every(name => parameterNames.has(name));
  const isGet = method === "get";
  const blockedReason = !isGet ? "non_get_method" : !serverUrl ? "review_https_server_required" : Object.hasOwn(pathItem, "servers") || Object.hasOwn(operation, "servers") ? "operation_server_override_unsupported" : hasUnsupportedSecurityRequirements(documentSecurity, operation) ? "security_requirements_unsupported" : !safePathTemplate(path) ? "unsafe_or_unsupported_path" : !parameters ? "unsupported_parameters" : !pathMatches ? "path_parameters_must_match" : null;
  const properties = Object.create(null);
  const required = [];
  for (const parameter of parameters ?? []) {
    properties[parameter.name] = parameter.schema;
    if (parameter.required) required.push(parameter.name);
  }
  const inputSchema = { type: "object", properties, required, additionalProperties: false };
  const summary = typeof operation.summary === "string" ? operation.summary.trim().slice(0, 160) : "";
  const operationDigest = digest(`${sourceDigest}\n${method}\n${path}\n${id}`);
  const gatewayToolId = `${id.toLowerCase().replace(/[^a-z0-9_.-]+/gu, "-").replace(/^[^a-z0-9]+/u, "").slice(0, 43) || "api-read"}-${operationDigest.slice(0, 8)}`;
  return {
    operationId: id,
    gatewayToolId,
    method: method.toUpperCase(),
    pathTemplate: path,
    serverUrl,
    summary,
    summaryIsUntrusted: Boolean(summary),
    inputSchema,
    sourceDigest,
    operationDigest,
    reviewStatus: blockedReason ? "blocked" : "needs_review",
    blockedReason,
    executable: false,
  };
}

export function buildOpenApiImportDraftTool(name) {
  return {
    name,
    title: "Draft API tools from OpenAPI JSON",
    description: "Parse a pasted OpenAPI 3 JSON document into digest-pinned, unapproved GET operation drafts. This tool does not fetch the document or call any API.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["openapiJson"],
      properties: {
        openapiJson: { type: "string", minLength: 2, maxLength: OPENAPI_IMPORT_MAX_BYTES },
        label: { type: "string", maxLength: 256 },
      },
    },
    outputSchema: OPENAPI_IMPORT_DRAFT_OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  };
}

export const OPENAPI_IMPORT_DRAFT_OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  properties: {
    ok: { type: "boolean" },
    code: { type: "string" },
    message: { type: "string" },
    label: { type: "string" },
    openapiVersion: { type: "string" },
    sourceDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
    operationCount: { type: "integer", minimum: 0, maximum: OPENAPI_IMPORT_MAX_OPERATIONS },
    skippedNonGetCount: { type: "integer", minimum: 0, maximum: OPENAPI_IMPORT_MAX_OPERATIONS },
    operations: {
      type: "array",
      maxItems: OPENAPI_IMPORT_MAX_OPERATIONS,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          operationId: { type: "string", minLength: 1, maxLength: 128 },
          gatewayToolId: { type: "string", minLength: 1, maxLength: 52, pattern: "^[a-z0-9][a-z0-9_.-]*$" },
          method: { type: "string", minLength: 1, maxLength: 8 },
          pathTemplate: { type: "string", minLength: 1, maxLength: 1024 },
          serverUrl: { type: ["string", "null"], maxLength: 2048 },
          summary: { type: "string", maxLength: 160 },
          summaryIsUntrusted: { type: "boolean" },
          inputSchema: { type: "object" },
          sourceDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
          operationDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
          reviewStatus: { type: "string", enum: ["needs_review", "blocked"] },
          blockedReason: { type: ["string", "null"] },
          executable: { const: false },
        },
        required: ["operationId", "gatewayToolId", "method", "pathTemplate", "serverUrl", "summary", "summaryIsUntrusted", "inputSchema", "sourceDigest", "operationDigest", "reviewStatus", "blockedReason", "executable"],
      },
    },
  },
  required: ["ok"],
  oneOf: [{ required: ["ok", "label", "openapiVersion", "sourceDigest", "operationCount", "skippedNonGetCount", "operations"] }, { required: ["ok", "code", "message"] }],
});

export function parseOpenApiImportDraft({ openapiJson, label = "" } = {}) {
  try {
    if (typeof openapiJson !== "string") throw fail("OPENAPI_JSON_REQUIRED", "Provide the OpenAPI document as JSON text.");
    const byteLength = Buffer.byteLength(openapiJson, "utf8");
    if (byteLength < 2 || byteLength > OPENAPI_IMPORT_MAX_BYTES) throw fail("OPENAPI_JSON_SIZE", `OpenAPI JSON must be 2..${OPENAPI_IMPORT_MAX_BYTES} UTF-8 bytes.`);
    let document;
    try { document = JSON.parse(openapiJson); } catch { throw fail("OPENAPI_JSON_INVALID", "OpenAPI input is not valid JSON."); }
    if (!isRecord(document) || typeof document.openapi !== "string" || !/^3\.(?:0|1)\.\d+$/u.test(document.openapi)) {
      throw fail("OPENAPI_VERSION_UNSUPPORTED", "Only OpenAPI 3.0.x and 3.1.x JSON documents are supported.");
    }
    if (!isRecord(document.paths)) throw fail("OPENAPI_PATHS_REQUIRED", "OpenAPI document must contain a paths object.");
    const sourceDigest = digest(openapiJson);
    const serverUrl = readServerUrl(document);
    const discovered = [];
    for (const [path, pathItem] of Object.entries(document.paths)) {
      if (!isRecord(pathItem)) continue;
      for (const [method, operation] of Object.entries(pathItem)) {
        if (!METHODS.has(method.toLowerCase()) || !isRecord(operation)) continue;
        discovered.push({ method: method.toLowerCase(), path, operation, pathItem });
        if (discovered.length > OPENAPI_IMPORT_MAX_OPERATIONS) throw fail("OPENAPI_OPERATION_LIMIT", `Document exceeds the ${OPENAPI_IMPORT_MAX_OPERATIONS}-operation draft limit.`);
      }
    }
    const operations = discovered.filter(item => item.method === "get").map(item => makeOperationDraft({ ...item, serverUrl, sourceDigest, documentSecurity: document.security }));
    return {
      ok: true,
      label: typeof label === "string" ? label.trim().slice(0, 256) : "",
      openapiVersion: document.openapi,
      sourceDigest,
      operationCount: operations.length,
      skippedNonGetCount: discovered.length - operations.length,
      operations,
    };
  } catch (error) {
    return { ok: false, code: error?.code ?? "OPENAPI_IMPORT_FAILED", message: String(error?.message ?? "Unable to create OpenAPI draft.").slice(0, 512) };
  }
}
