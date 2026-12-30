import {
  APP_BASE_PATH,
  agentReadyHomepageLinkHeaderValue,
  agentReadyMarkdownBody,
  ROOT_AGENT_READY_ROUTE_OWNER,
  markdownResponse,
  withAgentReadyRouteHeaders,
  wantsMarkdown,
} from "./agentic-graph-agent-ready-shared.mjs";

const ROOT_DESCRIPTION = "Agent-actionable chat-to-canvas knowledge graph workspace";
const ROOT_MOUNT_MARKUP = '<main id="root"></main>';
const ROOT_MOUNT_PATTERN = /<(?:main|div)\s+id=["']root["']\s*><\/(?:main|div)>/i;

const rootHtmlHeaders = () => ({
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, no-cache, no-transform, must-revalidate, max-age=0",
  "access-control-allow-origin": "*",
  "link": agentReadyHomepageLinkHeaderValue,
});

// The root serves the same app as /agentic-graph/, so it carries that page's security headers.
const APP_SHELL_SECURITY_HEADERS = Object.freeze([
  "content-security-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "permissions-policy",
  "referrer-policy",
  "strict-transport-security",
  "x-content-type-options",
  "x-dns-prefetch-control",
  "x-permitted-cross-domain-policies",
]);

const injectIntoHead = (html, markup) =>
  String(html || "").includes("</head>")
    ? String(html || "").replace("</head>", `${markup}</head>`)
    : `${String(html || "")}${markup}`;

const rewriteRootAppHtml = (html) => {
  let next = String(html || "").replace(ROOT_MOUNT_PATTERN, ROOT_MOUNT_MARKUP);
  if (/<meta\s+name=["']description["'][^>]*>/i.test(next)) {
    next = next.replace(
      /<meta\s+name=["']description["'][^>]*>/i,
      `<meta name="description" content="${ROOT_DESCRIPTION}" />`,
    );
  } else {
    next = injectIntoHead(next, `    <meta name="description" content="${ROOT_DESCRIPTION}" />\n`);
  }
  if (!/<link\s+rel=["']canonical["'][^>]*>/i.test(next)) {
    next = injectIntoHead(next, `    <link rel="canonical" href="${APP_BASE_PATH}/" />\n`);
  }
  if (!/<meta\s+name=["']x-agentic-graph-root-alias["'][^>]*>/i.test(next)) {
    next = injectIntoHead(
      next,
      `    <meta name="x-agentic-graph-root-alias" content="${APP_BASE_PATH}/" />\n`,
    );
  }
  return next;
};

const loadAgenticGraphAppShell = async (request) => {
  const appUrl = new URL(`${APP_BASE_PATH}/?agentReadyRootAlias=1`, request.url);
  const response = await fetch(appUrl, { headers: { accept: "text/html" } });
  if (!response.ok) {
    throw new Error(`canonical agentic-graph app shell returned HTTP ${response.status}`);
  }
  const html = rewriteRootAppHtml(await response.text());
  if (!html.includes(ROOT_MOUNT_MARKUP) || !html.includes(`${APP_BASE_PATH}/assets/`)) {
    throw new Error("canonical agentic-graph app shell is invalid");
  }
  const headers = new Headers(rootHtmlHeaders());
  for (const name of APP_SHELL_SECURITY_HEADERS) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(html, { status: 200, headers });
};

export async function onRequest(context) {
  const { request } = context;
  const method = String(request.method || "GET").toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return context.next();
  }

  if (wantsMarkdown(request)) {
    const markdown = withAgentReadyRouteHeaders(markdownResponse(agentReadyMarkdownBody), {
      owner: ROOT_AGENT_READY_ROUTE_OWNER,
      tag: "root-homepage-markdown",
    });
    if (method === "HEAD") {
      return new Response(null, markdown);
    }
    return markdown;
  }

  const html = withAgentReadyRouteHeaders(await loadAgenticGraphAppShell(request), {
    owner: ROOT_AGENT_READY_ROUTE_OWNER,
    tag: "root-homepage-html",
  });
  if (method === "HEAD") return new Response(null, html);
  return html;
}
