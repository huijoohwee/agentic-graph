import { LS_KEYS } from '@/lib/config'
import { lsJson, lsSetJson } from '@/lib/persistence'
import { normalizeWorkspacePath } from './path'
import type { WorkspaceEntry, WorkspaceFs, WorkspacePath } from './types'

const MAX_REMOVED_BROWSER_PATHS = 512
const pendingBrowserRemovalIntents = new Map<WorkspacePath, number>()
// These browser-backed mirrors are rebuilt from local or repository inventories.
const BROWSER_MIRROR_ROOTS = ['/websites', '/docs', '/docs_', '/agentic-canvas-os/docs'] as const

function browserMirrorRoot(path: WorkspacePath): string | null {
  return BROWSER_MIRROR_ROOTS.find(root => path.startsWith(`${root}/`)) || null
}

function normalizeBrowserRemovalPath(value: unknown): WorkspacePath | null {
  const path = normalizeWorkspacePath(value)
  return path && browserMirrorRoot(path) ? path : null
}

export function isWorkspaceBrowserRemovalPath(value: unknown): boolean {
  return normalizeBrowserRemovalPath(value) !== null
}

export function getWorkspaceBrowserRemovalPaths(): WorkspacePath[] {
  const raw = lsJson<unknown[]>(LS_KEYS.markdownWorkspaceRemovedPaths, [], value => (
    Array.isArray(value) ? value : null
  ))
  return [...new Set(raw.map(normalizeBrowserRemovalPath).filter((path): path is WorkspacePath => !!path))]
}

export function createWorkspaceBrowserRemovalMatcher(
  removedPaths = getWorkspaceBrowserRemovalPaths(),
): (value: unknown) => boolean {
  const removed = new Set(removedPaths)
  return value => {
    let path = normalizeBrowserRemovalPath(value)
    const root = path ? browserMirrorRoot(path) : null
    while (path && root) {
      if (removed.has(path)) return true
      if (path === root) break
      const separator = path.lastIndexOf('/')
      if (separator < root.length) break
      path = normalizeWorkspacePath(path.slice(0, separator))
    }
    return false
  }
}

export function isWorkspaceBrowserRemovalSuppressed(value: unknown): boolean {
  return createWorkspaceBrowserRemovalMatcher()(value)
}

export function armWorkspaceBrowserRemovalIntent(value: WorkspacePath): void {
  const path = normalizeBrowserRemovalPath(value)
  if (!path) return
  pendingBrowserRemovalIntents.set(path, (pendingBrowserRemovalIntents.get(path) || 0) + 1)
}

export function consumeWorkspaceBrowserRemovalIntent(value: unknown): boolean {
  const path = normalizeBrowserRemovalPath(value)
  if (!path) return false
  const pending = pendingBrowserRemovalIntents.get(path) || 0
  if (pending <= 0) return false
  if (pending === 1) pendingBrowserRemovalIntents.delete(path)
  else pendingBrowserRemovalIntents.set(path, pending - 1)
  return true
}

export function disarmWorkspaceBrowserRemovalIntent(value: WorkspacePath): void {
  const path = normalizeBrowserRemovalPath(value)
  if (!path) return
  const pending = pendingBrowserRemovalIntents.get(path) || 0
  if (pending <= 1) pendingBrowserRemovalIntents.delete(path)
  else pendingBrowserRemovalIntents.set(path, pending - 1)
}

export function recordWorkspaceBrowserRemoval(value: WorkspacePath): void {
  const path = normalizeBrowserRemovalPath(value)
  if (!path) throw new Error('Only browser mirror paths can be removed from the browser workspace')
  const current = getWorkspaceBrowserRemovalPaths()
  if (!current.includes(path) && current.length >= MAX_REMOVED_BROWSER_PATHS) {
    throw new Error('Browser workspace removal limit reached; the entry was preserved')
  }
  lsSetJson(LS_KEYS.markdownWorkspaceRemovedPaths, [...current.filter(item => item !== path), path])
  if (!getWorkspaceBrowserRemovalPaths().includes(path)) {
    throw new Error('Browser workspace removal could not be saved; the entry was preserved')
  }
}

export function clearWorkspaceBrowserRemoval(value: WorkspacePath): void {
  const path = normalizeBrowserRemovalPath(value)
  if (!path) return
  const current = getWorkspaceBrowserRemovalPaths()
  const remaining = current.filter(removed => removed !== path)
  if (remaining.length !== current.length) lsSetJson(LS_KEYS.markdownWorkspaceRemovedPaths, remaining)
}

/** Explicit creation inside a removed tree makes that path available again. */
export function clearWorkspaceBrowserRemovalsForRecreation(value: WorkspacePath): void {
  const path = normalizeBrowserRemovalPath(value)
  if (!path) return
  const current = getWorkspaceBrowserRemovalPaths()
  const remaining = current.filter(removed => (
    removed !== path && !removed.startsWith(`${path}/`) && !path.startsWith(`${removed}/`)
  ))
  if (remaining.length !== current.length) lsSetJson(LS_KEYS.markdownWorkspaceRemovedPaths, remaining)
}

export function filterWorkspaceBrowserEntries(entries: WorkspaceEntry[]): WorkspaceEntry[] {
  const isRemoved = createWorkspaceBrowserRemovalMatcher()
  return entries.filter(entry => !isRemoved(entry.path))
}

export async function deleteWorkspaceEntryWithIntent(
  value: WorkspacePath,
  deleteEntry: () => Promise<void>,
): Promise<void> {
  const path = normalizeBrowserRemovalPath(value)
  const tracksRemoval = !!path && consumeWorkspaceBrowserRemovalIntent(path)
  if (tracksRemoval && path) recordWorkspaceBrowserRemoval(path)
  try {
    await deleteEntry()
  } catch (error) {
    if (tracksRemoval && path) clearWorkspaceBrowserRemoval(path)
    throw error
  }
}

export function createWorkspaceBrowserRemovalFs(fs: WorkspaceFs): WorkspaceFs {
  return {
    ...fs,
    writeFileText: async (path, text, options) => {
      const normalized = normalizeWorkspacePath(path)
      const wasRemoved = isWorkspaceBrowserRemovalSuppressed(normalized)
      await fs.writeFileText(path, text, options)
      if (wasRemoved && await fs.readFileText(normalized) !== null) {
        clearWorkspaceBrowserRemovalsForRecreation(normalized)
      }
    },
    createFile: async args => {
      const path = await fs.createFile(args)
      clearWorkspaceBrowserRemovalsForRecreation(path)
      return path
    },
    createFolder: async args => {
      const path = await fs.createFolder(args)
      clearWorkspaceBrowserRemovalsForRecreation(path)
      return path
    },
    deleteEntry: (path, options) => deleteWorkspaceEntryWithIntent(path, () => fs.deleteEntry(path, options)),
  }
}
