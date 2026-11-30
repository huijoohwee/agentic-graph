import { useEffect, useMemo, useState } from 'react'
import {
  ancestorPathsForWorkspacePath,
  joinWorkspacePath,
  normalizeWorkspacePath,
  workspaceBasename,
  workspaceExtLower,
} from '@/features/workspace-fs/path'
import { resolveWorkspaceDocsMirrorAbsolutePath } from '@/features/workspace-fs/workspaceSeedProviderPaths'
import type { WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'
import { VIDEO_FRAME_FILE_RE } from '@/lib/rich-media/videoFrameAssets'
import { cancelStorageStream, readResponseTextWithDeadline } from '@/lib/storage/agentic-graph-storage-client-transport'
import { buildCodebaseAssetPath } from '@/lib/url'
import { fetchWorkspaceDocsMirrorResponse } from '@/features/workspace-fs/workspaceSeedProviderStorageCache'

const AG_FS_LIST_PATH = '/__agentic_os_fs_list'
const MAX_WEBSITE_ASSET_ENTRIES = 10_000
const MAX_WEBSITE_ASSET_RESPONSE_CHARS = 8 * 1024 * 1024
const WEBSITE_RASTER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'])

export type WebsiteAssetInventoryItem = {
  relPath: string
  kind: 'folder' | 'file'
  updatedAtMs: number
  size?: number
  text?: string
}

type WebsiteAssetInventory = {
  entries: WorkspaceEntry[]
  error?: string
}

const normalizeWebsiteRoot = (value: string): WorkspacePath | null => {
  const raw = String(value || '').trim().replace(/\\/g, '/')
  if (!/^\/websites\/[^/]+$/.test(raw) || raw.split('/').some(part => part === '.' || part === '..')) return null
  return normalizeWorkspacePath(raw)
}

const normalizeAssetRelPath = (value: unknown): string => {
  const raw = String(value || '').trim().replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || raw.includes('\u0000')) return ''
  const parts = raw.split('/')
  if (parts.some(part => !part || part === '.' || part === '..')) return ''
  return parts.join('/')
}

const parseInventoryItem = (value: unknown): WebsiteAssetInventoryItem | null => {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const relPath = normalizeAssetRelPath(candidate.relPath)
  const kind = candidate.kind
  const updatedAtMs = Number(candidate.updatedAtMs)
  if (!relPath || (kind !== 'folder' && kind !== 'file') || !Number.isFinite(updatedAtMs) || updatedAtMs < 0) return null
  const item: WebsiteAssetInventoryItem = { relPath, kind, updatedAtMs: Math.floor(updatedAtMs) }
  if (kind === 'file' && Number.isFinite(Number(candidate.size)) && Number(candidate.size) >= 0) item.size = Number(candidate.size)
  if (typeof candidate.text === 'string' && candidate.text.length <= 500 * 1024) item.text = candidate.text
  return item
}

export function parseWebsiteAssetInventory(value: unknown): WebsiteAssetInventoryItem[] {
  if (!value || typeof value !== 'object') throw new Error('Invalid website asset inventory')
  const candidate = value as Record<string, unknown>
  if (!Array.isArray(candidate.items) || candidate.items.length > MAX_WEBSITE_ASSET_ENTRIES) throw new Error('Invalid website asset inventory')
  const items: WebsiteAssetInventoryItem[] = []
  for (const raw of candidate.items) {
    const item = parseInventoryItem(raw)
    if (!item) throw new Error('Invalid website asset inventory entry')
    if (item.relPath.split('/').includes('frames') || VIDEO_FRAME_FILE_RE.test(workspaceBasename(item.relPath))) continue
    items.push(item)
  }
  return items
}

export async function readWebsiteAssetEntries(
  rootPath: string,
  signal?: AbortSignal,
  fetchPage: typeof fetch = fetch,
): Promise<WorkspaceEntry[]> {
  const root = normalizeWebsiteRoot(rootPath)
  const absRoot = root ? resolveWorkspaceDocsMirrorAbsolutePath(root) : null
  if (!root || !absRoot) return []
  const response = await fetchWorkspaceDocsMirrorResponse(AG_FS_LIST_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: absRoot, includeWebsiteAssets: true, maxEntries: MAX_WEBSITE_ASSET_ENTRIES }),
    signal,
    cache: 'no-store',
  }, fetchPage)
  if (!response.ok) {
    cancelStorageStream(response.body, 'website asset inventory rejected')
    throw new Error('Saved website assets are unavailable from this workspace host.')
  }
  const payload = JSON.parse(await readResponseTextWithDeadline(response, { maxBytes: MAX_WEBSITE_ASSET_RESPONSE_CHARS })) as Record<string, unknown>
  if (payload.ok !== true) throw new Error('Invalid website asset inventory response')
  return projectWebsiteAssetTree(root, parseWebsiteAssetInventory(payload.websiteAssets))
}

export function projectWebsiteAssetTree(rootPath: string, items: ReadonlyArray<WebsiteAssetInventoryItem>): WorkspaceEntry[] {
  const root = normalizeWebsiteRoot(rootPath)
  if (!root) return []
  const byPath = new Map<string, WorkspaceEntry>()
  const ensureFolder = (path: WorkspacePath): boolean => {
    const normalized = normalizeWorkspacePath(path)
    const existing = byPath.get(normalized)
    if (existing?.kind === 'file') return false
    if (existing) return true
    const parentPath = normalized === '/' ? null : normalizeWorkspacePath(normalized.slice(0, normalized.lastIndexOf('/')) || '/')
    byPath.set(normalized, { path: normalized, parentPath, kind: 'folder', name: workspaceBasename(normalized), updatedAtMs: 0 })
    return true
  }
  for (const ancestor of ['/', ...ancestorPathsForWorkspacePath(root), root]) ensureFolder(ancestor)
  for (const item of items) {
    const relPath = normalizeAssetRelPath(item.relPath)
    if (!relPath || relPath.split('/').includes('frames')) continue
    const path = normalizeWorkspacePath(joinWorkspacePath(root, relPath))
    if (path !== root && !path.startsWith(`${root}/`)) continue
    if (item.kind === 'folder') {
      ensureFolder(path)
      continue
    }
    if (byPath.get(path)?.kind === 'folder' || VIDEO_FRAME_FILE_RE.test(item.relPath)) continue
    const entry: WorkspaceEntry = {
      path,
      parentPath: normalizeWorkspacePath(path.slice(0, path.lastIndexOf('/')) || '/'),
      kind: 'file',
      name: workspaceBasename(path),
      updatedAtMs: Number.isFinite(item.updatedAtMs) ? Math.max(0, Math.floor(item.updatedAtMs)) : 0,
    }
    if (WEBSITE_RASTER_EXTENSIONS.has(workspaceExtLower(path))) {
      entry.savedAsset = { url: buildCodebaseAssetPath(path.slice(1)) }
    } else if (typeof item.text === 'string') {
      entry.text = item.text
    }
    byPath.set(path, entry)
  }
  return [...byPath.values()]
}

export function websiteAssetRootPaths(entries: ReadonlyArray<WorkspaceEntry>): WorkspacePath[] {
  const roots = new Set<WorkspacePath>()
  for (const entry of entries) {
    if (entry?.kind !== 'folder') continue
    const root = normalizeWebsiteRoot(String(entry.path || ''))
    if (root) roots.add(root)
  }
  return [...roots]
}

export function useWebsiteAssetEntries(entries: WorkspaceEntry[], expanded: Set<string>, active: boolean, search: string) {
  const roots = useMemo(() => websiteAssetRootPaths(entries), [entries])
  const requested = JSON.stringify(active ? roots.filter(root => search.trim() || (
    expanded.has(root) && ancestorPathsForWorkspacePath(root).every(parent => expanded.has(parent))
  )) : [])
  const [inventory, setInventory] = useState<Record<string, WebsiteAssetInventory>>({})
  useEffect(() => {
    const requestedRoots = JSON.parse(requested) as WorkspacePath[]
    if (!requestedRoots.length) return
    const controller = new AbortController()
    const load = async () => {
      for (const root of requestedRoots) {
        if (controller.signal.aborted) return
        try {
          const projected = await readWebsiteAssetEntries(root, controller.signal)
          if (!controller.signal.aborted) setInventory(previous => ({ ...previous, [root]: { entries: projected } }))
        } catch (error) {
          if (!controller.signal.aborted) setInventory(previous => ({ ...previous, [root]: {
            entries: [],
            error: error instanceof Error ? error.message : 'Could not list saved website assets.',
          } }))
        }
      }
    }
    void load()
    return () => controller.abort()
  }, [requested])

  return useMemo(() => {
    const existing = new Map(entries.map(entry => [entry.path, entry]))
    const result = [...entries]
    for (const root of roots) {
      for (const entry of inventory[root]?.entries || []) {
        if (!existing.has(entry.path)) {
          existing.set(entry.path, entry)
          result.push(entry)
        }
      }
    }
    return result
  }, [entries, roots, inventory])
}
