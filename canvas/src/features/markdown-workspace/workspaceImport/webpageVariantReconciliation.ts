import type { WorkspaceFs } from '@/features/workspace-fs/types'
import { normalizeWorkspacePath } from '@/features/workspace-fs/path'
import { importContentDigest, loadWorkspaceSourceIndex, setWorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import { persistImportInventory } from '@/features/workspace-fs/importInventoryPersistence'
import { deleteWorkspaceWebsiteMirrorEntry } from '@/features/workspace-fs/workspaceSeedProviderLocalIo'
import { saveWorkspaceWebsiteLocalCopy } from '@/features/workspace-fs/workspaceRevealInFileManager'
import { readWorkspaceImportMarkdownSourceUrl } from './sourceUrlIdentity'
import { readWebpageIdentity, webpageSourcePageKey } from './webpageIdentity'

const isMarkdownPath = (value: string): boolean => /\.(?:md|markdown|mdx|mmd)$/i.test(value)

const parentPath = (value: string): string => {
  const normalized = normalizeWorkspacePath(value)
  const index = normalized.lastIndexOf('/')
  return index > 0 ? normalized.slice(0, index) : '/'
}

type WebsiteHostFileState = 'missing' | 'present' | 'unavailable'

const websiteHostFileState = async (workspacePath: string): Promise<WebsiteHostFileState> => {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return 'unavailable'
  try {
    const response = await fetch(`/__codebase_asset?path=${encodeURIComponent(workspacePath.replace(/^\/+/, ''))}`, { credentials: 'same-origin' })
    if (response.status === 404) return 'missing'
    if (!response.ok) return 'unavailable'
    await response.body?.cancel()
    return 'present'
  } catch {
    return 'unavailable'
  }
}

export async function reconcileEquivalentWebpageArtifacts(args: {
  fs: WorkspaceFs
  keepPath: string
  mirrorToHost?: boolean
}): Promise<string[]> {
  const keepPath = normalizeWorkspacePath(args.keepPath)
  const keepText = await args.fs.readFileText(keepPath)
  const keepUrl = keepText === null ? '' : readWorkspaceImportMarkdownSourceUrl(keepText)
  if (!keepText || !keepUrl) return []
  const keepIdentity = await readWebpageIdentity(keepText)
  const keepPageKey = webpageSourcePageKey(keepUrl)
  if (!keepPageKey) return []
  const index = loadWorkspaceSourceIndex()
  const removed: string[] = []
  for (const entry of await args.fs.listEntries()) {
    const path = normalizeWorkspacePath(entry.path)
    if (entry.kind !== 'file' || path === keepPath || parentPath(path) !== parentPath(keepPath) || !isMarkdownPath(path)) continue
    const text = await args.fs.readFileText(path)
    const url = text === null ? '' : readWorkspaceImportMarkdownSourceUrl(text)
    if (!text || !url || webpageSourcePageKey(url) !== keepPageKey) continue
    const identity = await readWebpageIdentity(text)
    if (identity.pageSha256 !== keepIdentity.pageSha256) continue
    const receipt = index[path]
    if (receipt?.kind !== 'url' || !receipt.importState || receipt.importState.outputDigest !== await importContentDigest(text)) continue
    let hostDeleted = false
    if (args.mirrorToHost !== false && path.startsWith('/websites/')) {
      const hostState = await websiteHostFileState(path)
      if (hostState === 'unavailable') continue
      if (hostState === 'present') {
        if (!await deleteWorkspaceWebsiteMirrorEntry({ workspacePath: path, expectedSha256: receipt.importState.outputDigest })) continue
        hostDeleted = true
      }
    }
    try {
      await args.fs.deleteEntry(path, { expectedText: text })
    } catch (error) {
      if (hostDeleted) {
        try { await saveWorkspaceWebsiteLocalCopy(path, text) } catch { void 0 }
      }
      throw error
    }
    setWorkspaceEntrySource(path, null, { persist: 'sync' })
    removed.push(path)
  }
  if (removed.length) await persistImportInventory(args.fs)
  return removed
}
