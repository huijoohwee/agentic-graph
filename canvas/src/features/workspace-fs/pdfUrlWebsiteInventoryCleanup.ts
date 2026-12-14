import { IMPORT_INDEX_NAME, readImportInventory } from './importInventory'
import { normalizeWorkspacePath } from './path'
import type { WorkspaceEntry, WorkspacePath } from './types'
import { loadWorkspaceSourceIndex, setWorkspaceEntrySource } from './sourceIndex'
import type { PersistedCollectionDb } from '@/lib/storage/persistedCollectionStore'

const parentWorkspacePath = (value: string): WorkspacePath => {
  const normalized = normalizeWorkspacePath(value)
  const index = normalized.lastIndexOf('/')
  return normalizeWorkspacePath(index > 0 ? normalized.slice(0, index) : '/')
}

const isPdfSource = (value: string): boolean => {
  try {
    const url = new URL(String(value || '').trim())
    return /\.pdf$/i.test(url.pathname)
  } catch {
    return false
  }
}

export function collectPdfOnlyWebsiteInventoryCleanupPaths(entries: readonly WorkspaceEntry[]): WorkspacePath[] {
  const byPath = new Map(entries.map(entry => [normalizeWorkspacePath(entry.path), entry]))
  const removable = new Set<WorkspacePath>()

  for (const entry of entries) {
    const path = normalizeWorkspacePath(entry.path)
    if (entry.kind !== 'file' || entry.name !== IMPORT_INDEX_NAME || !path.startsWith('/websites/')) continue
    let items
    try {
      items = readImportInventory(String(entry.text || ''))
    } catch {
      continue
    }
    if (items.length === 0 || items.some(item => !isPdfSource(item.source))) continue
    const rootFolder = parentWorkspacePath(path)
    const hasVisibleFiles = entries.some(candidate => (
      candidate.kind === 'file'
      && normalizeWorkspacePath(candidate.path) !== path
      && normalizeWorkspacePath(candidate.path).startsWith(`${rootFolder}/`)
    ))
    if (hasVisibleFiles) continue
    removable.add(path)
  }

  const folders = entries
    .filter(entry => entry.kind === 'folder' && entry.path.startsWith('/websites/') && entry.path !== '/websites')
    .map(entry => normalizeWorkspacePath(entry.path))
    .sort((left, right) => right.length - left.length || right.localeCompare(left))

  for (const folderPath of folders) {
    const children = entries.filter(entry => normalizeWorkspacePath(entry.parentPath || '') === folderPath)
    if (children.length === 0) {
      removable.add(folderPath)
      continue
    }
    if (children.every(child => removable.has(normalizeWorkspacePath(child.path)))) removable.add(folderPath)
  }

  return [...removable].sort((left, right) => right.length - left.length || right.localeCompare(left))
}

export function prunePdfOnlyWebsiteInventoryEntries(entriesByPath: Map<string, WorkspaceEntry>): boolean {
  const removals = collectPdfOnlyWebsiteInventoryCleanupPaths([...entriesByPath.values()])
  if (removals.length === 0) return false
  let changed = false
  for (const path of removals) {
    if (!entriesByPath.delete(path)) continue
    if (loadWorkspaceSourceIndex()[path]) setWorkspaceEntrySource(path, null, { persist: 'sync' })
    changed = true
  }
  return changed
}

export async function consolidatePdfOnlyWebsiteInventoryFolders(db: PersistedCollectionDb<{ entries: WorkspaceEntry }>): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const observed = (await db.collections.entries.find().exec()).map(row => row.toJSON())
    const removals = collectPdfOnlyWebsiteInventoryCleanupPaths(observed)
    if (removals.length === 0) return
    const mutations = removals.map(path => ({ kind: 'remove' as const, collectionName: 'entries' as const, id: path }))
    const committed = await db.compareAndWrite(mutations, [{ collectionName: 'entries', selector: {}, records: observed }])
    if (committed) {
      for (const path of removals) {
        if (loadWorkspaceSourceIndex()[path]) setWorkspaceEntrySource(path, null, { persist: 'sync' })
      }
      return
    }
  }
  throw new Error('Workspace changed during PDF website inventory cleanup. Reload to retry; original entries were retained.')
}
