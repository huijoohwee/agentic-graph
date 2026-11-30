import type { WorkspaceFs, WorkspacePath } from '@/features/workspace-fs/types'
import { normalizeWorkspacePath } from '@/features/workspace-fs/path'
import { ensureWorkspaceFolderTreeIfMissing } from '@/features/workspace-fs/ensureFolderTreeIfMissing'
import { ensureMarkdownFileName } from '@/features/workspace-fs/upsertWorkspaceTextDocument'
import { ensureWorkspaceDocsMirrorFolder, upsertWorkspaceDocsMirrorText } from '@/features/workspace-fs/workspaceSeedProvider'
import { resolveWebsiteImportNodeRelativeDocumentPath, safeWebsitePathSegment } from '@/lib/websites/websitePathUtils'
import { saveWorkspaceWebsiteLocalCopy } from '@/features/workspace-fs/workspaceRevealInFileManager'
import { readWorkspaceImportMarkdownSourceUrl, workspaceImportSourceUrlsMatch } from './sourceUrlIdentity'
import { readWebpageIdentity, webpageSourcePageKey, type WebpageIdentity } from './webpageIdentity'
import { materializeWebsiteDocumentAssets } from './websiteAssetBundle'
import { reconcileEquivalentWebpageArtifacts } from './webpageVariantReconciliation'

const hasWebpageSourceFrontmatter = (text: string): boolean =>
  !!readWorkspaceImportMarkdownSourceUrl(text)

const isHttpUrl = (value: string): boolean => /^https?:\/\//i.test(String(value || '').trim())

const readParentPath = (path: string): WorkspacePath => {
  const normalized = normalizeWorkspacePath(path)
  const idx = normalized.lastIndexOf('/')
  return idx > 0 ? normalizeWorkspacePath(normalized.slice(0, idx)) : '/'
}

const isMarkdownPath = (path: string): boolean => /\.(?:md|markdown|mdx|mmd)$/i.test(String(path || ''))

const hasNumericCollisionSuffix = (path: string): boolean => /-\d+\.(?:md|markdown|mdx|mmd)$/i.test(String(path || '').split('/').pop() || '')

const stripNumericCollisionSuffixFromMarkdownFileName = (name: string): string =>
  String(name || '').replace(/-\d+(\.(?:md|markdown|mdx|mmd))$/i, '$1')

type ExistingWebpageArtifact = { path: string; text: string; sourceUrl: string; exact: boolean }

const hasUrlQuery = (value: string): boolean => {
  try { return !!new URL(value).search } catch { return false }
}

const findExistingWebpageArtifact = async (args: {
  fs: WorkspaceFs
  rootFolderPath: string
  url: string
  identity: WebpageIdentity
}): Promise<ExistingWebpageArtifact | null> => {
  const root = normalizeWorkspacePath(args.rootFolderPath)
  const pageKey = webpageSourcePageKey(args.url)
  const candidates: ExistingWebpageArtifact[] = []
  for (const entry of await args.fs.listEntries()) {
    if (entry.kind !== 'file') continue
    const path = normalizeWorkspacePath(entry.path)
    if (!isMarkdownPath(path) || readParentPath(path) !== root) continue
    const text = await args.fs.readFileText(path)
    const existingSourceUrl = text === null ? '' : readWorkspaceImportMarkdownSourceUrl(text)
    if (!text || !existingSourceUrl) continue
    const exact = workspaceImportSourceUrlsMatch(args.url, existingSourceUrl)
    if (!exact) {
      if (!pageKey || webpageSourcePageKey(existingSourceUrl) !== pageKey) continue
      const identity = await readWebpageIdentity(text)
      if (identity.pageSha256 !== args.identity.pageSha256) continue
    }
    candidates.push({ path, text, sourceUrl: existingSourceUrl, exact })
  }
  candidates.sort((a, b) => Number(b.exact) - Number(a.exact)
    || Number(hasUrlQuery(a.sourceUrl)) - Number(hasUrlQuery(b.sourceUrl))
    || Number(hasNumericCollisionSuffix(a.path)) - Number(hasNumericCollisionSuffix(b.path))
    || a.path.localeCompare(b.path))
  return candidates[0] || null
}

export const isImportedWebpageUrlArtifactEligible = (args: {
  url: string
  importedName: string
  importedText: string
}): boolean => {
  if (!isHttpUrl(args.url)) return false
  if (!/\.(?:md|markdown|mdx|mmd)$/i.test(ensureMarkdownFileName(args.importedName))) return false
  return hasWebpageSourceFrontmatter(args.importedText)
}

export const persistImportedWebpageUrlArtifact = async (args: {
  fs: WorkspaceFs
  url: string
  importedName: string
  importedText: string
  rootFolderPath?: string
  mirrorToHost?: boolean
}): Promise<null | { exportMarkdownPath: string; sourceUrl: string; text: string; removedPaths?: string[] }> => {
  if (!isImportedWebpageUrlArtifactEligible(args)) return null
  const explicitRoot = String(args.rootFolderPath || '').trim()
  const urlPath = `/websites/${safeWebsitePathSegment(new URL(args.url).host)}/${resolveWebsiteImportNodeRelativeDocumentPath({ nodeUrl: args.url })}`
  const rootFolderPath = normalizeWorkspacePath(explicitRoot || readParentPath(urlPath))
  if (!rootFolderPath || rootFolderPath === '/') return null

  const importedText = String(args.importedText || '').trimEnd() + '\n'
  const identity = await readWebpageIdentity(importedText)
  const fileName = explicitRoot ? ensureMarkdownFileName(args.importedName) : urlPath.slice(urlPath.lastIndexOf('/') + 1)
  const primaryFileName = explicitRoot ? stripNumericCollisionSuffixFromMarkdownFileName(fileName) || fileName : fileName
  const sourceMatch = await findExistingWebpageArtifact({ fs: args.fs, rootFolderPath, url: args.url, identity })
  const canonicalPrimaryPath = normalizeWorkspacePath(`${rootFolderPath}/${primaryFileName}`)
  const primaryPath = sourceMatch && !hasNumericCollisionSuffix(sourceMatch.path) ? sourceMatch.path : canonicalPrimaryPath
  const aliasMatch = !!sourceMatch && !sourceMatch.exact && sourceMatch.path === primaryPath
  let existing = await args.fs.readFileText(primaryPath)
  let exportMarkdownPath = primaryPath

  if (existing !== null) {
    const existingSourceUrl = readWorkspaceImportMarkdownSourceUrl(existing)
    if (!existingSourceUrl || (!workspaceImportSourceUrlsMatch(args.url, existingSourceUrl) && !aliasMatch)) {
      if (!explicitRoot) throw new Error(`Website destination belongs to another document: ${primaryPath}`)
      await ensureWorkspaceFolderTreeIfMissing({ fs: args.fs, folderPath: rootFolderPath })
      exportMarkdownPath = await args.fs.createFile({ parentPath: rootFolderPath, name: fileName, text: importedText })
      existing = importedText
    }
  }

  if (exportMarkdownPath === primaryPath) {
    await ensureWorkspaceFolderTreeIfMissing({ fs: args.fs, folderPath: readParentPath(exportMarkdownPath) })
    if (existing === null) {
      exportMarkdownPath = await args.fs.createFile({ parentPath: rootFolderPath, name: primaryFileName, text: importedText, requireExactPath: !explicitRoot })
      existing = importedText
    }
  }

  const sourceUrl = aliasMatch ? sourceMatch!.sourceUrl : args.url
  const prepared = await materializeWebsiteDocumentAssets({
    fs: args.fs,
    documentPath: exportMarkdownPath,
    text: aliasMatch ? existing! : importedText,
    mirrorToHost: args.mirrorToHost !== false,
  })
  if (prepared.text !== existing) await args.fs.writeFileText(exportMarkdownPath, prepared.text, { expectedText: existing })
  if (args.mirrorToHost !== false) {
    if (exportMarkdownPath.startsWith('/websites/')) await saveWorkspaceWebsiteLocalCopy(exportMarkdownPath, prepared.text)
    else {
      await ensureWorkspaceDocsMirrorFolder({ workspacePath: readParentPath(exportMarkdownPath) })
      await upsertWorkspaceDocsMirrorText({ workspacePath: exportMarkdownPath, text: prepared.text })
    }
  }
  const removedPaths = await reconcileEquivalentWebpageArtifacts({ fs: args.fs, keepPath: exportMarkdownPath, mirrorToHost: args.mirrorToHost !== false })
  return { exportMarkdownPath: normalizeWorkspacePath(exportMarkdownPath), sourceUrl, text: prepared.text, ...(removedPaths.length > 0 ? { removedPaths } : {}) }
}
