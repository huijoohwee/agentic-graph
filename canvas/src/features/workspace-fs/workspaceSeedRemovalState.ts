import { isAgenticGraphWorkspaceSeedsPath } from 'grph-shared/collaboration/documentRepositoryAuthority'
import { LS_KEYS } from '@/lib/config'
import { lsJson, lsSetJson } from '@/lib/persistence'
import { normalizeWorkspacePath } from './path'
import type { WorkspacePath } from './types'

const MAX_REMOVED_WORKSPACE_SEEDS = 512

const normalizeSeedFilePath = (value: unknown): WorkspacePath | null => {
  const path = normalizeWorkspacePath(value)
  return isAgenticGraphWorkspaceSeedsPath(path) && path.toLowerCase().endsWith('.md') ? path : null
}

export function getWorkspaceSeedRemovalPaths(): WorkspacePath[] {
  const raw = lsJson<unknown[]>(LS_KEYS.markdownWorkspaceDeletedSeedPaths, [], value => (
    Array.isArray(value) ? value : null
  ))
  return [...new Set(raw.map(normalizeSeedFilePath).filter((path): path is WorkspacePath => !!path))]
}

export function isWorkspaceSeedRemovalSuppressed(path: unknown): boolean {
  const normalized = normalizeSeedFilePath(path)
  return normalized !== null && getWorkspaceSeedRemovalPaths().includes(normalized)
}

export function recordWorkspaceSeedRemoval(path: WorkspacePath): void {
  const normalized = normalizeSeedFilePath(path)
  if (!normalized) throw new Error('Only canonical Markdown seed files can be removed from the browser workspace')
  const paths = getWorkspaceSeedRemovalPaths()
  if (!paths.includes(normalized) && paths.length >= MAX_REMOVED_WORKSPACE_SEEDS) {
    throw new Error('Browser workspace seed removal limit reached; the seed was preserved')
  }
  lsSetJson(LS_KEYS.markdownWorkspaceDeletedSeedPaths, [...paths.filter(candidate => candidate !== normalized), normalized])
  if (!isWorkspaceSeedRemovalSuppressed(normalized)) {
    throw new Error('Browser workspace removal could not be saved; the seed was preserved')
  }
}

export function clearWorkspaceSeedRemoval(path: WorkspacePath): void {
  const normalized = normalizeSeedFilePath(path)
  if (!normalized) return
  const current = getWorkspaceSeedRemovalPaths()
  if (!current.includes(normalized)) return
  const paths = current.filter(candidate => candidate !== normalized)
  lsSetJson(LS_KEYS.markdownWorkspaceDeletedSeedPaths, paths)
}
