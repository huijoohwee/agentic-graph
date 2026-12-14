import { joinWorkspacePath, normalizeWorkspacePath, workspaceBasename } from '@/features/workspace-fs/path'
import type { WorkspacePath } from '@/features/workspace-fs/types'

export const PDF_WORKSPACE_ASSET_SUBFOLDER_NAME = 'assets'

export function stripPdfWorkspaceMarkdownSuffixes(value: string): string {
  const raw = String(value || '').trim()
  return raw.replace(/(?:\.md)+$/iu, '') || 'document'
}

export function buildPdfWorkspaceBundleFolderName(documentName: string): string {
  return stripPdfWorkspaceMarkdownSuffixes(documentName)
}

export function isPdfWorkspaceDocumentBundled(documentPath: WorkspacePath): boolean {
  const normalized = normalizeWorkspacePath(documentPath)
  const parentPath = normalized.slice(0, normalized.lastIndexOf('/')) || '/'
  return workspaceBasename(parentPath) === buildPdfWorkspaceBundleFolderName(workspaceBasename(normalized))
}

export function pdfWorkspaceBundlePath(documentPath: WorkspacePath): WorkspacePath {
  const normalized = normalizeWorkspacePath(documentPath)
  const parentPath = normalized.slice(0, normalized.lastIndexOf('/')) || '/'
  if (isPdfWorkspaceDocumentBundled(normalized)) return normalizeWorkspacePath(parentPath)
  const folderName = buildPdfWorkspaceBundleFolderName(workspaceBasename(normalized))
  return normalizeWorkspacePath(joinWorkspacePath(parentPath, folderName))
}

export function pdfWorkspaceDocumentPathInBundle(documentPath: WorkspacePath): WorkspacePath {
  const normalized = normalizeWorkspacePath(documentPath)
  return normalizeWorkspacePath(joinWorkspacePath(pdfWorkspaceBundlePath(normalized), workspaceBasename(normalized)))
}

export function pdfWorkspaceAssetFolderPath(documentPath: WorkspacePath): WorkspacePath {
  return normalizeWorkspacePath(joinWorkspacePath(pdfWorkspaceBundlePath(documentPath), PDF_WORKSPACE_ASSET_SUBFOLDER_NAME))
}
