import { useMemo } from 'react'
import { joinWorkspacePath, normalizeWorkspacePath, workspaceBasename } from '@/features/workspace-fs/path'
import type { WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'
import { extractPdfWorkspaceAssetLinks } from '@/lib/pdf/pdfWorkspaceAssetLinks'
import { pdfWorkspaceAssetFolderPath } from '@/lib/pdf/pdfWorkspacePathUtils'
import { parsePdfWorkspaceFrontmatter } from '@/lib/pdf/pdfWorkspaceFrontmatter'
export { pdfWorkspaceAssetFolderPath } from '@/lib/pdf/pdfWorkspacePathUtils'

export function projectPdfWorkspaceAssetTree(entries: ReadonlyArray<WorkspaceEntry>): WorkspaceEntry[] {
  const byPath = new Map(entries.map(entry => [entry.path, entry]))
  const projected: WorkspaceEntry[] = []

  const ensureFolder = (path: WorkspacePath, updatedAtMs: number) => {
    const normalized = normalizeWorkspacePath(path)
    if (byPath.has(normalized)) return
    const parentPath = normalized === '/' ? null : normalizeWorkspacePath(normalized.slice(0, normalized.lastIndexOf('/')) || '/')
    const folder: WorkspaceEntry = {
      path: normalized,
      parentPath,
      kind: 'folder',
      name: workspaceBasename(normalized),
      updatedAtMs,
    }
    byPath.set(normalized, folder)
    projected.push(folder)
  }

  for (const entry of entries) {
    if (entry.kind !== 'file' || !parsePdfWorkspaceFrontmatter(entry.text || '')) continue
    const assetLinks = extractPdfWorkspaceAssetLinks(entry.text || '')
    if (assetLinks.length === 0) continue
    const root = pdfWorkspaceAssetFolderPath(entry.path)
    ensureFolder(root, entry.updatedAtMs)
    for (const asset of assetLinks) {
      const segments = asset.relPath.split('/').filter(Boolean)
      if (segments.length === 0) continue
      let current = root
      for (let i = 0; i < segments.length - 1; i += 1) {
        current = normalizeWorkspacePath(joinWorkspacePath(current, segments[i] || ''))
        ensureFolder(current, entry.updatedAtMs)
      }
      const filePath = normalizeWorkspacePath(joinWorkspacePath(root, asset.relPath))
      if (byPath.has(filePath)) continue
      const file: WorkspaceEntry = {
        path: filePath,
        parentPath: normalizeWorkspacePath(filePath.slice(0, filePath.lastIndexOf('/')) || '/'),
        kind: 'file',
        name: segments[segments.length - 1] || workspaceBasename(filePath),
        updatedAtMs: entry.updatedAtMs,
        savedAsset: { url: asset.url },
      }
      byPath.set(filePath, file)
      projected.push(file)
    }
  }

  return [...entries, ...projected]
}

export function usePdfWorkspaceAssetEntries(entries: WorkspaceEntry[]) {
  return useMemo(() => projectPdfWorkspaceAssetTree(entries), [entries])
}
