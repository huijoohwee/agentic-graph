import { APP_BASE_PATH, SITE_ORIGIN } from "./agentic-graph-agent-ready-shared.mjs";

const GITHUB_WORKSPACE_WRITE_ROUTE_PATH = `${APP_BASE_PATH}/api/workspace/github/write`;
const GITHUB_WORKSPACE_WRITE_ROUTE_ALIAS_PATH = "/api/workspace/github/write";
const GITHUB_WORKSPACE_WRITE_MAX_FILES = 12;
const GITHUB_WORKSPACE_WRITE_MAX_TEXT_BYTES = 900_000;
const GITHUB_WORKSPACE_WRITE_ALLOWED_ROOTS = new Set(["chat-log", "docs", "diagrams"]);
const GITHUB_WORKSPACE_WRITE_SESSION_COOKIE_NAMES = [
  "__Host-agentic_os_session",
  "agentic_os_session",
  "agentic_graph_session",
];
const GITHUB_WORKSPACE_WRITE_TEXT_EXTENSIONS = new Set([
  "css",
  "html",
  "js",
  "json",
  "md",
  "mdx",
  "mermaid",
  "mjs",
  "mmd",
  "svg",
  "ts",
  "tsx",
  "txt",
  "yaml",
  "yml",
]);

const readEnvString = (env, key) => String(env?.[key] || "").trim();

const parseCanonicalOrigin = (value) => {
  const raw = String(value || "").trim();
  if (!raw || raw === "*" || raw.toLowerCase() === "null") return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      if (raw.replace(/\/+$/, "") !== parsed.origin) return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
};

const buildAllowedGitHubWriteOrigins = (request, env) => {
  const allowed = new Set();
  const siteOrigin = parseCanonicalOrigin(SITE_ORIGIN);
  if (siteOrigin) allowed.add(siteOrigin);
  try {
    const requestOrigin = parseCanonicalOrigin(new URL(request.url).origin);
    if (requestOrigin) allowed.add(requestOrigin);
  } catch {
    // Ignore malformed request URL; route handler will reject.
  }
  const configured = readEnvString(env, "AGENTIC_OS_GITHUB_WRITE_ALLOWED_ORIGINS");
  if (configured) {
    for (const part of configured.split(",")) {
      const origin = parseCanonicalOrigin(part);
      if (origin) allowed.add(origin);
    }
  }
  return allowed;
};

export const resolveGitHubWriteCorsHeaders = (request, env) => {
  const allowedOrigins = buildAllowedGitHubWriteOrigins(request, env);
  const rawOrigin = request.headers.get("origin");
  if (rawOrigin !== null) {
    const normalizedOrigin = parseCanonicalOrigin(rawOrigin);
    if (!normalizedOrigin || !allowedOrigins.has(normalizedOrigin)) {
      return {
        ok: false,
        headers: {
          "cache-control": "no-store",
          vary: "Origin",
        },
      };
    }
    return {
      ok: true,
      headers: {
        "access-control-allow-origin": normalizedOrigin,
        "access-control-allow-credentials": "true",
        "cache-control": "no-store",
        vary: "Origin",
      },
    };
  }
  const secFetchSite = String(request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return {
      ok: false,
      headers: {
        "cache-control": "no-store",
        vary: "Origin",
      },
    };
  }
  return {
    ok: true,
    headers: {
      "cache-control": "no-store",
      vary: "Origin",
    },
  };
};

const gitHubWriteJsonResponse = (status, body, extraHeaders = {}) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      vary: "Origin",
      ...extraHeaders,
    },
  });

const timingSafeEqualBytes = (left, right) => {
  const maxLen = Math.max(left.length, right.length, 1);
  let diff = left.length ^ right.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0 && left.length === right.length;
};

const timingSafeEqualUtf8 = (left, right) => {
  const encoder = new TextEncoder();
  return timingSafeEqualBytes(encoder.encode(String(left || "")), encoder.encode(String(right || "")));
};

const toBase64Url = (bytes) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const fromBase64Url = (value) => {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  if (!normalized || /[^A-Za-z0-9+/=]/.test(normalized)) return null;
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
};

const signHmacSha256 = async (secret, message) => {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(sig);
};

export const createGitHubWriteSessionToken = async (claims, secret) => {
  const normalizedSecret = String(secret || "").trim();
  if (!normalizedSecret) throw new Error("missing_session_secret");
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(claims || {})));
  const signatureB64 = toBase64Url(await signHmacSha256(normalizedSecret, payloadB64));
  return `${payloadB64}.${signatureB64}`;
};

const verifySignedSessionToken = async (candidate, secret) => {
  const parts = String(candidate || "").split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const providedSig = fromBase64Url(parts[1]);
  if (!providedSig) return false;
  const expectedSig = await signHmacSha256(secret, parts[0]);
  if (!timingSafeEqualBytes(providedSig, expectedSig)) return false;
  const payloadBytes = fromBase64Url(parts[0]);
  if (!payloadBytes) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    const role = String(payload?.role || "").trim().toLowerCase();
    if (role === "viewer") return false;
    if (typeof payload?.exp === "number") {
      const expiresMs = payload.exp > 1e12 ? payload.exp : payload.exp * 1000;
      if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) return false;
    }
    return Boolean(payload && typeof payload === "object");
  } catch {
    return false;
  }
};

const extractCookieToken = (cookieHeader) => {
  const raw = String(cookieHeader || "").trim();
  if (!raw) return "";
  for (const segment of raw.split(";")) {
    const eqIndex = segment.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = segment.slice(0, eqIndex).trim();
    if (!GITHUB_WORKSPACE_WRITE_SESSION_COOKIE_NAMES.includes(name)) continue;
    const value = segment.slice(eqIndex + 1).trim();
    if (value) return value;
  }
  return "";
};

const extractRequestAuthToken = (request) => {
  const authHeader = String(request.headers.get("authorization") || "").trim();
  if (authHeader) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
    return match ? { token: match[1], schemeValid: true } : { token: "", schemeValid: false };
  }
  const sessionHeader = String(request.headers.get("x-agentic-session-token") || "").trim();
  if (sessionHeader) return { token: sessionHeader, schemeValid: true };
  const cookieToken = extractCookieToken(request.headers.get("cookie"));
  if (cookieToken) return { token: cookieToken, schemeValid: true };
  return { token: "", schemeValid: true };
};

const verifyGitHubWriteAuth = async (request, env) => {
  const staticToken = readEnvString(env, "AGENTIC_OS_GITHUB_WRITE_AUTH_TOKEN")
    || readEnvString(env, "AGENTIC_OS_GITHUB_WRITE_SESSION_TOKEN");
  const sessionSecret = readEnvString(env, "AGENTIC_OS_GITHUB_WRITE_SESSION_SECRET");
  const extracted = extractRequestAuthToken(request);
  if (!extracted.schemeValid || !extracted.token) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  if (!staticToken && !sessionSecret) {
    return {
      ok: false,
      status: 503,
      error: "github_write_auth_not_configured",
      missing: ["AGENTIC_OS_GITHUB_WRITE_AUTH_TOKEN"],
    };
  }
  if (staticToken && timingSafeEqualUtf8(extracted.token, staticToken)) {
    return { ok: true };
  }
  if (sessionSecret && await verifySignedSessionToken(extracted.token, sessionSecret)) {
    return { ok: true };
  }
  return { ok: false, status: 401, error: "unauthorized" };
};

const readGitHubWriteConfig = (env) => {
  const repository = readEnvString(env, "AGENTIC_OS_GITHUB_WRITE_REPOSITORY");
  const token = readEnvString(env, "AGENTIC_OS_GITHUB_WRITE_TOKEN");
  const branch = readEnvString(env, "AGENTIC_OS_GITHUB_WRITE_BRANCH");
  const missing = [];
  if (!repository) missing.push("AGENTIC_OS_GITHUB_WRITE_REPOSITORY");
  if (!token) missing.push("AGENTIC_OS_GITHUB_WRITE_TOKEN");
  const parts = repository.split("/").map((part) => part.trim()).filter(Boolean);
  if (repository && parts.length !== 2) missing.push("AGENTIC_OS_GITHUB_WRITE_REPOSITORY:owner/repo");
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    owner: parts[0],
    repo: parts[1],
    branch,
    token,
  };
};

export const normalizeGitHubWriteWorkspacePath = (value) => {
  const rawInput = String(value || "").trim();
  if (!rawInput) return { ok: false, error: "missing_workspace_path" };
  if (/[\u0000-\u001f\u007f]/.test(rawInput)) return { ok: false, error: "invalid_workspace_path" };
  if (rawInput.includes("\\")) return { ok: false, error: "path_traversal_forbidden" };
  if (/%(?:2e|2f|5c|00)/i.test(rawInput)) return { ok: false, error: "path_traversal_forbidden" };
  const stripped = rawInput.replace(/^workspace:/i, "").replace(/^\/+/, "");
  if (!stripped) return { ok: false, error: "missing_workspace_path" };
  if (stripped.endsWith("/") || stripped.includes("//")) {
    return { ok: false, error: "invalid_workspace_path" };
  }
  const parts = stripped.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes(".."))) {
    return { ok: false, error: "path_traversal_forbidden" };
  }
  if (parts.some((part) => part.toLowerCase() === ".git" || part.startsWith("."))) {
    return { ok: false, error: "invalid_workspace_path" };
  }
  const root = parts[0];
  if (!GITHUB_WORKSPACE_WRITE_ALLOWED_ROOTS.has(root)) {
    return { ok: false, error: "unsupported_workspace_root" };
  }
  if (root === "chat-log" && parts.length < 3) {
    return { ok: false, error: "chat_log_session_file_required" };
  }
  if ((root === "docs" || root === "diagrams") && parts.length < 2) {
    return { ok: false, error: "workspace_file_required" };
  }
  const filename = parts[parts.length - 1] || "";
  const extension = filename.includes(".") ? filename.split(".").pop().toLowerCase() : "";
  if (!extension || !GITHUB_WORKSPACE_WRITE_TEXT_EXTENSIONS.has(extension)) {
    return { ok: false, error: "unsupported_text_extension" };
  }
  return { ok: true, path: parts.join("/") };
};

const encodeBase64Utf8 = (text) => {
  const bytes = new TextEncoder().encode(String(text || ""));
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize));
  }
  return btoa(binary);
};

class GitHubWorkspaceWriteError extends Error {
  constructor(code, upstreamStatus, upstreamMessage) {
    super(code);
    this.name = "GitHubWorkspaceWriteError";
    this.code = code;
    this.upstreamStatus = upstreamStatus;
    this.upstreamMessage = upstreamMessage;
  }
}

const sanitizeGitHubApiMessage = (value) => String(value || "unknown")
  .replace(/[\u0000-\u001f\u007f]/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, 240);

const buildGitHubContentsApiUrl = (config, path) => {
  const encodedPath = String(path || "")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  const url = new URL(`https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${encodedPath}`);
  if (config.branch) url.searchParams.set("ref", config.branch);
  return url;
};

const gitHubApiHeaders = (config) => ({
  accept: "application/vnd.github+json",
  authorization: `Bearer ${config.token}`,
  "user-agent": "agentic-graph-cloudflare-pages",
  "x-github-api-version": "2022-11-28",
});

export const isGitHubWorkspaceWriteRoutePath = (pathname) => {
  const normalizedPathname = String(pathname || "").replace(/\/+$/, "") || "/";
  return normalizedPathname === GITHUB_WORKSPACE_WRITE_ROUTE_PATH
    || normalizedPathname === GITHUB_WORKSPACE_WRITE_ROUTE_ALIAS_PATH;
};

export const handleGitHubWorkspaceWriteOptions = (request, env) => {
  const cors = resolveGitHubWriteCorsHeaders(request, env);
  if (!cors.ok) {
    return gitHubWriteJsonResponse(403, {
      ok: false,
      status: "failed",
      error: "origin_forbidden",
    }, cors.headers);
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...cors.headers,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type, X-Agentic-Session-Token",
      "access-control-max-age": "600",
    },
  });
};

const fetchGitHubExistingFileSha = async (config, path) => {
  const response = await fetch(buildGitHubContentsApiUrl(config, path), {
    method: "GET",
    headers: gitHubApiHeaders(config),
  });
  if (response.status === 404) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new GitHubWorkspaceWriteError(
      "github_read_failed",
      response.status,
      sanitizeGitHubApiMessage(payload?.message || response.statusText),
    );
  }
  if (payload?.type && payload.type !== "file") {
    throw new GitHubWorkspaceWriteError("github_path_not_file", 409, path);
  }
  return String(payload?.sha || "").trim() || null;
};

const putGitHubWorkspaceFile = async (config, file, message) => {
  const sha = await fetchGitHubExistingFileSha(config, file.repositoryPath);
  const body = {
    message,
    content: encodeBase64Utf8(file.text),
    ...(config.branch ? { branch: config.branch } : {}),
    ...(sha ? { sha } : {}),
  };
  const response = await fetch(buildGitHubContentsApiUrl(config, file.repositoryPath), {
    method: "PUT",
    headers: {
      ...gitHubApiHeaders(config),
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new GitHubWorkspaceWriteError(
      "github_write_failed",
      response.status,
      sanitizeGitHubApiMessage(payload?.message || response.statusText),
    );
  }
  return {
    workspacePath: file.workspacePath,
    repositoryPath: file.repositoryPath,
    action: sha ? "updated" : "created",
    commitSha: String(payload?.commit?.sha || ""),
    contentSha: String(payload?.content?.sha || ""),
    htmlUrl: String(payload?.content?.html_url || ""),
  };
};

export const handleGitHubWorkspaceWrite = async (request, env) => {
  const cors = resolveGitHubWriteCorsHeaders(request, env);
  if (!cors.ok) {
    return gitHubWriteJsonResponse(403, {
      ok: false,
      status: "failed",
      error: "origin_forbidden",
    }, cors.headers);
  }
  const auth = await verifyGitHubWriteAuth(request, env);
  if (!auth.ok) {
    const authHeaders = auth.status === 401
      ? { ...cors.headers, "www-authenticate": 'Bearer realm="agentic-graph-workspace-write"' }
      : cors.headers;
    return gitHubWriteJsonResponse(auth.status, {
      ok: false,
      status: auth.status === 503 ? "skipped" : "failed",
      error: auth.error,
      ...(auth.missing ? { missing: auth.missing } : {}),
    }, authHeaders);
  }
  const config = readGitHubWriteConfig(env);
  if (!config.ok) {
    return gitHubWriteJsonResponse(503, {
      ok: false,
      status: "skipped",
      error: "github_write_not_configured",
      missing: config.missing,
    }, cors.headers);
  }
  const body = await request.json().catch(() => null);
  const inputFiles = Array.isArray(body?.files) ? body.files : [];
  if (inputFiles.length < 1) {
    return gitHubWriteJsonResponse(400, { ok: false, status: "failed", error: "files_required" }, cors.headers);
  }
  if (inputFiles.length > GITHUB_WORKSPACE_WRITE_MAX_FILES) {
    return gitHubWriteJsonResponse(413, {
      ok: false,
      status: "failed",
      error: "too_many_files",
      maxFiles: GITHUB_WORKSPACE_WRITE_MAX_FILES,
    }, cors.headers);
  }
  const files = [];
  const seen = new Set();
  for (const input of inputFiles) {
    const normalized = normalizeGitHubWriteWorkspacePath(input?.workspacePath || input?.path);
    if (!normalized.ok) {
      return gitHubWriteJsonResponse(400, {
        ok: false,
        status: "failed",
        error: normalized.error,
        workspacePath: String(input?.workspacePath || input?.path || ""),
      }, cors.headers);
    }
    if (seen.has(normalized.path)) continue;
    seen.add(normalized.path);
    const text = String(input?.text ?? "");
    const byteLength = new TextEncoder().encode(text).length;
    if (byteLength > GITHUB_WORKSPACE_WRITE_MAX_TEXT_BYTES) {
      return gitHubWriteJsonResponse(413, {
        ok: false,
        status: "failed",
        error: "file_too_large",
        workspacePath: `/${normalized.path}`,
        maxTextBytes: GITHUB_WORKSPACE_WRITE_MAX_TEXT_BYTES,
      }, cors.headers);
    }
    files.push({
      workspacePath: `/${normalized.path}`,
      repositoryPath: normalized.path,
      text,
    });
  }
  if (files.length < 1) {
    return gitHubWriteJsonResponse(400, { ok: false, status: "failed", error: "files_required" }, cors.headers);
  }
  const messageText = String(body?.message || "").trim();
  const message = messageText && messageText.length <= 160
    ? messageText
    : `agentic-graph workspace artifact ${files[0].repositoryPath}`;
  if (body?.dryRun === true) {
    return gitHubWriteJsonResponse(200, {
      ok: true,
      status: "dry_run",
      repository: `${config.owner}/${config.repo}`,
      branch: config.branch || null,
      files: files.map((file) => ({
        workspacePath: file.workspacePath,
        repositoryPath: file.repositoryPath,
        textBytes: new TextEncoder().encode(file.text).length,
      })),
    }, cors.headers);
  }
  try {
    const written = [];
    for (const file of files) {
      written.push(await putGitHubWorkspaceFile(config, file, message));
    }
    return gitHubWriteJsonResponse(200, {
      ok: true,
      status: "applied",
      repository: `${config.owner}/${config.repo}`,
      branch: config.branch || null,
      files: written,
    }, cors.headers);
  } catch (error) {
    const isGitHubError = error instanceof GitHubWorkspaceWriteError;
    return gitHubWriteJsonResponse(isGitHubError ? 424 : 500, {
      ok: false,
      status: "failed",
      error: isGitHubError
        ? error.code
        : error instanceof Error ? error.message : String(error || "github_write_failed"),
      ...(isGitHubError ? {
        upstreamStatus: error.upstreamStatus,
        upstreamMessage: error.upstreamMessage,
      } : {}),
    }, cors.headers);
  }
};
