import { findSavedUrlImport, recordUrlImport } from './incrementalImport'
import { parsePdfWorkspaceFrontmatter } from '@/lib/pdf/pdfWorkspaceFrontmatter'
import type { WorkspaceFs, WorkspacePath } from '@/features/workspace-fs/types'
import { WORKSPACE_ROOT_PATH, normalizeWorkspacePath } from '@/features/workspace-fs/path'
import type { WorkspaceImportProgress, WorkspaceImportResult } from './types'
import { shouldApplyImportedCanvasDocumentToGraph } from './applyPolicy'
import { persistImportInventory } from '@/features/workspace-fs/importInventoryPersistence'
import { readPdfWorkspaceOutputDirRel } from '@/lib/pdf/pdfWorkspacePreferences'
import { importPdfWorkspaceMarkdownFromUrl } from '@/lib/pdf/pdfWorkspaceImportedMarkdown'
import { buildPdfWorkspaceBundleFolderName } from '@/lib/pdf/pdfWorkspacePathUtils'
import { isPdfWorkspaceDocumentBundled } from '@/lib/pdf/pdfWorkspacePathUtils'
import {
  beginPdfUrlImport,
  endPdfUrlImport,
  formatPdfUrlImportProgress,
  getPdfUrlImportStatusSnapshot,
  updatePdfUrlImport,
} from '@/lib/pdf/pdfUrlImportStatus'
import { buildCorpusImportManifest, buildCorpusSourceUnit } from '@/features/queryable-corpus/sourceFilesCorpusManifest'
import { ensureWorkspaceFolderTreeIfMissing } from '@/features/workspace-fs/ensureFolderTreeIfMissing'
import { resolveInitializedWorkspaceFs } from '@/features/workspace-fs/workspaceFsInitialization'
import { WORKSPACE_AUTHORED_NOTES_SOURCE_ROOT_PATH } from '@/features/workspace-fs/workspaceSourceRoots'
import { normalizeGitHubBlobLikeUrl, unwrapUserProvidedText } from '@/lib/url'
import { importContentDigest, loadWorkspaceSourceIndex, setWorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import type { Canvas2dRendererId } from '@/lib/config.render'
import type { WorkspaceUrlImportDocumentModeId } from './canvasPresets'

const parentWorkspacePath = (value: string): WorkspacePath => {
  const normalized = normalizeWorkspacePath(value)
  const index = normalized.lastIndexOf('/')
  return (index > 0 ? normalized.slice(0, index) : '/') as WorkspacePath
}

async function pruneEmptyWorkspaceFolders(args: {
  fs: WorkspaceFs
  startPath: WorkspacePath
  stopAt: WorkspacePath
}): Promise<void> {
  let current = normalizeWorkspacePath(args.startPath)
  const stopAt = normalizeWorkspacePath(args.stopAt)
  while (current !== '/' && current !== stopAt) {
    const entries = await args.fs.listEntries()
    if (entries.some(entry => normalizeWorkspacePath(entry.parentPath || '') === current)) return
    await args.fs.deleteEntry(current)
    current = parentWorkspacePath(current)
  }
}

async function removeLegacyWebsiteStylePdfUrlArtifacts(args: {
  fs: WorkspaceFs
  sourceUrl: string
  keepPath: WorkspacePath
}): Promise<WorkspacePath[]> {
  const keepPath = normalizeWorkspacePath(args.keepPath)
  const index = loadWorkspaceSourceIndex()
  const removed: WorkspacePath[] = []
  for (const entry of await args.fs.listEntries()) {
    const path = normalizeWorkspacePath(entry.path)
    if (entry.kind !== 'file' || path === keepPath || !path.startsWith('/websites/')) continue
    const source = index[path]
    if (source?.kind !== 'url' || source.url !== args.sourceUrl || !source.importState) continue
    const text = await args.fs.readFileText(path)
    if (!text || parsePdfWorkspaceFrontmatter(text)) continue
    if (source.importState.outputDigest !== await importContentDigest(text)) continue
    await args.fs.deleteEntry(path, { expectedText: text })
    setWorkspaceEntrySource(path, null, { persist: 'sync' })
    removed.push(path)
    await pruneEmptyWorkspaceFolders({ fs: args.fs, startPath: parentWorkspacePath(path), stopAt: '/websites' })
  }
  if (removed.length) {
    await persistImportInventory(args.fs)
    for (const path of removed) {
      await pruneEmptyWorkspaceFolders({ fs: args.fs, startPath: parentWorkspacePath(path), stopAt: '/websites' })
    }
  }
  return removed
}

async function removeLegacyFlatPdfUrlArtifacts(args: {
  fs: WorkspaceFs
  sourceUrl: string
  keepPath: WorkspacePath
}): Promise<WorkspacePath[]> {
  const keepPath = normalizeWorkspacePath(args.keepPath)
  const index = loadWorkspaceSourceIndex()
  const removed: WorkspacePath[] = []
  for (const entry of await args.fs.listEntries()) {
    const path = normalizeWorkspacePath(entry.path)
    if (entry.kind !== 'file' || path === keepPath || isPdfWorkspaceDocumentBundled(path)) continue
    const source = index[path]
    if (source?.kind !== 'url' || source.url !== args.sourceUrl || !source.importState) continue
    const text = await args.fs.readFileText(path)
    if (!text || !parsePdfWorkspaceFrontmatter(text)) continue
    if (source.importState.outputDigest !== await importContentDigest(text)) continue
    await args.fs.deleteEntry(path, { expectedText: text })
    setWorkspaceEntrySource(path, null, { persist: 'sync' })
    removed.push(path)
  }
  return removed
}

export async function importWorkspacePdfUrl(args: {
  fs: WorkspaceFs
  urlRaw: string
  parentPath?: WorkspacePath
  destinationPath?: WorkspacePath
  canvas2dRenderer?: Canvas2dRendererId | null
  documentSemanticMode?: WorkspaceUrlImportDocumentModeId | null
  onProgress?: (progress: WorkspaceImportProgress) => void
}): Promise<WorkspaceImportResult> {
  const rawUrl = String(args.urlRaw || '').trim()
  const sourceUrl = normalizeGitHubBlobLikeUrl(unwrapUserProvidedText(rawUrl) || rawUrl) ?? rawUrl
  const parentPath = args.parentPath || WORKSPACE_ROOT_PATH
  const importParentPath = normalizeWorkspacePath(
    parentPath === WORKSPACE_ROOT_PATH ? WORKSPACE_AUTHORED_NOTES_SOURCE_ROOT_PATH : parentPath,
  )
  if (args.destinationPath) {
    throw new Error('PDF URL import uses a PDF workspace bundle and cannot be saved to one page destination.')
  }
  if (args.canvas2dRenderer || args.documentSemanticMode) {
    throw new Error('PDF URL import does not support renderer-specific Import URL variants.')
  }

  // Initialization can move a legacy PDF into its bundle and repair its source
  // index. Observe that move before choosing between reuse and a new import.
  const indexBeforeInitialization = loadWorkspaceSourceIndex()
  const legacyPaths = new Set((await args.fs.listEntries())
    .filter(entry => {
      const source = indexBeforeInitialization[entry.path]
      return entry.kind === 'file' && !isPdfWorkspaceDocumentBundled(entry.path)
        && source?.kind === 'url' && source.url === sourceUrl
    })
    .map(entry => entry.path))
  await resolveInitializedWorkspaceFs(args.fs)
  const saved = await findSavedUrlImport(args.fs, sourceUrl,
    candidate => !!parsePdfWorkspaceFrontmatter(candidate.text || '') && isPdfWorkspaceDocumentBundled(candidate.path))
  if (saved) {
    const entries = await args.fs.listEntries()
    const savedEntry = entries.find(entry => entry.path === saved.path)
    const currentPaths = new Set(entries.map(entry => entry.path))
    const removedPaths = [
      ...(savedEntry?.previousPaths || []).filter(path => legacyPaths.has(path) && !currentPaths.has(path)),
      ...await removeLegacyWebsiteStylePdfUrlArtifacts({ fs: args.fs, sourceUrl, keepPath: saved.path }),
      ...await removeLegacyFlatPdfUrlArtifacts({ fs: args.fs, sourceUrl, keepPath: saved.path }),
    ]
    return {
      createdPaths: [saved.path],
      sources: [{ path: saved.path, source: saved.source }],
      skipped: [],
      failed: [],
      ...(removedPaths.length ? { removedPaths } : {}),
      applyToGraph: shouldApplyImportedCanvasDocumentToGraph({ path: saved.path, text: saved.text }),
      corpusManifest: buildCorpusImportManifest({
        sourceUnits: [buildCorpusSourceUnit({
          workspacePath: saved.path,
          relativePath: saved.path,
          originalName: saved.path,
          text: saved.text,
          mimeHint: 'text/markdown',
          byteSize: saved.text.length,
          mediaKind: 'paper',
          status: 'cached',
          importMode: 'url',
        })],
        skipped: [],
        failed: [],
      }),
    }
  }

  const importId = beginPdfUrlImport()
  const reportProgress = (stage: 'fetching' | 'writing', targetPath?: string) => {
    updatePdfUrlImport(importId, stage, targetPath)
    const status = getPdfUrlImportStatusSnapshot()
    if (status?.id !== importId) return
    try {
      args.onProgress?.({ phase: stage, current: 0, label: formatPdfUrlImportProgress(status) })
    } catch {
      void 0
    }
  }
  try {
    reportProgress('fetching')
    const imported = await importPdfWorkspaceMarkdownFromUrl({
      url: sourceUrl,
      outputDirRel: readPdfWorkspaceOutputDirRel(),
    })
    const bundleName = buildPdfWorkspaceBundleFolderName(imported.name)
    const expectedBundlePath = normalizeWorkspacePath(`${importParentPath}/${bundleName}`)
    reportProgress('writing', expectedBundlePath)
    await ensureWorkspaceFolderTreeIfMissing({ fs: args.fs, folderPath: importParentPath })
    const bundlePath = await args.fs.createFolder({ parentPath: importParentPath, name: bundleName })
    const createdPath = await args.fs.createFile({ parentPath: bundlePath, name: imported.name, text: imported.text })
    const normalized = normalizeWorkspacePath(createdPath)
    const sources: WorkspaceImportResult['sources'] = [{ path: normalized, source: { kind: 'url', url: sourceUrl } }]
    await recordUrlImport(args.fs, normalized, sourceUrl)
    const removedPaths = [
      ...await removeLegacyWebsiteStylePdfUrlArtifacts({ fs: args.fs, sourceUrl, keepPath: normalized }),
      ...await removeLegacyFlatPdfUrlArtifacts({ fs: args.fs, sourceUrl, keepPath: normalized }),
    ]
    return {
      createdPaths: [normalized],
      sources,
      skipped: [],
      failed: [],
      ...(removedPaths.length ? { removedPaths } : {}),
      applyToGraph: shouldApplyImportedCanvasDocumentToGraph({ path: normalized, text: imported.text }),
      corpusManifest: buildCorpusImportManifest({
        sourceUnits: [buildCorpusSourceUnit({
          workspacePath: normalized,
          relativePath: imported.name,
          originalName: imported.name,
          text: imported.text,
          mimeHint: 'text/markdown',
          byteSize: imported.text.length,
          mediaKind: 'paper',
          status: 'parsed',
          importMode: 'url',
        })],
        skipped: [],
        failed: [],
      }),
    }
  } finally {
    endPdfUrlImport(importId)
  }
}
