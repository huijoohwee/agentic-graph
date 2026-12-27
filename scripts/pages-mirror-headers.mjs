import { AGENTIC_GRAPH_CSP } from '../cloudflare/pages/agentic-graph-security-headers.mjs'
import { formatContentSecurityPolicyHeader, validateContentSecurityPolicy } from 'agentic-os/content-security-policy'

import { sheetsHeaders } from './production-sheets.mjs'

const GENERATED_AGENT_HEADERS_START = '# BEGIN agentic-graph generated agent-ready headers'
const GENERATED_AGENT_HEADERS_END = '# END agentic-graph generated agent-ready headers'
const GENERATED_APP_SHELL_HEADERS_START = '# BEGIN agentic-graph generated app-shell cache headers'
const GENERATED_APP_SHELL_HEADERS_END = '# END agentic-graph generated app-shell cache headers'
const GENERATED_AGENT_HOMEPAGE_HEADERS_START = '# BEGIN agentic-graph generated homepage discovery headers'
const GENERATED_AGENT_HOMEPAGE_HEADERS_END = '# END agentic-graph generated homepage discovery headers'
const GENERATED_XR_RUNTIME_HEADERS_START = '# BEGIN agentic-graph generated XR runtime permissions headers'
const GENERATED_XR_RUNTIME_HEADERS_END = '# END agentic-graph generated XR runtime permissions headers'
const GENERATED_GRAPH_CSP_HEADERS_START = '# BEGIN agentic-graph generated production CSP headers'
const GENERATED_GRAPH_CSP_HEADERS_END = '# END agentic-graph generated production CSP headers'
const GENERATED_GATEWAY_CSP_HEADERS_START = '# BEGIN agentic-gateway generated production CSP headers'
const GENERATED_GATEWAY_CSP_HEADERS_END = '# END agentic-gateway generated production CSP headers'
export const AGENTIC_GATEWAY_CSP = validateContentSecurityPolicy("default-src 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; img-src 'self'")
const XR_RUNTIME_PERMISSIONS_POLICY = 'accelerometer=(self), autoplay=(self), camera=(self), clipboard-read=(), clipboard-write=(), display-capture=(self), geolocation=(), gyroscope=(self), magnetometer=(self), microphone=(self), payment=(), usb=(), xr-spatial-tracking=(self)'
export { AGENTIC_GRAPH_CSP }

const escapedBlock = marker => marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const replaceOrAppendBlock = (existing, start, end, block) => {
  const blockPattern = new RegExp(`${escapedBlock(start)}[\\s\\S]*?${escapedBlock(end)}`)
  if (blockPattern.test(existing)) return existing.replace(blockPattern, block)
  const trimmed = existing.endsWith('\n') ? existing.trimEnd() : existing
  return `${trimmed}\n\n${block}\n`
}
const removeGeneratedBlock = (existing, start, end) => existing
  .replace(new RegExp(`${escapedBlock(start)}[\\s\\S]*?${escapedBlock(end)}\\n?`), '')
  .replace(/\n{3,}/g, '\n\n')

const readMigratedContentPolicyBlocks = existing => {
  let route = ''
  const policies = []
  for (const line of existing.split('\n')) {
    if (/^\S/.test(line) && !line.startsWith('#')) route = line.trim()
    const header = line.match(/^[ \t]+(![ \t]+)?(Content-Security-Policy(?:-Report-Only)?)(?::[ \t]*(.*))?$/i)
    const product = route.match(/^\/(content\/)?(agentic-graph|agenticgraph|knowgrph)(?=\/|\*|$)/)
    if (header && product && (header[1] || header[3] !== undefined)) {
      policies.push({ route, line, name: header[2].toLowerCase(), detached: !!header[1], value: (header[3] || '').trim(), product })
    }
  }
  const canonical = new Set(policies.filter(p => p.product[2] === 'agentic-graph').map(p => `${p.route}\n${p.name}`))
  const emitted = new Map(), blocks = new Map()
  for (const policy of policies) {
    if (policy.product[2] === 'agentic-graph') continue
    const target = policy.route.replace(policy.product[0], `/${policy.product[1] || ''}agentic-graph`)
    const ownerKey = `${target}\n${policy.name}`
    const key = `${ownerKey}\n${policy.detached}`
    if (canonical.has(ownerKey)) continue
    if (emitted.has(key)) {
      if (emitted.get(key) !== policy.value) throw new Error(`conflicting legacy content policies for ${target}: ${policy.name}`)
      continue
    }
    emitted.set(key, policy.value)
    if (!blocks.has(target)) blocks.set(target, [])
    blocks.get(target).push(policy.line)
  }
  return [...blocks].map(([target, lines]) => [target, ...lines].join('\n'))
}

const stripLegacyProductNamespaceHeaderBlocks = existing => {
  const policies = readMigratedContentPolicyBlocks(existing)
  const stripped = existing
    .replace(
      /# BEGIN (?:agenticgraph|knowgrph) generated [^\n]+\n[\s\S]*?# END (?:agenticgraph|knowgrph) generated [^\n]+\n?/g,
      '',
    )
    .split(/(?=^(?:\/|https?:\/\/|# BEGIN ))/m)
    .filter(block => !/^\/(?:content\/)?(?:agenticgraph|knowgrph)(?:\/|\*|\s|$)/.test(block))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()

  return [stripped, ...policies].filter(Boolean).join('\n\n')
}

const stripCanonicalGraphCsp = existing => {
  let route = ''
  return existing.split('\n').filter(line => {
    if (/^\S/.test(line) && !line.startsWith('#')) route = line.trim()
    if (route !== '/agentic-graph/*') return true
    return !/^[ \t]+(?:![ \t]+)?Content-Security-Policy(?:-Report-Only)?(?::|$)/i.test(line)
  }).join('\n').replace(/\n{3,}/g, '\n\n')
}

export const buildAgentReadyHeaders = ({
  existing,
  artifacts,
  agentReadyHomepageLinkHeaderValue,
  productionRuntimeReadinessHeaderLines,
}) => {
  const isAgentSkillMarkdown = relativePath =>
    relativePath.startsWith('.well-known/agent-skills/') && relativePath.endsWith('.md')
  const artifactEntries = Object.entries(artifacts)
  const wellKnownEntries = artifactEntries.filter(([relativePath]) => relativePath.startsWith('.well-known/'))
  const compactWellKnownHeaders = wellKnownEntries.length > 0
  const skillMarkdownEntries = artifactEntries.filter(([relativePath]) => isAgentSkillMarkdown(relativePath))
  const skillMarkdownContentTypes = new Set(skillMarkdownEntries.map(([, artifact]) => artifact.contentType))
  const collapseSkillMarkdown = skillMarkdownEntries.length > 0 && skillMarkdownContentTypes.size === 1
  const exactArtifactEntries = artifactEntries.filter(([relativePath]) =>
    (!compactWellKnownHeaders || !relativePath.startsWith('.well-known/'))
    && (!collapseSkillMarkdown || !isAgentSkillMarkdown(relativePath)),
  )
  const wellKnownContentTypeOverrides = compactWellKnownHeaders
    ? wellKnownEntries.filter(([, artifact]) => artifact.contentType !== 'application/json; charset=utf-8')
    : []
  const exactWellKnownContentTypeOverrides = collapseSkillMarkdown
    ? wellKnownContentTypeOverrides.filter(([relativePath]) => !isAgentSkillMarkdown(relativePath))
    : wellKnownContentTypeOverrides
  const staticArtifactBlock = [
    GENERATED_AGENT_HEADERS_START,
    ...(compactWellKnownHeaders ? [
      '/.well-known/*',
      '  Content-Type: application/json; charset=utf-8',
      '  Cache-Control: public, max-age=3600',
      ...exactWellKnownContentTypeOverrides.flatMap(([relativePath, artifact]) => [
        `/${relativePath}`,
        '  ! Content-Type',
        `  Content-Type: ${artifact.contentType}`,
      ]),
      ...(collapseSkillMarkdown ? [
        '/.well-known/agent-skills/*.md',
        '  ! Content-Type',
        `  Content-Type: ${[...skillMarkdownContentTypes][0]}`,
      ] : []),
    ] : []),
    ...exactArtifactEntries.flatMap(([relativePath, artifact]) => [
      `/${relativePath}`,
      `  Content-Type: ${artifact.contentType}`,
      '  Cache-Control: public, max-age=3600',
    ]),
    GENERATED_AGENT_HEADERS_END,
  ].join('\n')
  const runtimeReadinessLines = compactWellKnownHeaders
    ? productionRuntimeReadinessHeaderLines.flatMap(line => line === '/.well-known/runtime-readiness.json'
      ? [line, '  ! Content-Type', '  ! Cache-Control']
      : [line])
    : productionRuntimeReadinessHeaderLines
  const appShellHeaderBlock = [
    GENERATED_APP_SHELL_HEADERS_START,
    ...runtimeReadinessLines,
    ...sheetsHeaders,
    '/pitch/agentic-drone-as-a-service/*',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '  X-Content-Type-Options: nosniff',
    ...['/81rv10', '/81rv10/', '/81rv10/index.html'].flatMap(route => [
      route,
      '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
      '  X-Agentic-Graph-Product-Entry: 81rv10',
    ]),
    '/content/agentic-graph/index.html',
    '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
    '/content/agentic-graph/manifest.webmanifest',
    '  Cache-Control: no-store, no-cache, must-revalidate, max-age=0',
    '/content/agentic-graph/sw.js',
    '  Cache-Control: no-store, no-cache, must-revalidate, max-age=0',
    // Pages rewrites the public Base aliases to these content targets before
    // applying headers, so define each mutable file once. Fingerprinted assets
    // continue to use the shared /content/*/assets/* cache rule.
    ...[
      '/content/agentic-base/index.html',
      '/content/agentic-base/manifest.webmanifest',
      '/content/agentic-base/sw.js',
    ].flatMap(route => [
      route,
      '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
      '  X-Content-Type-Options: nosniff',
    ]),
    ...[
      '/content/agentic-gateway/index.html',
      '/content/agentic-gateway/manifest.webmanifest',
      '/content/agentic-gateway/sw.js',
      '/agentic-gateway/',
      '/agentic-gateway/index.html',
      '/agentic-gateway/manifest.webmanifest',
      '/agentic-gateway/sw.js',
    ].flatMap(route => [
      route,
      '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
      '  X-Content-Type-Options: nosniff',
      // Pages keeps only the last block for a path, so every header goes in this one.
      ...(route.endsWith('/sw.js') ? ['  Service-Worker-Allowed: /agentic-gateway/'] : []),
    ]),
    ...['/content/agentic-gateway/*', '/agentic-gateway/*'].flatMap(route => [
      route,
      '  Cache-Control: public, max-age=0, must-revalidate',
      '  X-Content-Type-Options: nosniff',
      formatContentSecurityPolicyHeader('enforce', AGENTIC_GATEWAY_CSP),
    ]),
    ...['/content/agentic-gateway/LICENSE', '/agentic-gateway/LICENSE'].flatMap(route => [
      route,
      '  Content-Type: text/plain; charset=utf-8',
    ]),
    ...['/content/agentic-graph/agentic-graph-chat-stream-sw.js', '/agentic-graph/agentic-graph-chat-stream-sw.js', '/content/agentic-graph/agentic-graph-service-worker-revision.js', '/agentic-graph/agentic-graph-service-worker-revision.js'].flatMap(route => [route, '  Cache-Control: no-store, no-cache, must-revalidate, max-age=0']),
    '/agentic-graph',
    '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
    '/agentic-graph/',
    '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
    '/agentic-graph/index.html',
    '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
    '/agentic-graph/manifest.webmanifest',
    '  Cache-Control: no-store, no-cache, must-revalidate, max-age=0',
    '/agentic-graph/sw.js',
    '  Cache-Control: no-store, no-cache, must-revalidate, max-age=0',
    GENERATED_APP_SHELL_HEADERS_END,
  ].join('\n')
  const homepageHeaderBlock = [
    GENERATED_AGENT_HOMEPAGE_HEADERS_START,
    '/',
    `  Link: ${agentReadyHomepageLinkHeaderValue}`,
    GENERATED_AGENT_HOMEPAGE_HEADERS_END,
  ].join('\n')
  const xrRuntimeHeaderBlock = [
    GENERATED_XR_RUNTIME_HEADERS_START,
    ...['/agentic-graph/*', '/content/agentic-graph/*', '/81rv10/*'].flatMap(route => [
      route,
      '  ! Permissions-Policy',
      `  Permissions-Policy: ${XR_RUNTIME_PERMISSIONS_POLICY}`,
    ]),
    GENERATED_XR_RUNTIME_HEADERS_END,
  ].join('\n')
  const graphCspHeaderBlock = [
    GENERATED_GRAPH_CSP_HEADERS_START,
    '/agentic-graph/*',
    formatContentSecurityPolicyHeader('enforce', AGENTIC_GRAPH_CSP),
    GENERATED_GRAPH_CSP_HEADERS_END,
  ].join('\n')
  let next = removeGeneratedBlock(
    stripCanonicalGraphCsp(stripLegacyProductNamespaceHeaderBlocks(existing)),
    GENERATED_GATEWAY_CSP_HEADERS_START,
    GENERATED_GATEWAY_CSP_HEADERS_END,
  ).replace(
    /^\/content\/agentic-graph\/index\.html\n  Cache-Control: .*?\n(?:\n)?^\/agentic-graph\n  Cache-Control: .*?\n(?:\n)?^\/agentic-graph\/\n  Cache-Control: .*?\n(?:\n)?^\/agentic-graph\/index\.html\n  Cache-Control: .*?\n(?:\n)?/gm,
    '',
  ).replace(
    /^\/content\/agentic-graph\/manifest\.webmanifest\n  Cache-Control: .*?\n(?:\n)?^\/content\/agentic-graph\/sw\.js\n  Cache-Control: .*?\n(?:\n)?^\/agentic-graph\/manifest\.webmanifest\n  Cache-Control: .*?\n(?:\n)?^\/agentic-graph\/sw\.js\n  Cache-Control: .*?\n(?:\n)?/gm,
    '',
  )
  next = replaceOrAppendBlock(next, GENERATED_AGENT_HEADERS_START, GENERATED_AGENT_HEADERS_END, staticArtifactBlock)
  next = replaceOrAppendBlock(next, GENERATED_APP_SHELL_HEADERS_START, GENERATED_APP_SHELL_HEADERS_END, appShellHeaderBlock)
  next = replaceOrAppendBlock(next, GENERATED_XR_RUNTIME_HEADERS_START, GENERATED_XR_RUNTIME_HEADERS_END, xrRuntimeHeaderBlock)
  next = replaceOrAppendBlock(next, GENERATED_GRAPH_CSP_HEADERS_START, GENERATED_GRAPH_CSP_HEADERS_END, graphCspHeaderBlock)
  return replaceOrAppendBlock(next, GENERATED_AGENT_HOMEPAGE_HEADERS_START, GENERATED_AGENT_HOMEPAGE_HEADERS_END, homepageHeaderBlock).trimEnd() + '\n'
}
