import { CANONICAL_MIRROR_NAMESPACE, LEGACY_PRODUCT_NAMESPACES } from './mirror-namespace-contract.mjs'
import { XR_V2_CANONICAL_REDIRECT, XR_V2_ROOT_REDIRECT } from './xr-v2/production-publish-contract.mjs'

import { isWildcardRedirect } from './lib/pages-rule-limits.mjs'
import { sheetsRedirects } from './production-sheets.mjs'

const GENERATED_EXACT_START = '# BEGIN agentic-graph generated exact routes'
const GENERATED_EXACT_END = '# END agentic-graph generated exact routes'
const GENERATED_NAMESPACE_START = '# BEGIN agentic-graph generated namespace routes'
const GENERATED_NAMESPACE_END = '# END agentic-graph generated namespace routes'
const GENERATED_REDIRECTS_START = '# BEGIN agentic-graph generated top-level file routes'
const GENERATED_REDIRECTS_END = '# END agentic-graph generated top-level file routes'
const obsoleteRedirectLines = new Set([
  '/ /content/agentic-graph/index.html 200', '/index.html /content/agentic-graph/index.html 200',
  '/hackamap /hackamap/ 301', '/hackamap/ /content/hackamap/index.html 200',
  '/hackamap/* /content/hackamap/:splat 200', '/user-secrets*.json /404 404',
  '/content/singabldr/user-secrets*.json /404 404',
])
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const blockRegex = (start, end) => new RegExp(`${escapeRegExp(start)}[\\s\\S]*?${escapeRegExp(end)}\\n?`, 'g')
const isManagedRoute = line => {
  const source = line.split(/\s/, 1)[0]
  if (source === '/agentic-sheets' || source.startsWith('/agentic-sheets/')
    || source === '/content/agentic-sheets' || source.startsWith('/content/agentic-sheets/')) return true
  if (source === '/GameXR' || source === '/GameXR/*') return true
  if (/^\/(?:content\/)?MiaoXYZ(?:\/|$)/u.test(source)) return true
  if (source === '/agentic-base' || source.startsWith('/agentic-base/')
    || source === '/content/agentic-base' || source.startsWith('/content/agentic-base/')) return true
  if (source === '/agentic-gateway' || source.startsWith('/agentic-gateway/')
    || source === '/content/agentic-gateway' || source.startsWith('/content/agentic-gateway/')) return true
  return [CANONICAL_MIRROR_NAMESPACE, ...LEGACY_PRODUCT_NAMESPACES].some(namespace =>
    [ `/${namespace}`, `/content/${namespace}` ].some(prefix =>
      source === prefix || source.startsWith(`${prefix}/`)))
}

const stripManagedNamespaceRoutes = existing => existing
  .replace(blockRegex(GENERATED_EXACT_START, GENERATED_EXACT_END), '')
  .replace(blockRegex(GENERATED_NAMESPACE_START, GENERATED_NAMESPACE_END), '')
  .replace(blockRegex(GENERATED_REDIRECTS_START, GENERATED_REDIRECTS_END), '')
  .split('\n')
  .filter(line => !obsoleteRedirectLines.has(line.trim()))
  .filter(line => !isManagedRoute(line.trim()))
  .filter(line => !/^\/agentic-graph\/\*\.(?:js|mjs|css|svg|ico|json|wasm|txt|webmanifest|map)\s/.test(line.trim()))
  .join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd()

export const buildAgenticGraphRedirects = ({ existing, rootFiles }) => {
  const canonicalBase = `/${CANONICAL_MIRROR_NAMESPACE}`
  const namespaceLines = [
    '/81rv10 /81rv10/ 308',
    '/pitch/agentic-drone-as-a-service /pitch/agentic-drone-as-a-service/ 308',
    // Root-owner projection of GameXR/deployment/cloudflare/redirects.fragment.
    '/GameXR /gamexr/ 301', '/GameXR/* /gamexr/:splat 301',
    ...LEGACY_PRODUCT_NAMESPACES.flatMap(namespace => [
      `/${namespace} ${canonicalBase} 301`, `/${namespace}/ ${canonicalBase}/ 301`,
      `/${namespace}/* ${canonicalBase}/:splat 301`,
      `/content/${namespace} ${canonicalBase} 301`, `/content/${namespace}/* ${canonicalBase}/:splat 301`,
    ]),
    `${canonicalBase} /content/agentic-graph/index.html 200`,
    `${canonicalBase}/assets/* /content/agentic-graph/assets/:splat 200`,
    `${canonicalBase}/vendor/* /content/agentic-graph/vendor/:splat 200`,
    `${canonicalBase}/imports/* /content/agentic-graph/imports/:splat 200`,
    '/content/agentic-graph /agentic-graph 301', '/content/agentic-graph/ /agentic-graph/ 301',
    ...sheetsRedirects,
    '/agentic-base /agentic-base/ 301',
    '/agentic-base/ /content/agentic-base/index.html 200',
    '/agentic-base/* /content/agentic-base/:splat 200',
    '/content/agentic-base /agentic-base/ 301',
    '/content/agentic-base/ /agentic-base/ 301',
    '/content/agentic-base/* /agentic-base/:splat 301',
    '/agentic-gateway /agentic-gateway/ 301',
    '/agentic-gateway/ /content/agentic-gateway/index.html 200',
    '/agentic-gateway/* /content/agentic-gateway/:splat 200',
    '/content/agentic-gateway /agentic-gateway/ 301',
    '/content/agentic-gateway/ /agentic-gateway/ 301',
    '/content/agentic-gateway/* /agentic-gateway/:splat 301',
  ]
  const generatedLines = [
    XR_V2_ROOT_REDIRECT, XR_V2_CANONICAL_REDIRECT,
    `${canonicalBase}/share/* ${canonicalBase}/share/:splat 200`,
    `${canonicalBase}/doc/* ${canonicalBase}/doc/:splat 200`,
    `${canonicalBase}/doc-default/* ${canonicalBase}/doc-default/:splat 200`,
    `${canonicalBase}/mcp ${canonicalBase}/mcp 200`, `${canonicalBase}/health ${canonicalBase}/health 200`,
    `${canonicalBase}/robots.txt ${canonicalBase}/robots.txt 200`, `${canonicalBase}/sitemap.xml ${canonicalBase}/sitemap.xml 200`,
    `${canonicalBase}/.well-known/* ${canonicalBase}/.well-known/:splat 200`,
    ...rootFiles.map(relativePath => `${canonicalBase}/${relativePath} /content/agentic-graph/${relativePath} 200`),
    `${canonicalBase}/ /content/agentic-graph/index.html 200`, `${canonicalBase}/* /content/agentic-graph/index.html 200`,
    '/MiaoXYZ /content/MiaoXYZ/index.html 200',
    '/MiaoXYZ/ /content/MiaoXYZ/index.html 200',
    '/MiaoXYZ/* /content/MiaoXYZ/:splat 200',
    '/content/MiaoXYZ /MiaoXYZ 301', '/content/MiaoXYZ/ /MiaoXYZ/ 301',
    '/content/MiaoXYZ/* /MiaoXYZ/:splat 301',
  ]
  const prefix = stripManagedNamespaceRoutes(existing)
  // Exact routes come first: after any wildcard they would count towards the
  // Cloudflare Pages limit of 100, and later rules would be silently ignored.
  const block = (start, lines, end) => [start, ...lines, end].join('\n')
  const exact = [...namespaceLines, ...generatedLines].filter(line => !isWildcardRedirect(line))
  return `${[
    block(GENERATED_EXACT_START, exact, GENERATED_EXACT_END),
    ...(prefix ? [prefix] : []),
    `${block(GENERATED_NAMESPACE_START, namespaceLines.filter(isWildcardRedirect), GENERATED_NAMESPACE_END)}\n${
      block(GENERATED_REDIRECTS_START, generatedLines.filter(isWildcardRedirect), GENERATED_REDIRECTS_END)}`,
  ].join('\n\n')}\n`
}
