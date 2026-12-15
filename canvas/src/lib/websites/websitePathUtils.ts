import { hashStringToHex } from '../hash/stringHash'

// Preserve slash-prefixed client routes while dropping ordinary in-page anchors.
const CLIENT_SIDE_ROUTE_HASH = /^#!?\/[^/?#][^#]*$/u

export const CLIENT_SIDE_ROUTE_HASH_PATTERN = CLIENT_SIDE_ROUTE_HASH.source

export const isClientSideRouteHash = (hash: string): boolean => CLIENT_SIDE_ROUTE_HASH.test(String(hash || ''))

export const safeWebsitePathSegment = (raw: string): string => {
  const s = String(raw || '').trim()
  if (!s) return 'item'
  const cleaned = s
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .replace(/[-.]+$/, '')
  const segment = cleaned.slice(0, 64).replace(/[.-]+$/, '') || 'item'
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment) ? '_' + segment : segment
}

export const hostFromUrl = (url: string): string => {
  try {
    return new URL(String(url || '')).host
  } catch {
    return ''
  }
}

export const websiteImportNodeTreePathFromUrl = (raw: string): string => {
  try {
    const url = new URL(String(raw || ''))
    if (!isClientSideRouteHash(url.hash)) return url.pathname || '/'
    const route = url.hash.replace(/^#!?\//u, '').split(/[?#]/u, 1)[0] || 'index'
    const leaf = route.split('/').filter(Boolean).map(safeWebsitePathSegment).join('-') || 'index'
    const pathnameParts = url.pathname.split('/').filter(Boolean)
    const pathnameLeaf = pathnameParts[pathnameParts.length - 1] || ''
    const folderParts = pathnameLeaf && /\.[a-z0-9]{1,12}$/iu.test(pathnameLeaf)
      ? pathnameParts.slice(0, -1)
      : pathnameParts
    const prefix = folderParts.map(safeWebsitePathSegment)
    return `/${[...prefix, '_hash_routes', leaf].join('/')}`
  } catch {
    return '/'
  }
}

export const resolveWebsiteImportNodeRelativeDocumentPath = (args: {
  nodeUrl: string
  nodePath?: string | null
}): string => {
  const url = (() => { try { return new URL(String(args.nodeUrl || '')) } catch { return null } })()
  const routePage = Boolean(url && isClientSideRouteHash(url.hash))
  const declared = String(args.nodePath || '').trim()
  const rawPath = routePage
    ? websiteImportNodeTreePathFromUrl(args.nodeUrl)
    : declared || url?.pathname || ''
  const parts = rawPath.split('/').filter(Boolean).map(safeWebsitePathSegment)
  const leaf = parts[parts.length - 1] || 'index'
  const folderParts = parts.slice(0, Math.max(0, parts.length - 1))
  const nameBase = leaf.replace(/\.md$/i, '') || 'index'
  // A pathname can represent many separately captured pages. Keep its query identity
  // in both workspace writes and the shared crawl-table links.
  const query = url?.search || ''
  const querySuffix = query ? `--${hashStringToHex(query)}` : ''
  const routeSuffix = routePage && url ? `--route-${hashStringToHex(url.hash)}` : ''
  return [...folderParts, `${nameBase}${querySuffix}${routeSuffix}.md`].join('/')
}

/** One portable bundle per HTTP source, independent of provider, title and import time. */
export function websiteSourceBundlePath(sourceUrl: string, parent = '/'): string {
  const url = new URL(sourceUrl)
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('A website source requires an HTTP URL.')
  url.hash = ''
  const leaf = safeWebsitePathSegment(url.pathname.split('/').filter(Boolean).pop() || 'index')
  const root = parent === '/' ? `/websites/${safeWebsitePathSegment(url.host)}` : parent
  return `${root}/${leaf}--${hashStringToHex(url.href)}`
}
