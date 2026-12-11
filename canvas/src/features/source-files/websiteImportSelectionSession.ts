import { create } from 'zustand'
import { requestMarkdownExplorerSourceFilesOpen } from '@/features/markdown/ui/useMarkdownExplorerSectionCollapseState'
import { openMarkdownWorkspaceEditorPane } from '@/features/workspace-table/workspaceEditorPane'
import { useGraphStore } from '@/hooks/useGraphStore'
import { discoverWebsitePages, selectDefaultWebsitePageUrls, type WebsiteDiscoveredPage } from '@/lib/websites/websiteImportSelection'

export type WebsiteSelectionSession = {
  id: number
  url: string
  sourcePath?: string
  pages: WebsiteDiscoveredPage[]
  selected: Set<string>
  visited: Set<string>
  busy: boolean
  error: string
  limited: boolean
  query: string
  visibleCount?: number
  restored?: boolean
  importing?: boolean
  importingUrl?: string
  selectAllOnDiscover?: boolean
  authenticatedBrowserSession?: boolean
  browserSessionId?: string
}

type SelectionState = { session: WebsiteSelectionSession | null; recoveryError: string }
type SavedSelection = { version: 1; url: string; sourcePath?: string; pages: WebsiteDiscoveredPage[]; selected: string[]; visited: string[]; limited: boolean; query: string; authenticatedBrowserSession?: boolean; browserSessionId?: string }
const draftKey = 'kg:website-import-selection:v1'
const maxDraftBytes = 256 * 1024
export const useWebsiteImportSelectionSession = create<SelectionState>(() => ({ session: null, recoveryError: '' }))
let sequence = 0
let controller: AbortController | null = null
let resolveSelection: ((urls: string[] | null) => void) | null = null

function draftStorage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

function writeDraft(session: WebsiteSelectionSession | null): string {
  if (!session) return ''
  const storage = draftStorage()
  if (!storage) return 'Browser storage is unavailable; this selection cannot be resumed after restart.'
  const saved: SavedSelection = { version: 1, url: session.url, sourcePath: session.sourcePath, pages: session.pages,
    selected: [...session.selected], visited: [...session.visited], limited: session.limited, query: session.query,
    ...(session.authenticatedBrowserSession ? { authenticatedBrowserSession: true } : {}),
    ...(session.browserSessionId ? { browserSessionId: session.browserSessionId } : {}) }
  const json = JSON.stringify(saved)
  if (new TextEncoder().encode(json).byteLength > maxDraftBytes) {
    clearDraft()
    return 'This selection is too large to resume after restart; import or narrow it before leaving.'
  }
  try { storage.setItem(draftKey, json); return '' }
  catch { clearDraft(); return 'Browser storage could not save this selection for restart.' }
}

function clearDraft() {
  try { draftStorage()?.removeItem(draftKey) } catch { /* A blocked browser store cannot contain a new draft. */ }
}

/** Restore discovered pages and selection; no network request or import occurs on startup. */
export function restoreWebsiteImportSelectionDraft() {
  if (useWebsiteImportSelectionSession.getState().session) return
  const storage = draftStorage()
  if (!storage) return
  try {
    const raw = storage.getItem(draftKey)
    if (!raw) return
    if (new TextEncoder().encode(raw).byteLength > maxDraftBytes) throw new Error('Saved selection exceeds the local size limit.')
    const saved = JSON.parse(raw) as SavedSelection
    const root = new URL(saved.url)
    if (saved.version !== 1 || !['http:', 'https:'].includes(root.protocol) || !Array.isArray(saved.pages)
      || saved.pages.length > 2_000 || !Array.isArray(saved.selected) || !Array.isArray(saved.visited)
      || typeof saved.query !== 'string' || saved.query.length > 500
      || (saved.authenticatedBrowserSession !== undefined && typeof saved.authenticatedBrowserSession !== 'boolean')
      || (saved.browserSessionId !== undefined && (typeof saved.browserSessionId !== 'string' || !saved.browserSessionId.trim() || saved.browserSessionId.length > 256))
      || (saved.sourcePath !== undefined && (typeof saved.sourcePath !== 'string' || !saved.sourcePath.startsWith('/')))) throw new Error('Saved selection is invalid.')
    const pages = saved.pages.map(page => {
      if (typeof page?.url !== 'string' || typeof page.path !== 'string' || page.url.length > 4096 || page.path.length > 4096
        || (page.title !== undefined && (typeof page.title !== 'string' || page.title.length > 4096))) throw new Error('Saved page is invalid.')
      const url = new URL(page.url)
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Saved page URL is invalid.')
      return { url: url.href, path: page.path, title: page.title }
    })
    const allowed = new Set(pages.map(page => page.url))
    const selected = saved.selected.map(url => new URL(url).href)
    if (selected.length > 500 || selected.some(url => !allowed.has(url)) || saved.visited.length > 2_000
      || saved.visited.some(url => typeof url !== 'string' || !['http:', 'https:'].includes(new URL(url).protocol))) throw new Error('Saved page selection is invalid.')
    controller?.abort(); controller = null
    resolveSelection?.(null); resolveSelection = null
    useWebsiteImportSelectionSession.setState({ session: { id: ++sequence, url: root.href, sourcePath: saved.sourcePath,
      pages, selected: new Set(selected), visited: new Set(saved.visited), busy: false, error: '', limited: saved.limited === true,
      query: saved.query, restored: true, authenticatedBrowserSession: saved.authenticatedBrowserSession === true,
      ...(saved.browserSessionId ? { browserSessionId: saved.browserSessionId } : {}) }, recoveryError: '' })
  } catch {
    clearDraft()
    useWebsiteImportSelectionSession.setState({ recoveryError: 'The saved page selection could not be restored. Find pages again to continue.' })
  }
}

function updateSession(id: number, update: (session: WebsiteSelectionSession) => WebsiteSelectionSession) {
  const session = useWebsiteImportSelectionSession.getState().session
  if (session?.id !== id) return
  const next = update(session)
  useWebsiteImportSelectionSession.setState({ session: next, recoveryError: writeDraft(next) })
}

function describeInventoryPersistenceFailure(failure: unknown): string {
  const message = String((failure as Error)?.message || failure || '').trim()
  return message || 'The local discovery cache could not be updated.'
}

export function finishWebsiteImportSelection(urls: string[] | null) {
  controller?.abort()
  controller = null
  const resolve = resolveSelection
  resolveSelection = null
  const current = useWebsiteImportSelectionSession.getState().session
  const retained = urls?.length && current ? { ...current, selected: new Set(urls), busy: false, importing: true, restored: true } : null
  if (!retained) clearDraft()
  useWebsiteImportSelectionSession.setState({ session: retained, recoveryError: writeDraft(retained) })
  resolve?.(urls)
}

/** Cancel pending work without removing the discovered inventory from Source Files. */
export function cancelWebsiteImportSelection() {
  const current = useWebsiteImportSelectionSession.getState().session
  if (!current || current.importing) return
  controller?.abort(); controller = null
  const resolve = resolveSelection
  resolveSelection = null
  const retained = { ...current, id: ++sequence, selected: new Set<string>(), busy: false,
    error: '', restored: true, selectAllOnDiscover: false }
  useWebsiteImportSelectionSession.setState({ session: retained, recoveryError: writeDraft(retained) })
  resolve?.(null)
}

export async function discoverWebsiteSelection(url: string, selectAllOnDiscover = false) {
  const session = useWebsiteImportSelectionSession.getState().session
  if (!session) return
  controller?.abort()
  const active = new AbortController()
  controller = active
  updateSession(session.id, current => ({ ...current, busy: true, error: '', selectAllOnDiscover: current.selectAllOnDiscover || selectAllOnDiscover }))
  try {
    const result = await discoverWebsitePages(session.url, url, active.signal)
    if (active.signal.aborted) return
    let pagesForInventory: WebsiteDiscoveredPage[] = []
    updateSession(session.id, current => {
      const merged = new Map(current.pages.map(page => [page.url, page]))
      result.pages.forEach(page => merged.set(page.url, page))
      const pages = [...merged.values()].slice(0, 2_000)
      pagesForInventory = pages
      return { ...current, pages,
        authenticatedBrowserSession: result.authenticatedBrowserSession === true,
        browserSessionId: result.browserSessionId,
        selected: current.selectAllOnDiscover ? new Set([...current.selected, ...pages.map(page => page.url)].slice(0, 500))
          : current.selected.size ? current.selected : new Set(selectDefaultWebsitePageUrls(pages, current.url)),
        selectAllOnDiscover: false,
        error: current.selectAllOnDiscover && !result.pages.length ? 'No linked pages were found. Try the source link or a different website file.' : '',
        visited: new Set([...current.visited, url]), limited: current.limited || result.limited || merged.size > 2_000 }
    })
    if (pagesForInventory.length) {
      void (async () => {
        try {
          const { getWorkspaceFs } = await import('@/features/workspace-fs/workspaceFs')
          const { persistImportInventory } = await import('@/features/workspace-fs/importInventoryPersistence')
          await persistImportInventory(await getWorkspaceFs(), pagesForInventory.map(page => ({ source: page.url, status: 'not imported' })))
        } catch (failure) {
          if (active.signal.aborted) return
          updateSession(session.id, current => current.error ? current
            : { ...current, error: describeInventoryPersistenceFailure(failure) })
        }
      })()
    }
  } catch (failure) {
    if (!active.signal.aborted) updateSession(session.id, current => ({ ...current, selectAllOnDiscover: false, error: String((failure as Error).message || failure) }))
  } finally {
    if (!active.signal.aborted) updateSession(session.id, current => ({ ...current, busy: false }))
  }
}

export function toggleWebsiteSelection(urls: string[], checked: boolean) {
  const session = useWebsiteImportSelectionSession.getState().session
  if (!session || session.importing) return
  updateSession(session.id, current => {
    const selected = new Set(current.selected)
    const allowed = new Set(current.pages.map(page => page.url))
    urls.forEach(url => { if (!checked) selected.delete(url); else if (allowed.has(url) && selected.size < 500) selected.add(url) })
    return { ...current, selected }
  })
}

export function websiteSelectionPagination(session: WebsiteSelectionSession) {
  const query = session.query.trim().toLowerCase()
  const matches = session.pages.filter(page => `${page.url} ${page.title || ''}`.toLowerCase().includes(query))
  const visible = matches.slice(0, session.visibleCount || 100)
  return { visible, matching: matches.length, remaining: matches.length - visible.length,
    hiddenByFilter: session.pages.length - matches.length, filtered: !!query }
}

export function visibleWebsiteSelectionPages(session: WebsiteSelectionSession) {
  return websiteSelectionPagination(session).visible
}

export function showMoreWebsiteSelectionPages() {
  const session = useWebsiteImportSelectionSession.getState().session
  if (!session || session.importing) return
  const { remaining, hiddenByFilter } = websiteSelectionPagination(session)
  if (remaining > 0) updateSession(session.id, current => ({ ...current, visibleCount: (current.visibleCount || 100) + 100 }))
  else if (hiddenByFilter > 0) setWebsiteSelectionQuery('')
}

export function setWebsiteSelectionQuery(query: string) {
  const session = useWebsiteImportSelectionSession.getState().session
  if (session) updateSession(session.id, current => ({ ...current, query, visibleCount: 100 }))
}

type WebsiteSelectionOptions = { selectAllOnDiscover?: boolean; refreshInventory?: boolean }

export function chooseWebsiteImportPages(url: string, sourcePath?: string, { selectAllOnDiscover = false, refreshInventory = false }: WebsiteSelectionOptions = {}): Promise<string[] | null> {
  const source = new URL(url)
  if (!['http:', 'https:'].includes(source.protocol)) throw new Error('Enter an HTTP or HTTPS website URL.')
  url = source.href
  finishWebsiteImportSelection(null)
  const result = new Promise<string[] | null>(resolve => { resolveSelection = resolve })
  const session: WebsiteSelectionSession = { id: ++sequence, url, sourcePath, pages: [], selected: new Set(), visited: new Set(), busy: true, error: '', limited: false, query: '', selectAllOnDiscover }
  useWebsiteImportSelectionSession.setState({ session, recoveryError: writeDraft(session) })
  openMarkdownWorkspaceEditorPane(useGraphStore.getState())
  requestMarkdownExplorerSourceFilesOpen(sourcePath)
  void (async () => {
    try {
      if (refreshInventory && globalThis.navigator?.onLine !== false) {
        await discoverWebsiteSelection(url)
        return
      }
      const { getWorkspaceFs } = await import('@/features/workspace-fs/workspaceFs')
      const { readWebsiteInventory } = await import('@/features/workspace-fs/importInventoryPersistence')
      const pages = await readWebsiteInventory(await getWorkspaceFs(), url)
      if (useWebsiteImportSelectionSession.getState().session?.id !== session.id) return
      if (!pages.length) { await discoverWebsiteSelection(url); return }
      updateSession(session.id, current => ({ ...current, pages, busy: false, limited: true, selectAllOnDiscover: false,
        selected: selectAllOnDiscover ? new Set(pages.slice(0, 500).map(page => page.url)) : new Set(selectDefaultWebsitePageUrls(pages, current.url)) }))
    } catch (failure) { updateSession(session.id, current => ({ ...current, busy: false, error: String((failure as Error).message || failure) })) }
  })()
  return result
}

export async function importWebsiteFromSourceFiles(url: string, sourcePath?: string, beforeImport?: () => Promise<unknown>, options?: WebsiteSelectionOptions) {
  const selection = chooseWebsiteImportPages(url, sourcePath, options)
  const session = useWebsiteImportSelectionSession.getState().session
  const selectedUrls = await selection
  if (!selectedUrls?.length) return
  try {
    const current = useWebsiteImportSelectionSession.getState().session
    const result = await importSelectedWebsitePages(url, selectedUrls, beforeImport, undefined, {
      authenticatedBrowserSession: current?.authenticatedBrowserSession === true,
      browserSessionId: current?.browserSessionId,
    })
    if (session) updateSession(session.id, current => ({ ...current, importing: false, selected: new Set(), error: '' }))
    return result
  } catch (failure) {
    if (session) updateSession(session.id, current => ({ ...current, importing: false, error: String((failure as Error).message || failure) }))
    throw failure
  }
}

export async function importSelectedWebsitePages(
  url: string,
  selectedUrls: string[],
  beforeImport?: () => Promise<unknown>,
  destinationPath?: string,
  options?: { authenticatedBrowserSession?: boolean; browserSessionId?: string },
) {
  await beforeImport?.()
  const { getMarkdownWorkspaceActionBridge } = await import('@/features/markdown-explorer/workspaceActionBridge')
  if (options?.authenticatedBrowserSession) {
    const browserSessionId = String(options.browserSessionId || '').trim()
    if (!browserSessionId) throw new Error('Authenticated website import requires the discovered browser session.')
    if (destinationPath && selectedUrls.length !== 1) throw new Error('Saving to an existing destination requires exactly one selected page.')
    const importUrl = getMarkdownWorkspaceActionBridge().importUrl
    if (!importUrl) throw new Error('Authenticated website import requires the local Import URL action.')
    const createdPaths: string[] = []
    for (let index = 0; index < selectedUrls.length; index += 1) {
      const pageUrl = selectedUrls[index]!
      const result = await importUrl(pageUrl, { preserveActiveDocument: true, browserSessionId, ...(destinationPath ? { destinationPath } : {}) })
      if (!result || typeof result !== 'object') throw new Error(`Import URL did not return a result for ${pageUrl}`)
      if (result.error) throw new Error(result.error)
      if (!Array.isArray(result.createdPaths) || result.createdPaths.length === 0) {
        throw new Error(`Import URL did not create a page for ${pageUrl}`)
      }
      createdPaths.push(...result.createdPaths.map(String).filter(Boolean))
    }
    return { createdPaths, host: new URL(url).host }
  }
  const importWebsite = getMarkdownWorkspaceActionBridge().importWebsite
    ?? (await import('@/features/markdown-workspace/useWorkspaceFileActions/websiteImportAction')).importWebsiteViaWorkspaceRuntime
  const { buildAutoWebsiteImportOptions } = await import('@/lib/toolbar/importUrlWebsiteMode')
  const result = await importWebsite(url, { ...buildAutoWebsiteImportOptions(), selectedUrls, ...(destinationPath ? { destinationPath } : {}),
    minPages: selectedUrls.length, maxPages: selectedUrls.length, source: 'invocation' })
  if (result && result.error) throw new Error(result.error)
  return result
}

export async function confirmRestoredWebsiteSelection(id: number, urls: string[]) {
  return importSessionPages(id, urls, true)
}

/** Explicit page action leaves the batch chooser and other selections intact. */
export async function importDiscoveredWebsitePage(id: number, url: string, destinationPath?: string) {
  return importSessionPages(id, [url], false, destinationPath)
}

/** A folder action consumes only its explicitly selected discovered descendants. */
export async function importSelectedWebsiteFolderPages(id: number, urls: string[]) {
  return importSessionPages(id, [...new Set(urls)], 'partial')
}

async function importSessionPages(id: number, urls: string[], consumeSelection: boolean | 'partial', destinationPath?: string) {
  const session = useWebsiteImportSelectionSession.getState().session
  if (session?.id !== id || session.busy || session.importing || !urls.length || urls.length > 500
    || (consumeSelection === true && !session.restored)
    || (consumeSelection === 'partial' && urls.some(url => !session.selected.has(url)))
    || urls.some(url => !session.pages.some(page => page.url === url))) return
  updateSession(id, current => ({ ...current, importing: true, importingUrl: urls.length === 1 ? urls[0] : undefined, error: '' }))
  try {
    await importSelectedWebsitePages(session.url, urls, undefined, destinationPath, {
      authenticatedBrowserSession: session.authenticatedBrowserSession === true,
      browserSessionId: session.browserSessionId,
    })
    updateSession(id, current => ({ ...current, importing: false, importingUrl: undefined,
      selected: consumeSelection === 'partial' ? new Set([...current.selected].filter(url => !urls.includes(url))) : consumeSelection ? new Set() : current.selected, error: '' }))
  } catch (failure) {
    updateSession(id, current => ({ ...current, importing: false, importingUrl: undefined, error: String((failure as Error).message || failure) }))
    throw failure
  }
}
