import { parsePdfWorkspaceFrontmatter } from '@/lib/pdf/pdfWorkspaceFrontmatter'
import {
  buildPdfWorkspaceBundleFolderName,
  isPdfWorkspaceDocumentBundled,
} from '@/lib/pdf/pdfWorkspacePathUtils'
import { deriveMarkdownNameFromPdfFilename } from '@/features/toolbar/ingestUtils'
import type { WorkspaceEntry } from './types'
import type { PersistedCollectionDb } from '@/lib/storage/persistedCollectionStore'
import { bulkSetWorkspaceEntrySources, loadWorkspaceSourceIndex, setWorkspaceEntrySource } from './sourceIndex'
import { joinWorkspacePath, normalizeWorkspacePath, workspaceBasename } from './path'

const retainPreviousPaths = (entry: WorkspaceEntry, old: WorkspaceEntry): WorkspaceEntry => ({
  ...entry,
  previousPaths: [...new Set([...(entry.previousPaths || []), ...(old.previousPaths || []), old.path])],
})

const buildPdfWorkspaceBundleDocumentName = (entry: WorkspaceEntry): string =>
  deriveMarkdownNameFromPdfFilename(entry.name || workspaceBasename(entry.path))

const buildPdfWorkspaceBundleDocumentPath = (rootPath: string, entry: WorkspaceEntry): string =>
  normalizeWorkspacePath(joinWorkspacePath(rootPath, buildPdfWorkspaceBundleDocumentName(entry)))

function resolveAvailablePdfWorkspaceBundleRootPath(
  next: Map<string, WorkspaceEntry>,
  entry: WorkspaceEntry,
): string {
  const normalized = normalizeWorkspacePath(entry.path)
  const parentPath = normalized.slice(0, normalized.lastIndexOf('/')) || '/'
  const baseName = buildPdfWorkspaceBundleFolderName(buildPdfWorkspaceBundleDocumentName(entry))
  let suffix = 0
  while (suffix < 1000) {
    const folderName = suffix === 0 ? baseName : `${baseName}--pdf-${suffix + 1}`
    const rootPath = normalizeWorkspacePath(joinWorkspacePath(parentPath, folderName))
    const occupiedRoot = next.get(rootPath)
    const documentPath = buildPdfWorkspaceBundleDocumentPath(rootPath, entry)
    const occupiedDocument = next.get(documentPath)
    const rootAvailable = !occupiedRoot || occupiedRoot.kind === 'folder' || occupiedRoot.path === normalized
    const documentAvailable = !occupiedDocument || occupiedDocument.path === normalized
    if (rootAvailable && documentAvailable) return rootPath
    suffix += 1
  }
  return normalizeWorkspacePath(joinWorkspacePath(parentPath, `${baseName}--pdf`))
}

function repairSourceReferences(entries: readonly WorkspaceEntry[]): void {
  const index = loadWorkspaceSourceIndex()
  const sources = entries.flatMap(entry => {
    if (!entry.previousPaths?.length || index[entry.path]) return []
    const source = entry.previousPaths.map(path => index[path]).find(Boolean)
    return source ? [{ path: entry.path, source }] : []
  })
  bulkSetWorkspaceEntrySources(sources)
  for (const entry of entries) {
    for (const old of entry.previousPaths || []) {
      if (index[old]) setWorkspaceEntrySource(old, null)
    }
  }
}

export function planPdfWorkspaceCollectionConsolidation(observed: readonly WorkspaceEntry[]) {
  const next = new Map(observed.map(entry => [entry.path, entry]))
  const moved = new Map<string, string>()
  const candidates = observed
    .filter(entry => entry.kind === 'file' && parsePdfWorkspaceFrontmatter(entry.text || '') && !isPdfWorkspaceDocumentBundled(entry.path))
    .sort((left, right) => left.path.localeCompare(right.path))

  for (const old of candidates) {
    if (!next.has(old.path)) continue
    const rootPath = resolveAvailablePdfWorkspaceBundleRootPath(next, old)
    const documentPath = buildPdfWorkspaceBundleDocumentPath(rootPath, old)
    if (!next.has(rootPath)) {
      next.set(rootPath, {
        path: rootPath,
        parentPath: normalizeWorkspacePath(rootPath.slice(0, rootPath.lastIndexOf('/')) || '/'),
        kind: 'folder',
        name: workspaceBasename(rootPath),
        updatedAtMs: old.updatedAtMs,
      })
    }
    next.set(documentPath, retainPreviousPaths({
      ...old,
      path: documentPath,
      parentPath: rootPath,
      name: workspaceBasename(documentPath),
    }, old))
    next.delete(old.path)
    moved.set(old.path, documentPath)
  }

  return { entries: [...next.values()], moved }
}

export function consolidatePdfWorkspaceEntryMap(entriesByPath: Map<string, WorkspaceEntry>): boolean {
  const plan = planPdfWorkspaceCollectionConsolidation([...entriesByPath.values()])
  if (!plan.moved.size) {
    repairSourceReferences([...entriesByPath.values()])
    return false
  }
  entriesByPath.clear()
  for (const entry of plan.entries) entriesByPath.set(entry.path, entry)
  repairSourceReferences(plan.entries)
  return true
}

export async function consolidatePdfWorkspaceCollections(db: PersistedCollectionDb<{ entries: WorkspaceEntry }>): Promise<void> {
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const observed = (await db.collections.entries.find().exec()).map(row => row.toJSON())
      const plan = planPdfWorkspaceCollectionConsolidation(observed)
      if (!plan.moved.size) {
        repairSourceReferences(observed)
        return
      }
      const before = new Map(observed.map(entry => [entry.path, entry]))
      const mutations = [
        ...[...plan.moved.keys()].map(id => ({ kind: 'remove' as const, collectionName: 'entries' as const, id })),
        ...plan.entries
          .filter(entry => entry !== before.get(entry.path))
          .map(record => ({ kind: 'upsert' as const, collectionName: 'entries' as const, record })),
      ]
      if (await db.compareAndWrite(mutations, [{ collectionName: 'entries', selector: {}, records: observed }])) {
        repairSourceReferences(plan.entries)
        return
      }
    }
    throw new Error('Workspace changed in another tab. Reload to retry; original files were retained.')
  } catch (cause) {
    const error = new Error(`PDF workspace migration failed: ${String(cause)}`)
    error.name = 'PdfWorkspaceCollectionMigrationError'
    throw error
  }
}
