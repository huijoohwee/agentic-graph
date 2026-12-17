import React from 'react'
import type { WorkspaceDeleteMode, WorkspacePath } from '@/features/workspace-fs/types'
import { WORKSPACE_ROOT_PATH, normalizeWorkspacePath, workspaceBasename, workspaceDocumentKey } from '@/features/workspace-fs/path'
import { isInitializationWorkspacePath } from '@/features/workspace-fs/workspaceFs'
import { deleteWorkspaceDocsMirrorEntry } from '@/features/workspace-fs/workspaceSeedLocalMirrorAuthority'
import { isWorkspaceBrowserRemovalPath, isWorkspaceBrowserRemovalSuppressed } from '@/features/workspace-fs/workspaceBrowserRemovalState'
import { clearWorkspaceSeedRemoval, isWorkspaceSeedRemovalSuppressed, recordWorkspaceSeedRemoval } from '@/features/workspace-fs/workspaceSeedRemovalState'
import {
  extractYamlFrontmatterBlock,
  normalizeWebpageFrontmatterView,
  parseWebpageFrontmatterMeta,
  readYamlFrontmatterValue,
  upsertWebpageFrontmatterMeta,
} from '@/lib/markdown/frontmatter'
import { fetchWorkspaceUrlContent } from '../workspaceImport'
import { looksLikeIncompleteWebpageMarkdown } from '../workspaceImport/webpageMarkdownFidelity'
import { loadWorkspaceSourceIndex, removeWorkspaceEntrySourcesForPrefix, setWorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import { isAgenticGraphWorkspaceSeedsPath } from 'grph-shared/collaboration/documentRepositoryAuthority'
import { runWorkspaceFsChangedBatch, suppressNextWorkspaceFsChangedEvent } from '@/features/workspace-fs/workspaceFsEvents'
import type { WorkspaceMutationActionsCtx, WorkspaceRefreshOptions } from './types'
import { syncWorkspaceTextState, writeWorkspaceFileAndSync } from '@/lib/markdown-workspace-runtime/markdownWorkspaceRuntime.io'
import { cancelMarkdownWorkspaceAutosaveSync } from '@/lib/markdown-workspace-runtime/markdownWorkspaceRuntime.stateSync'
import { captureWorkspaceSourceTextRevision, settleWorkspaceSourceTextTransactions } from '@/features/workspace-fs/workspaceSourceTextTransaction'
import { pauseWorkspaceDocsMirrorTextUpsertsUnderPath } from '@/features/workspace-fs/workspaceDocsMirrorTextUpsertQueue'
import { resolveWorkspaceImportSourceUrl, workspaceImportSourceUrlsMatch } from '../workspaceImport/sourceUrlIdentity'
import { assertWorkspaceRefreshBaseline, recordWorkspaceRefreshReceipt } from '../workspaceImport/refreshReceipt'
import { fetchPdfWorkspaceDoc } from '@/lib/pdf/pdfWorkspaceClient'
import { buildPdfWorkspaceMarkdownText } from '@/lib/pdf/pdfWorkspaceImportedMarkdown'
import { parsePdfWorkspaceFrontmatter } from '@/lib/pdf/pdfWorkspaceFrontmatter'
import { resolveWebsiteImportNodeRelativeDocumentPath, safeWebsitePathSegment } from '@/lib/websites/websitePathUtils'

const sha256Text = async (text: string): Promise<string> => {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('This browser cannot verify repo-backed seed content')
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

const pendingWorkspaceDeletePaths = new Set<WorkspacePath>()

function isWorkspacePathWithin(path: string, parent: string): boolean {
  return path === parent || path.startsWith(`${parent}/`)
}

function websiteImportDocumentPath(urlRaw: string): WorkspacePath | null {
  try {
    const url = new URL(urlRaw)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    return normalizeWorkspacePath(`/websites/${safeWebsitePathSegment(url.host)}/${resolveWebsiteImportNodeRelativeDocumentPath({ nodeUrl: url.href })}`)
  } catch { return null }
}

async function dismissWebsiteImportSessionForPath(args: {
  path: WorkspacePath; kind: 'file' | 'folder'; text: string; mode: WorkspaceDeleteMode; requireRemovalRecord: boolean
  persistBrowserRemoval?: () => Promise<void>
}): Promise<boolean> {
  const removed = args.mode === 'workspace'
    ? isWorkspaceBrowserRemovalSuppressed(args.path)
    : args.mode === 'repository' && isWorkspaceSeedRemovalSuppressed(args.path)
  if (args.requireRemovalRecord ? !removed : args.mode !== 'workspace' || !isWorkspaceBrowserRemovalPath(args.path)) return false
  const { finishWebsiteImportSelection, useWebsiteImportSelectionSession } = await import('@/features/source-files/websiteImportSelectionSession')
  const session = useWebsiteImportSelectionSession.getState().session
  if (!session || session.importing) return false
  const sourcePath = session.sourcePath ? normalizeWorkspacePath(session.sourcePath) : null
  const sessionPath = sourcePath || websiteImportDocumentPath(session.url)
  const folderCoversSession = args.kind === 'folder' && (
    (sessionPath !== null && isWorkspacePathWithin(sessionPath, args.path))
    || session.pages.some(page => isWorkspacePathWithin(normalizeWorkspacePath(page.path), args.path)))
  const fileUrl = args.kind === 'file'
    ? resolveWorkspaceImportSourceUrl(loadWorkspaceSourceIndex()[args.path], args.text)
    : ''
  const fileMatchesSession = args.kind === 'file' && (sourcePath === args.path
    || session.pages.some(page => normalizeWorkspacePath(page.path) === args.path)
    || (!!fileUrl && (workspaceImportSourceUrlsMatch(fileUrl, session.url)
      || session.pages.some(page => workspaceImportSourceUrlsMatch(fileUrl, page.url)))))
  if (!folderCoversSession && !fileMatchesSession) return false
  await args.persistBrowserRemoval?.()
  finishWebsiteImportSelection(null)
  return true
}

export function useWorkspaceMutationActions(args: {
  core: { status: ReturnType<typeof import('./core').useWorkspaceStatusHelpers> }
  ctx: WorkspaceMutationActionsCtx
}) {
  const { status } = args.core
  const {
    getFs,
    getOpenEditor,
    refresh,
    openedPath,
    selectionPath,
    activeDocumentKey,
    setActiveText,
    setEntries,
    lastLoadedRef,
    setActiveMarkdownDocument,
    setActivePathSafe,
    setSelectionPathSafe,
  } = args.ctx

  const writeMutationWorkspaceText = React.useCallback(
    async (
      path: WorkspacePath,
      text: string,
      options?: {
        getFsOverride?: () => ReturnType<typeof getFs>
        activeDocumentSourceUrl?: string | null
        skipWrite?: boolean
      },
    ) => {
      const normalized = normalizeWorkspacePath(path)
      const normalizedDocumentKey = workspaceDocumentKey(normalized)
      const synchronizeActiveDocument =
        openedPath === normalized ||
        (!!normalizedDocumentKey && normalizedDocumentKey === activeDocumentKey)
      const saved = await writeWorkspaceFileAndSync({
        path: normalized,
        text,
        getFs: options?.getFsOverride || getFs,
        skipWrite: options?.skipWrite,
        lastLoadedRef,
        setEntries,
        synchronizeActiveDocument,
        setActiveText,
        activeDocumentKey,
        activeDocumentSourceUrl: options?.activeDocumentSourceUrl ?? null,
        setActiveMarkdownDocument,
        resetParsedState: true,
      })
      if (!saved) throw new Error('The workspace changed before the content could be committed; retry after reloading the file')
    },
    [activeDocumentKey, getFs, lastLoadedRef, openedPath, setActiveMarkdownDocument, setActiveText, setEntries],
  )

  const extractRefreshedImageText = React.useCallback(
    async (text: string, path: WorkspacePath, signal?: AbortSignal): Promise<string> => {
      if (parseWebpageFrontmatterMeta(text)?.view !== 'markdown') return text
      const { materializeWebsiteDocumentAssets } = await import('../workspaceImport/websiteAssetBundle')
      const result = await materializeWebsiteDocumentAssets({
        fs: await getFs(),
        documentPath: path,
        text,
        signal,
        onProgress: (_phase, current, total) => status.setStatusProgress('Saving local images and OCR', current, total),
      })
      return result.text
    },
    [getFs, status],
  )

  const syncRenamedActiveWorkspacePath = React.useCallback(
    async (fs: Awaited<ReturnType<typeof getFs>>, remappedOpenedPath: WorkspacePath) => {
      setActivePathSafe(remappedOpenedPath)
      const latestText = String((await fs.readFileText(remappedOpenedPath)) || '')
      syncWorkspaceTextState({
        path: remappedOpenedPath,
        text: latestText,
        lastLoadedRef,
        setActiveText,
        activeDocumentKey: workspaceDocumentKey(remappedOpenedPath) || activeDocumentKey,
        activeDocumentSourceUrl: null,
        setActiveMarkdownDocument,
      })
    },
    [activeDocumentKey, lastLoadedRef, setActiveMarkdownDocument, setActivePathSafe, setActiveText],
  )

  const refreshFileFromSource = React.useCallback(
    async (path: WorkspacePath, renderedPageRequestUrl?: string, refreshOptions?: WorkspaceRefreshOptions): Promise<boolean> => {
      const normalized = normalizeWorkspacePath(path)
      const index = loadWorkspaceSourceIndex()
      const src = index[normalized]
      try {
        refreshOptions?.signal?.throwIfAborted()
        const fs = await getFs()
        const revision = captureWorkspaceSourceTextRevision(normalized)
        const prevText = await fs.readFileText(normalized)
        const pdfWorkspaceMeta = parsePdfWorkspaceFrontmatter(prevText)
        const sourceUrl = resolveWorkspaceImportSourceUrl(src, prevText)
        const canWrite = () => {
          refreshOptions?.signal?.throwIfAborted()
          const current = getOpenEditor?.()
          return current?.path !== normalized || !current.dirty
        }
        if (refreshOptions?.repairTablesFromCapture) {
          if (!canWrite()) throw new Error('Save the open editor changes before repairing this page')
          const { refreshWebsiteImportMarkdown } = await import('../workspaceImport/refreshWebsiteImportMarkdown')
          if (!prevText) throw new Error('This page has no saved HTML capture')
          const regenerated = await refreshWebsiteImportMarkdown(prevText, sourceUrl || '', refreshOptions.signal)
          if (!regenerated) throw new Error('This page has no saved HTML capture')
          const { repairCapturedMarkdownTables } = await import('../workspaceImport/repairCapturedMarkdownTables')
          const result = repairCapturedMarkdownTables(prevText, regenerated)
          refreshOptions.signal?.throwIfAborted()
          if (result.repaired || result.codeFences) {
            const saved = await writeWorkspaceFileAndSync({
              path: normalized, text: result.text, getFs, lastLoadedRef, setEntries, setActiveText, setActiveMarkdownDocument,
              activeDocumentKey: workspaceDocumentKey(normalized), activeDocumentSourceUrl: sourceUrl,
              expectedSourceRevision: revision, expectedWorkspaceText: prevText, expectedWorkspaceFs: fs, canWrite,
              synchronizeActiveDocument: () => {
                const current = getOpenEditor?.()
                return current ? current.path === normalized && !current.dirty : openedPath === normalized
              },
              resetParsedState: true,
            })
            if (!saved) throw new Error('The page changed during repair. Its newer edits were kept. Retry after saving.')
          }
          refreshOptions.onTableRepair?.({ repaired: result.repaired, unresolved: result.unresolved, codeFences: result.codeFences })
          return true
        }
        if (pdfWorkspaceMeta) {
          if (!canWrite()) throw new Error('Save the open editor changes before refreshing this PDF')
          if (!refreshOptions?.silent) status.setStatusProgress('Refreshing PDF')
          const fetched = await fetchPdfWorkspaceDoc({
            docId: pdfWorkspaceMeta.docId,
            outputDirRel: pdfWorkspaceMeta.outputDirRel,
            signal: refreshOptions?.signal,
            forceRefresh: true,
          })
          refreshOptions?.signal?.throwIfAborted()
          if (fetched.ok !== true) throw new Error(fetched.error || 'PDF refresh failed')
          const nextText = buildPdfWorkspaceMarkdownText({
            docId: pdfWorkspaceMeta.docId,
            outputDirRel: pdfWorkspaceMeta.outputDirRel,
            markdown: String(fetched.markdown || ''),
            documentName: workspaceBasename(normalized),
          }).text
          const saved = await writeWorkspaceFileAndSync({
            path: normalized, text: nextText, getFs, lastLoadedRef, setEntries, setActiveText, setActiveMarkdownDocument,
            activeDocumentKey: workspaceDocumentKey(normalized), activeDocumentSourceUrl: null,
            expectedSourceRevision: revision, expectedWorkspaceText: prevText, expectedWorkspaceFs: fs, canWrite,
            synchronizeActiveDocument: () => {
              const current = getOpenEditor?.()
              return current ? current.path === normalized && !current.dirty : openedPath === normalized
            },
            resetParsedState: true,
          })
          if (!saved) throw new Error('The PDF note changed during refresh. Its newer edits were kept. Retry after saving.')
          if (!refreshOptions?.silent) status.setStatusInfo('Refreshed from saved PDF')
          return true
        }
        if (!sourceUrl) {
          if (!refreshOptions?.silent) status.setStatusError('No URL source')
          return false
        }
        await assertWorkspaceRefreshBaseline(src, prevText)
        if (!canWrite()) throw new Error('Save the open editor changes before refreshing this page')
        if (!refreshOptions?.silent) status.setStatusProgress('Refreshing')
        const capturedRequestUrl = String(renderedPageRequestUrl || '').trim()
        const forceFullPageRefetch = Boolean(capturedRequestUrl) ||
          (src?.kind === 'url' && /^https?:\/\//i.test(sourceUrl) && typeof location !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))
          || looksLikeIncompleteWebpageMarkdown(prevText)
        const { refreshWebsiteImportMarkdown } = await import('../workspaceImport/refreshWebsiteImportMarkdown')
        const capturedText = forceFullPageRefetch ? null : await refreshWebsiteImportMarkdown(prevText || '', sourceUrl, refreshOptions?.signal)
        if (capturedText !== null) {
          refreshOptions?.signal?.throwIfAborted()
          const textWithOcr = await extractRefreshedImageText(capturedText, normalized, refreshOptions?.signal)
          const saved = await writeWorkspaceFileAndSync({
            path: normalized, text: textWithOcr, getFs, lastLoadedRef, setEntries, setActiveText, setActiveMarkdownDocument,
            activeDocumentKey: workspaceDocumentKey(normalized), activeDocumentSourceUrl: sourceUrl,
            expectedSourceRevision: revision, expectedWorkspaceText: prevText, expectedWorkspaceFs: fs, canWrite,
            synchronizeActiveDocument: () => {
              const current = getOpenEditor?.()
              return current ? current.path === normalized && !current.dirty : openedPath === normalized
            },
            resetParsedState: true,
          })
          if (!saved) throw new Error('The page changed during refresh. Its newer edits were kept. Retry after saving.')
          await recordWorkspaceRefreshReceipt({ path: normalized, source: src, sourceUrl, text: textWithOcr, previousText: prevText })
          if (!refreshOptions?.silent) status.setStatusInfo('Refreshed from saved HTML')
          return true
        }
        const prevFm = prevText ? extractYamlFrontmatterBlock(prevText) : null
        const prevMeta = prevText ? parseWebpageFrontmatterMeta(prevText) : null
        const prevViewRaw = prevFm ? readYamlFrontmatterValue(prevFm.rawBlock, 'kgWebpageView') : ''
        const prevHasImages = !!(prevFm && readYamlFrontmatterValue(prevFm.rawBlock, 'kgWebpageIncludeImages'))
        const prevHasFidelity = !!(prevFm && readYamlFrontmatterValue(prevFm.rawBlock, 'kgWebpageFidelityLevel'))

        const desiredView = prevViewRaw === 'html' ? 'html' : prevViewRaw === 'json' ? 'json' : prevViewRaw === 'markdown' ? 'markdown' : ''
        const viewHint = desiredView === 'markdown' ? 'markdown' : desiredView === 'json' ? 'json' : desiredView === 'html' ? 'html' : undefined

        const fetched = await fetchWorkspaceUrlContent(capturedRequestUrl || sourceUrl, {
          mode: forceFullPageRefetch ? 'import' : 'refresh',
          viewHint: forceFullPageRefetch ? 'markdown' : viewHint,
          bypassCache: forceFullPageRefetch,
          browserSessionId: refreshOptions?.browserSessionId,
          signal: refreshOptions?.signal,
          onProgress: refreshOptions?.silent ? undefined : p => status.setStatusProgress('Refreshing', p, 100),
        })
        refreshOptions?.signal?.throwIfAborted()
        if (capturedRequestUrl && !workspaceImportSourceUrlsMatch(sourceUrl, fetched.normalizedUrl)) {
          throw new Error('The rendered page URL does not match this file source; the saved document was preserved')
        }
        if (forceFullPageRefetch && looksLikeIncompleteWebpageMarkdown(fetched.text)) {
          throw Object.assign(new Error('The source returned only navigation or embedded shell content, so the saved document was preserved. This page may require a signed-in browser session; connect a matching API-native browser session or refresh from a rendered page.'), { code: 'WEBPAGE_CONTENT_INCOMPLETE' })
        }
        let nextText = fetched.text
        if (prevMeta && prevMeta.url) {
          if (desiredView) nextText = normalizeWebpageFrontmatterView(nextText, desiredView as 'html' | 'json' | 'markdown')
          if (prevHasImages || prevHasFidelity || prevMeta.siteRootRel) {
            nextText = upsertWebpageFrontmatterMeta(nextText, {
              url: prevMeta.url,
              view: desiredView === 'json' ? 'json' : desiredView === 'html' ? 'html' : 'markdown',
              siteRootRel: prevMeta.siteRootRel,
              includeImages: prevHasImages ? prevMeta.includeImages : undefined,
              fidelityLevel: prevHasFidelity ? prevMeta.fidelityLevel : undefined,
            })
          }
        }

        nextText = await extractRefreshedImageText(nextText, normalized, refreshOptions?.signal)
        const saved = await writeWorkspaceFileAndSync({
          path: normalized, text: nextText, getFs, lastLoadedRef, setEntries, setActiveText, setActiveMarkdownDocument,
          activeDocumentKey: workspaceDocumentKey(normalized), activeDocumentSourceUrl: fetched.normalizedUrl,
          expectedSourceRevision: revision, expectedWorkspaceText: prevText, expectedWorkspaceFs: fs, canWrite,
          synchronizeActiveDocument: () => {
            const current = getOpenEditor?.()
            return current ? current.path === normalized && !current.dirty : openedPath === normalized
          },
          resetParsedState: true,
        })
        if (!saved) throw new Error('The page changed during refresh. Its newer edits were kept. Retry after saving.')
        await recordWorkspaceRefreshReceipt({
          path: normalized, source: src, sourceUrl: fetched.normalizedUrl, text: nextText, previousText: prevText,
        })
        if (!refreshOptions?.silent) status.setStatusInfo('Refreshed')
        return true
      } catch (e) {
        if (refreshOptions?.signal?.aborted) return false
        const error = e as { message?: unknown; code?: unknown }
        const message = String(error?.message ?? e)
        refreshOptions?.onFailure?.({ code: typeof error?.code === 'string' ? error.code : undefined, message })
        if (!refreshOptions?.silent) {
          status.setStatusError(error?.code === 'WEBPAGE_CONTENT_INCOMPLETE'
            ? `Refresh failed: ${message} Use “Refresh from rendered page” for a page that requires sign-in.`
            : `Refresh failed: ${message}`)
        }
        return false
      }
    },
    [extractRefreshedImageText, getOpenEditor, getFs, lastLoadedRef, openedPath, setActiveMarkdownDocument, setActiveText, setEntries, status],
  )

  const deleteEntry = React.useCallback(
    async (path: WorkspacePath, mode: WorkspaceDeleteMode = 'workspace') => {
      const normalized = normalizeWorkspacePath(path)
      const repositorySeedPath = isAgenticGraphWorkspaceSeedsPath(normalized)
        && normalized.toLowerCase().endsWith('.md')
      if (isInitializationWorkspacePath(normalized) && !repositorySeedPath) {
        status.setStatusError('Delete disabled for initialization file')
        return
      }
      if (mode === 'repository' && !repositorySeedPath) {
        status.setStatusError('Only canonical Markdown seed files can be deleted from the repository')
        return
      }
      if (pendingWorkspaceDeletePaths.has(normalized)) return
      pendingWorkspaceDeletePaths.add(normalized)
      let seedRemovalAttempted = false
      let workspaceEntryDeleted = false
      let releaseMirrorUpserts: ((discardDeferredWrites: boolean) => void) | null = null
      try {
        status.setStatusProgress('Deleting')
        const fs = await getFs()
        await settleWorkspaceSourceTextTransactions()
        if (mode === 'repository') {
          releaseMirrorUpserts = await pauseWorkspaceDocsMirrorTextUpsertsUnderPath(normalized)
        }
        const target = (await fs.listEntries()).find(entry => normalizeWorkspacePath(entry.path) === normalized)
        if (!target) {
          const removed = await dismissWebsiteImportSessionForPath({
            path: normalized, kind: 'folder', text: '', mode, requireRemovalRecord: false,
            persistBrowserRemoval: () => fs.deleteEntry(normalized, { mirrorToHost: false }),
          })
          if (!removed) throw new Error('Workspace entry no longer exists')
          await refresh()
          status.setStatusInfo('Removed from browser workspace')
          return
        }
        const repositorySeed = repositorySeedPath && target.kind === 'file'
        if (mode === 'repository' && !repositorySeed) {
          throw new Error('Only canonical Markdown seed files can be deleted from the repository')
        }
        const expectedText = target.kind === 'file' ? await fs.readFileText(normalized) : null
        if (target.kind === 'file' && expectedText === null) throw new Error('Workspace file could not be read; it was preserved')

        if (repositorySeed) {
          seedRemovalAttempted = true
          recordWorkspaceSeedRemoval(normalized)
        }
        if (mode === 'repository') {
          const digest = await sha256Text(expectedText || '')
          if (!await deleteWorkspaceDocsMirrorEntry({ workspacePath: normalized, expectedSha256: digest })) {
            throw new Error('Repo-backed seed could not be verified or removed; the browser copy was retained')
          }
        }
        if (openedPath === normalized || openedPath?.startsWith(`${normalized}/`)) {
          cancelMarkdownWorkspaceAutosaveSync(openedPath)
          lastLoadedRef.current = null
          setActivePathSafe(WORKSPACE_ROOT_PATH)
          setSelectionPathSafe(WORKSPACE_ROOT_PATH)
          setActiveText('')
        }
        await runWorkspaceFsChangedBatch(async () => {
          suppressNextWorkspaceFsChangedEvent()
          await fs.deleteEntry(normalized, {
            mirrorToHost: false,
            ...(target.kind === 'file' ? { expectedText: expectedText || '' } : {}),
            ...(repositorySeed ? { allowInitializationSeedDelete: true } : {}),
          })
        })
        if ((await fs.listEntries()).some(entry => normalizeWorkspacePath(entry.path) === normalized)) {
          throw new Error('Workspace entry was preserved because the delete did not complete')
        }
        workspaceEntryDeleted = true
        let selectionDismissalError = ''
        try {
          await dismissWebsiteImportSessionForPath({
            path: normalized, kind: target.kind, text: expectedText || '', mode, requireRemovalRecord: true,
          })
        } catch (failure) {
          selectionDismissalError = String((failure as { message?: unknown })?.message ?? failure)
        }
        removeWorkspaceEntrySourcesForPrefix(normalized)
        await refresh()
        const deletedMessage = mode === 'repository' ? 'Repo-backed seed deleted' : 'Deleted'
        if (selectionDismissalError) status.setStatusError(`${deletedMessage}, but active website selection cleanup failed: ${selectionDismissalError}`)
        else status.setStatusInfo(deletedMessage)
      } catch (e) {
        if (seedRemovalAttempted && !workspaceEntryDeleted) clearWorkspaceSeedRemoval(normalized)
        status.setStatusError(`Delete failed: ${String((e as { message?: unknown })?.message ?? e)}`)
      } finally {
        releaseMirrorUpserts?.(workspaceEntryDeleted)
        pendingWorkspaceDeletePaths.delete(normalized)
      }
    },
    [getFs, refresh, status, openedPath, lastLoadedRef, setActivePathSafe, setSelectionPathSafe, setActiveText],
  )

  const renameEntry = React.useCallback(
    async (path: WorkspacePath, nextNameRaw: string) => {
      const sourcePath = normalizeWorkspacePath(path)
      const nextName = String(nextNameRaw || '').trim()
      if (!sourcePath || sourcePath === WORKSPACE_ROOT_PATH) return
      if (isInitializationWorkspacePath(sourcePath)) {
        status.setStatusError('Rename disabled for initialization file')
        return
      }
      if (!nextName || nextName.includes('/') || nextName.includes('\\')) {
        status.setStatusError('Invalid name')
        return
      }
      status.setStatusProgress('Renaming')
      try {
        const fs = await getFs()
        const list = await fs.listEntries()
        const target = list.find(e => normalizeWorkspacePath(e.path) === sourcePath)
        if (!target) {
          status.setStatusError('Path not found')
          return
        }
        const parentPath = normalizeWorkspacePath(target.parentPath || WORKSPACE_ROOT_PATH)
        const nextPath = normalizeWorkspacePath(`${parentPath === WORKSPACE_ROOT_PATH ? '' : parentPath}/${nextName}`)
        if (nextPath === sourcePath) {
          status.setStatusInfo('Unchanged')
          return
        }
        if (list.some(e => normalizeWorkspacePath(e.path) === nextPath)) {
          status.setStatusError('Name already exists')
          return
        }

        const sourceIndex = loadWorkspaceSourceIndex()
        const sourcePrefix = sourcePath.endsWith('/') ? sourcePath : `${sourcePath}/`
        const nextPrefix = nextPath.endsWith('/') ? nextPath : `${nextPath}/`
        await runWorkspaceFsChangedBatch(async () => {
          suppressNextWorkspaceFsChangedEvent()
          if (target.kind === 'file') {
            const text = String((await fs.readFileText(sourcePath)) || '')
            await fs.createFile({ parentPath, name: nextName, text })
          } else {
            await fs.createFolder({ parentPath, name: nextName })
            const descendants = list
              .filter(e => normalizeWorkspacePath(e.path).startsWith(sourcePrefix))
              .sort((a, b) => normalizeWorkspacePath(a.path).length - normalizeWorkspacePath(b.path).length)
            for (const entry of descendants) {
              const oldPath = normalizeWorkspacePath(entry.path)
              const rel = oldPath.slice(sourcePrefix.length)
              const mapped = normalizeWorkspacePath(`${nextPrefix}${rel}`)
              const mappedParent = normalizeWorkspacePath(entry.parentPath ? `${nextPath}/${normalizeWorkspacePath(entry.parentPath).slice(sourcePath.length + 1)}` : nextPath)
              if (entry.kind === 'folder') {
                await fs.createFolder({ parentPath: mappedParent, name: normalizeWorkspacePath(mapped).split('/').pop() || 'folder' })
              } else {
                const text = String((await fs.readFileText(oldPath)) || '')
                await fs.createFile({ parentPath: mappedParent, name: normalizeWorkspacePath(mapped).split('/').pop() || 'file.md', text })
              }
            }
          }

          await fs.deleteEntry(sourcePath)
        })
        removeWorkspaceEntrySourcesForPrefix(sourcePath)
        const applySourceMove = (fromPath: WorkspacePath, toPath: WorkspacePath) => {
          const src = sourceIndex[normalizeWorkspacePath(fromPath)]
          if (!src) return
          setWorkspaceEntrySource(toPath, src)
        }
        applySourceMove(sourcePath, nextPath)
        for (const [k] of Object.entries(sourceIndex)) {
          const normalized = normalizeWorkspacePath(k)
          if (!normalized.startsWith(sourcePrefix)) continue
          const rel = normalized.slice(sourcePrefix.length)
          applySourceMove(normalized, normalizeWorkspacePath(`${nextPrefix}${rel}`))
        }

        if (selectionPath && normalizeWorkspacePath(selectionPath).startsWith(sourcePrefix)) {
          const rel = normalizeWorkspacePath(selectionPath).slice(sourcePrefix.length)
          setSelectionPathSafe(normalizeWorkspacePath(`${nextPrefix}${rel}`))
        } else if (selectionPath && normalizeWorkspacePath(selectionPath) === sourcePath) {
          setSelectionPathSafe(nextPath)
        }
        const remappedOpenedPath = (() => {
          if (!openedPath) return null
          const normalizedOpened = normalizeWorkspacePath(openedPath)
          if (normalizedOpened === sourcePath) return nextPath
          if (normalizedOpened.startsWith(sourcePrefix)) {
            const rel = normalizedOpened.slice(sourcePrefix.length)
            return normalizeWorkspacePath(`${nextPrefix}${rel}`)
          }
          return null
        })()
        if (remappedOpenedPath) {
          await syncRenamedActiveWorkspacePath(fs, remappedOpenedPath)
        }

        await refresh()
        status.setStatusInfo('Renamed')
      } catch (e) {
        status.setStatusError(`Rename failed: ${String((e as { message?: unknown })?.message ?? e)}`)
      }
    },
    [
      getFs,
      openedPath,
      refresh,
      selectionPath,
      setSelectionPathSafe,
      status,
      syncRenamedActiveWorkspacePath,
    ],
  )

  const clearFile = React.useCallback(
    async (path: WorkspacePath) => {
      const normalized = normalizeWorkspacePath(path)
      status.setStatusProgress('Clearing')
      try {
        await writeMutationWorkspaceText(normalized, '')
        status.setStatusInfo('Cleared')
      } catch (e) {
        status.setStatusError(`Clear failed: ${String((e as { message?: unknown })?.message ?? e)}`)
      }
    },
    [status, writeMutationWorkspaceText],
  )

  const onDeleteEntry = React.useCallback((path: WorkspacePath, mode?: WorkspaceDeleteMode) => {
    return deleteEntry(path, mode)
  }, [deleteEntry])

  const onRenameEntry = React.useCallback((path: WorkspacePath, nextName: string) => {
    void renameEntry(path, nextName)
  }, [renameEntry])

  const onClearFile = React.useCallback((path: WorkspacePath) => {
    void clearFile(path)
  }, [clearFile])

  return {
    refreshFileFromSource,
    onDeleteEntry,
    onRenameEntry,
    onClearFile,
  }
}
