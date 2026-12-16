import { discoverAuthenticatedWebsitePages } from '@/features/markdown-workspace/workspaceImport/apiNativeWebsiteCrawl'

export type WebsiteDiscoveredPage = { url: string; path: string; title?: string }
export type WebsiteSelectionFolder = { name: string; path: string; folders: WebsiteSelectionFolder[]; pages: WebsiteDiscoveredPage[] }

type WebsiteAuthenticatedDiscovery = Awaited<ReturnType<typeof discoverAuthenticatedWebsitePages>>
type WebsiteDiscoveryDependencies = {
  fetch: typeof fetch
  discoverAuthenticated: typeof discoverAuthenticatedWebsitePages
}

export const DEFAULT_WEBSITE_PAGE_SELECTION_LIMIT = 10
const MAIN_PAGE_NAMES = ['about', 'products', 'services', 'solutions', 'pricing', 'features', 'contact', 'faq', 'help', 'docs', 'company']

/** Select a small, stable set of likely navigation pages as the starting point for website knowledge import. */
export function selectDefaultWebsitePageUrls(pages: WebsiteDiscoveredPage[], rootUrl: string, limit = DEFAULT_WEBSITE_PAGE_SELECTION_LIMIT): string[] {
  const root = new URL(rootUrl)
  const normalizedRootPath = root.pathname.replace(/\/+$/u, '') || '/'
  const unique = new Map<string, { url: string; path: string; group: number; priority: number; depth: number }>()
  for (const page of pages.slice(0, 2_000)) {
    try {
      const url = new URL(page.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== root.origin) continue
      const path = url.pathname
      const normalizedPath = path.replace(/\/+$/u, '') || '/'
      const segments = normalizedPath.split('/').filter(Boolean)
      const isEntry = normalizedPath === normalizedRootPath
      const mainIndex = segments.length === 1 ? MAIN_PAGE_NAMES.indexOf(segments[0]!.toLowerCase()) : -1
      const group = isEntry ? 0 : mainIndex >= 0 ? 1 : segments.length <= 1 ? 2 : 3
      const item = { url: url.href, path, group, priority: mainIndex < 0 ? 0 : mainIndex, depth: segments.length + (url.search ? 1 : 0) }
      if (!unique.has(item.url)) unique.set(item.url, item)
    } catch { /* Malformed discovery entries are excluded from the default selection. */ }
  }
  const ordered = [...unique.values()].sort((a, b) => a.group - b.group || a.priority - b.priority || a.depth - b.depth || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.url < b.url ? -1 : 1))
  const cap = Math.max(0, Math.min(DEFAULT_WEBSITE_PAGE_SELECTION_LIMIT, Number.isInteger(limit) ? limit : DEFAULT_WEBSITE_PAGE_SELECTION_LIMIT))
  return ordered.slice(0, cap).map(page => page.url)
}

export function buildWebsiteSelectionTree(pages: WebsiteDiscoveredPage[]): WebsiteSelectionFolder {
  const root: WebsiteSelectionFolder = { name: '/', path: '/', folders: [], pages: [] }
  for (const page of pages) {
    const segments = new URL(page.url).pathname.split('/').filter(Boolean)
    segments.pop()
    let folder = root
    for (const segment of segments) {
      const path = `${folder.path}${segment}/`
      let child = folder.folders.find(item => item.path === path)
      if (!child) {
        child = { name: segment, path, folders: [], pages: [] }
        folder.folders.push(child)
      }
      folder = child
    }
    folder.pages.push(page)
  }
  const sort = (folder: WebsiteSelectionFolder) => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name))
    folder.pages.sort((a, b) => a.path.localeCompare(b.path) || a.url.localeCompare(b.url))
    folder.folders.forEach(sort)
  }
  sort(root)
  return root
}

export function websiteFolderUrls(folder: WebsiteSelectionFolder): string[] {
  return [...folder.pages.map(page => page.url), ...folder.folders.flatMap(websiteFolderUrls)]
}

export async function discoverWebsitePages(rootUrl: string, url: string, signal: AbortSignal,
  dependencies: Partial<WebsiteDiscoveryDependencies> = {}): Promise<{
  pages: WebsiteDiscoveredPage[]
  limited: boolean
  authenticatedBrowserSession?: boolean
  browserSessionId?: string
}> {
  const request = dependencies.fetch ?? fetch
  const discoverAuthenticated = dependencies.discoverAuthenticated ?? discoverAuthenticatedWebsitePages
  let serverError: Error
  let emptyServerResult: { pages: WebsiteDiscoveredPage[]; limited: boolean } | null = null
  try {
    const response = await request('/__website_import/discover', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rootUrl, url }),
    })
    const result = await response.json()
    if (!response.ok || result.ok !== true || !Array.isArray(result.pages)) {
      throw new Error(result.error || `Discovery failed (HTTP ${response.status})`)
    }
    if (result.pages.length > 0) return { pages: result.pages, limited: result.limited === true }
    emptyServerResult = { pages: result.pages, limited: result.limited === true }
    serverError = new Error('No website page or sitemap URLs were found')
  } catch (error) {
    if (signal.aborted) throw error
    serverError = error instanceof Error ? error : new Error(String(error))
  }

  signal.throwIfAborted()
  const authenticated: WebsiteAuthenticatedDiscovery = await discoverAuthenticated({ rootUrl, url, signal })
  if (authenticated) {
    return { pages: authenticated.pages, limited: authenticated.limited, authenticatedBrowserSession: true,
      browserSessionId: authenticated.browserSessionId }
  }
  if (emptyServerResult) return emptyServerResult
  throw serverError
}
