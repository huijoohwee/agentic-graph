import { applySavedUrlVideoRenderer, isSavedUrlVideoDocument } from './savedUrlImportRenderer'
import { findSavedUrlImport, recordUrlImport, type SavedUrlImport } from './incrementalImport'
import { extractYamlFrontmatterBlock, extractYamlFrontmatterHeaderBlock, parseWebpageFrontmatterMeta, readYamlFrontmatterValue } from '@/lib/markdown/frontmatter'
import { readWorkspaceImportMarkdownSourceUrl, workspaceImportSourceUrlsMatch } from './sourceUrlIdentity'
import { parsePdfWorkspaceFrontmatter } from '@/lib/pdf/pdfWorkspaceFrontmatter'
import type { WorkspaceFs, WorkspacePath } from '@/features/workspace-fs/types'
import { WORKSPACE_ROOT_PATH, normalizeWorkspacePath } from '@/features/workspace-fs/path'
import { parseGitHubRepoUrl } from '../githubRepoApi'
import { importGitHubFolder } from '../githubRepoImport'
import type { WorkspaceImportProgress, WorkspaceImportResult, WorkspaceUrlContent } from './types'
import { fetchWorkspaceUrlContent } from './urlContent'
import { looksLikeUnavailableErrorPageText } from './webpageMarkdownFidelity'
import type { Canvas2dRendererId } from '@/lib/config.render'
import { normalizeWorkspaceUrlImportCanvas2dRenderer, videoUrlImportCanvasLines, type WorkspaceUrlImportDocumentModeId } from './canvasPresets'
import { shouldApplyImportedCanvasDocumentToGraph } from './applyPolicy'
import {
  persistImportedShareUrlArtifacts,
  resolveImportedShareUrlArtifactPathsForWrite,
} from './shareUrlExport'
import { persistImportedWebpageUrlArtifact } from './webpageUrlExport'
import { writeWorkspaceFileTextEnsuringFile } from '@/features/chat/chatWorkspaceFsWrite'
import { ensureWorkspaceFolderTreeIfMissing } from '@/features/workspace-fs/ensureFolderTreeIfMissing'
import { ensureWorkspaceDocsMirrorFolder, upsertWorkspaceDocsMirrorText } from '@/features/workspace-fs/workspaceSeedProvider'
import { saveWorkspaceWebsiteLocalCopy } from '@/features/workspace-fs/workspaceRevealInFileManager'
import { persistImportInventory } from '@/features/workspace-fs/importInventoryPersistence'
import { readPdfWorkspaceOutputDirRel } from '@/lib/pdf/pdfWorkspacePreferences'
import { importPdfWorkspaceMarkdownFromUrl } from '@/lib/pdf/pdfWorkspaceImportedMarkdown'
import { buildPdfWorkspaceBundleFolderName } from '@/lib/pdf/pdfWorkspacePathUtils'
import {
  beginPdfUrlImport,
  endPdfUrlImport,
  formatPdfUrlImportProgress,
  getPdfUrlImportStatusSnapshot,
  isPdfUrlImportCandidate,
  updatePdfUrlImport,
} from '@/lib/pdf/pdfUrlImportStatus'
import { buildCorpusImportManifest, buildCorpusSourceUnit } from '@/features/queryable-corpus/sourceFilesCorpusManifest'
import {
  buildStrybldrStoryboardDocument,
  buildStrybldrWorkspaceDocumentName,
  serializeStrybldrStoryboardMarkdown,
} from '@/features/strybldr/strybldrStoryboard'
import { importXrImageWorkspaceAssetsFromUrl, isXrImageAssetUrl } from './xrImageAssets'
import { materializeCsvJsonImportArtifacts } from './csvJsonConversion'
import { isVideoSequenceImportAsset, buildVideoSequenceWorkspaceDocumentName, buildVideoSequenceTimelineImportMarkdown, materializeVideoSequenceTimelineImportDocument } from './videoSequenceTimelineImport'
import { fitsVideoImportFile, VIDEO_IMPORT_SAMPLE_LIMIT } from './videoAgentImportPreview'
import { isLegacyVideoImportFolder } from '@/features/workspace-fs/videoImportDuplicates'
import { WORKSPACE_AUTHORED_NOTES_SOURCE_ROOT_PATH } from '@/features/workspace-fs/workspaceSourceRoots'
import { websiteSourceBundlePath } from '@/lib/websites/websitePathUtils'
import { getYouTubeId } from 'grph-shared/rich-media/providers'
import { looksLowFidelityWebpageMarkdown } from '@/lib/websites/webpageClientConvert'
import { normalizeGitHubBlobLikeUrl, unwrapUserProvidedText } from '@/lib/url'
import { importContentDigest, loadWorkspaceSourceIndex, setWorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'

/**
 * This describes the existing repository-aware workspace import route without
 * exposing the provider-specific parser to callers that only need its source
 * classification.
 */
export function isWorkspaceRepositoryImportUrl(rawUrl: string): boolean {
  return parseGitHubRepoUrl(String(rawUrl || '').trim()) !== null
}

const parentWorkspacePath = (value: string): string => {
  const normalized = normalizeWorkspacePath(value)
  const index = normalized.lastIndexOf('/')
  return index > 0 ? normalized.slice(0, index) : '/'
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
    const hasChildren = entries.some(entry => normalizeWorkspacePath(entry.parentPath || '') === current)
    if (hasChildren) return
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
  const entries = await args.fs.listEntries()
  for (const entry of entries) {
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
    await pruneEmptyWorkspaceFolders({
      fs: args.fs,
      startPath: parentWorkspacePath(path),
      stopAt: '/websites',
    })
  }
  if (removed.length > 0) {
    await persistImportInventory(args.fs)
    for (const path of removed) {
      await pruneEmptyWorkspaceFolders({
        fs: args.fs,
        startPath: parentWorkspacePath(path),
        stopAt: '/websites',
      })
    }
  }
  return removed
}

function rejectReusableSavedLowFidelityWebpageImport(saved: SavedUrlImport): boolean {
  const webpage = parseWebpageFrontmatterMeta(saved.text)
  if (!webpage || webpage.view !== 'markdown') return false
  const bodyText = extractYamlFrontmatterBlock(saved.text)?.bodyText || saved.text
  const normalizedBody = String(bodyText || '').trim()
  if (!normalizedBody) return true
  return looksLowFidelityWebpageMarkdown(normalizedBody) || looksLikeUnavailableErrorPageText('', normalizedBody)
}

async function writeImportedPageToExactDestination(args: {
  fs: WorkspaceFs
  path: WorkspacePath
  sourceUrl: string
  text: string
  mirrorToHost?: boolean
}): Promise<{ path: WorkspacePath; text: string; removedPaths: string[] }> {
  const path = normalizeWorkspacePath(args.path)
  if (!String(args.path).startsWith('/') || path === '/' || path !== args.path
    || path.split('/').some(part => part === '.' || part === '..')) {
    throw new Error('An in-place import requires an exact workspace file path.')
  }
  if (!workspaceImportSourceUrlsMatch(readWorkspaceImportMarkdownSourceUrl(args.text), args.sourceUrl)) {
    throw new Error('The imported page did not retain its source URL; the selected destination was left unchanged.')
  }
  const parentPath = normalizeWorkspacePath(path.slice(0, path.lastIndexOf('/')) || '/')
  const pathParts = path.split('/').filter(Boolean)
  const name = pathParts[pathParts.length - 1]
  if (!name) throw new Error('An in-place import requires a file name.')
  let text = args.text
  if (path.startsWith('/websites/')) {
    const { materializeWebsiteDocumentAssets } = await import('./websiteAssetBundle')
    text = (await materializeWebsiteDocumentAssets({
      fs: args.fs,
      documentPath: path,
      text,
      mirrorToHost: args.mirrorToHost,
    })).text
  }
  await ensureWorkspaceFolderTreeIfMissing({ fs: args.fs, folderPath: parentPath })
  const existing = await args.fs.readFileText(path)
  if (existing === null) {
    await args.fs.createFile({ parentPath, name, text, requireExactPath: true })
  } else {
    const existingUrl = readWorkspaceImportMarkdownSourceUrl(existing)
    if (!workspaceImportSourceUrlsMatch(existingUrl, args.sourceUrl)) {
      throw new Error(`Website destination belongs to another document: ${path}`)
    }
    await args.fs.writeFileText(path, text, { expectedText: existing })
  }
  if (args.mirrorToHost !== false) {
    if (path.startsWith('/websites/')) await saveWorkspaceWebsiteLocalCopy(path, text)
    else {
      await ensureWorkspaceDocsMirrorFolder({ workspacePath: parentPath })
      await upsertWorkspaceDocsMirrorText({ workspacePath: path, text })
    }
  }
  const removedPaths = path.startsWith('/websites/')
    ? await (await import('./webpageVariantReconciliation')).reconcileEquivalentWebpageArtifacts({
        fs: args.fs,
        keepPath: path,
        mirrorToHost: args.mirrorToHost !== false,
      })
    : []
  return { path, text, removedPaths }
}

async function acceptsSavedVideoAgentImport(fs: WorkspaceFs, saved: SavedUrlImport, requestedUrl: string, requireOwned: boolean): Promise<boolean> {
  const header = extractYamlFrontmatterHeaderBlock(saved.text)
  if (!header || readYamlFrontmatterValue(header.rawBlock, 'kgVideoAgentImport') !== 'true') return !requireOwned
  if (!fitsVideoImportFile(saved.text)) return false
  if (!readYamlFrontmatterValue(header.rawBlock, 'kgVideoAgentSourceDurationMs')) return false
  const sampled = readYamlFrontmatterValue(header.rawBlock, 'kgVideoAgentTranscriptPreview') === 'true'
  const folder = saved.path.slice(0, saved.path.lastIndexOf('/') + 1)
  const manifest = await fs.readFileText(folder + 'source.json')
  if (!manifest && sampled) return false
  if (manifest) {
    let requiredFiles: unknown
    try {
      const parsed = JSON.parse(manifest)
      if (!workspaceImportSourceUrlsMatch(parsed.sourceUrl, requestedUrl)) return false
      requiredFiles = parsed.requiredFiles
    } catch { return false }
    if (sampled || requiredFiles !== undefined) {
      if (!Array.isArray(requiredFiles) || !requiredFiles.includes('parse.json') || (sampled && !requiredFiles.includes('transcript.md'))) return false
      const present = new Set((await fs.listEntries()).filter(entry => entry.kind === 'file').map(entry => entry.path))
      if (!requiredFiles.every(name => typeof name === 'string' && !name.includes('/') && present.has(folder + name))) return false
      if (readYamlFrontmatterValue(header.rawBlock, 'kgVideoAgentStoredGraph') === 'true') return requiredFiles.includes('graph.md')
      // Sources without a frame adapter still own a complete, offline transcript document.
      try {
        const boxes = JSON.parse(await fs.readFileText(folder + 'frame-boxes.json') || 'null')
        if (Array.isArray(boxes) && boxes.length && boxes.every(box => box?.frameImageUrl === '')
          && /^kgVideoSequenceAnnotations:/m.test(header.rawBlock) && saved.state?.outputDigest) {
          const { importContentDigest } = await import('@/features/workspace-fs/sourceIndex')
          return saved.state.outputDigest === await importContentDigest(saved.text)
        }
      } catch { return false }
    }
  }
  if (!/^kgVideoSequenceAnnotations:[ \t]*(?:\r?$|\[)/m.test(header.rawBlock)) return false
  const [{ readVideoSequenceSourceAnnotations, resolveVideoSequenceSourceAnnotations },
    { readVideoSequenceTimelineModelFromMarkdown }, { parseMarkdownFrontmatter, splitMarkdownLines },
    { isPlainObject }, { buildMermaidGanttTimelineModel }, { readMermaidGanttFrameSamples }, { getNodeMediaSpec }] = await Promise.all([
    import('@/components/timeline/videoSequenceSourceAnnotations'), import('@/components/timeline/videoSequenceTimeline'),
    import('@/lib/markdown'), import('@/lib/graph/value'), import('@/lib/mermaid/mermaidGanttTimelineModel'),
    import('@/lib/mermaid/mermaidGanttFrameThumbnailToken'),
    import('@/lib/canvas/graph-elements/mediaSpec'),
  ])
  const parsed = parseMarkdownFrontmatter(splitMarkdownLines(saved.text), { maxNodes: 12000, maxDepth: 32 })
  const diagrams = isPlainObject(parsed.meta.flow_diagrams) ? parsed.meta.flow_diagrams.value : null
  const diagram = isPlainObject(diagrams) ? diagrams.video_media_timeline : null
  const typedNodes = isPlainObject(parsed.meta.flow_nodes) ? parsed.meta.flow_nodes.value : undefined
  const rawNodes = isPlainObject(parsed.meta.flow) ? parsed.meta.flow.nodes : undefined
  const nodes = typedNodes ?? rawNodes
  if (parsed.warnings.length || !isPlainObject(diagram) || diagram.type !== 'mermaid_gantt'
    || typeof diagram.value !== 'string' || !Array.isArray(nodes) || nodes.length > 64
    || (typedNodes !== undefined && rawNodes !== undefined)) return false
  const associations = readVideoSequenceSourceAnnotations(saved.text)
  const sources = readVideoSequenceTimelineModelFromMarkdown(saved.text)?.sources || []
  const groups = resolveVideoSequenceSourceAnnotations({ associations, sources,
    taskSpans: buildMermaidGanttTimelineModel(diagram.value).taskSpans })
  return groups.length > 0 && groups.length === associations.length && groups.every(group => {
    const targets = nodes.filter(node => isPlainObject(node) && node.id === group.association.frameAnalysisNodeId)
    const source = sources.find(item => item.id === group.association.sourceId)
    if (!(group.samples.length > 0 && readMermaidGanttFrameSamples(group.annotationSpan.raw).length <= VIDEO_IMPORT_SAMPLE_LIMIT
      && !!source && workspaceImportSourceUrlsMatch(source.sourceUrl, requestedUrl)
      && targets.length === 1 && isPlainObject(targets[0].properties)
      && targets[0].type === 'RichMediaPanel' && targets[0].properties.kind === 'video-agent-frame-analysis'
      && targets[0].properties['flow:widgetFormId'] === 'richMediaPanel'
      && typeof targets[0].properties.sourceUrl === 'string'
      && workspaceImportSourceUrlsMatch(targets[0].properties.sourceUrl, requestedUrl))) return false
    const media = getNodeMediaSpec(targets[0] as Parameters<typeof getNodeMediaSpec>[0])
    const html = media?.kind === 'iframe' ? media.srcDoc || '' : ''
    return /<section\b[^>]*data-kg-video-agent-frame-analysis="1"[^>]*data-kg-video-agent-frame-analysis-exact-samples="1"/.test(html)
      && /<img\b[^>]*data-kg-video-agent-frame-src="[^"]+"/.test(html)
      && /<section\b[^>]*data-kg-video-agent-frame-box-layer="1"/.test(html)
      && /<mark\b[^>]*data-kg-video-agent-detection-index=/.test(html)
      && Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)).some(script =>
        script[1].includes('var frames=[') && script[1].includes('function updateFrameImage(')
        && script[1].includes("'agentic-graph:render-frame'"))
  })
}

export async function importWorkspaceUrl(args: {
  fs: WorkspaceFs
  urlRaw: string
  parentPath?: WorkspacePath
  onProgress?: (p: WorkspaceImportProgress) => void
  canvas2dRenderer?: Canvas2dRendererId | null
  documentSemanticMode?: WorkspaceUrlImportDocumentModeId | null
  viewHint?: 'markdown' | 'json' | 'html'
  preferDirectFetch?: boolean
  browserSessionId?: string
  destinationPath?: WorkspacePath
  fetchUrlContent?: typeof fetchWorkspaceUrlContent
  fetchVideoFrames?: typeof fetch
  mirrorToHost?: boolean
}): Promise<WorkspaceImportResult> {
  const rawUrl = String(args.urlRaw || '').trim()
  if (!rawUrl) return { createdPaths: [], sources: [], skipped: [], failed: [] }
  const parentPath = args.parentPath || WORKSPACE_ROOT_PATH
  const isPdfUrl = isPdfUrlImportCandidate(rawUrl)
  const normalizedImportedUrl = normalizeGitHubBlobLikeUrl(unwrapUserProvidedText(rawUrl) || rawUrl) ?? rawUrl

  const writesFrames = args.mirrorToHost !== false && typeof (args.fetchVideoFrames ?? globalThis.window?.fetch) === 'function'
  const persistFrames = async (sourceUrl: string, content: Pick<WorkspaceUrlContent, 'text' | 'transcriptJsonText'>) => {
    const { saveTranscriptFrames } = await import('./transcriptFrames')
    await saveTranscriptFrames({ sourceUrl, text: content.text, transcriptJsonText: content.transcriptJsonText, onProgress: args.onProgress }, args.fetchVideoFrames)
  }

  let legacySource: WorkspaceUrlContent | null = null
  if (!isPdfUrl && /^https?:\/\//i.test(rawUrl) && !args.destinationPath && args.canvas2dRenderer !== 'storyboard'
    && (!args.documentSemanticMode || args.canvas2dRenderer)
    && (!args.viewHint || (args.viewHint === 'html' && args.canvas2dRenderer))) {
    const expectedFolder = websiteSourceBundlePath(rawUrl, normalizeWorkspacePath(parentPath))
    const legacyFolders = new Set<string>()
    const saved = await findSavedUrlImport(args.fs, rawUrl,
      async candidate => {
        if (!workspaceImportSourceUrlsMatch(candidate.source.url, rawUrl)) return false
        if ((args.canvas2dRenderer || args.documentSemanticMode) && !isSavedUrlVideoDocument(candidate.path, expectedFolder)) return false
        if (rejectReusableSavedLowFidelityWebpageImport(candidate)) return false
        const folder = candidate.path.slice(0, candidate.path.lastIndexOf('/'))
        const header = folder === expectedFolder ? null : extractYamlFrontmatterHeaderBlock(candidate.text)
        if (header && readYamlFrontmatterValue(header.rawBlock, 'kgVideoAgentImport') === 'true') {
          if (isLegacyVideoImportFolder(folder)) legacyFolders.add(folder)
          return false
        }
        return acceptsSavedVideoAgentImport(args.fs, candidate, rawUrl, !!getYouTubeId(rawUrl))
      })
    if (!saved && legacyFolders.size) {
      const { readLegacyVideoSource } = await import('./videoSourceBundle')
      for (const folder of [...legacyFolders].sort().reverse()) {
        legacySource = await readLegacyVideoSource(args.fs, folder, rawUrl)
        if (legacySource) break
      }
    }
    if (saved) {
      const savedVideo = isSavedUrlVideoDocument(saved.path, expectedFolder)
      let text = savedVideo
        ? await applySavedUrlVideoRenderer(args.fs, saved, normalizeWorkspaceUrlImportCanvas2dRenderer(args.canvas2dRenderer), args.documentSemanticMode, args.mirrorToHost)
        : saved.text
      let removedPaths: string[] = []
      if (!savedVideo && saved.path.startsWith('/websites/')) {
        const { materializeWebsiteDocumentAssets } = await import('./websiteAssetBundle')
        const prepared = await materializeWebsiteDocumentAssets({ fs: args.fs, documentPath: saved.path, text, mirrorToHost: args.mirrorToHost, includeIdentity: false })
        if (prepared.text !== saved.text) {
          await args.fs.writeFileText(saved.path, prepared.text, { expectedText: saved.text })
          if (args.mirrorToHost !== false) await saveWorkspaceWebsiteLocalCopy(saved.path, prepared.text)
          await recordUrlImport(args.fs, saved.path, readWorkspaceImportMarkdownSourceUrl(prepared.text) || saved.source.url)
        }
        text = prepared.text
        const { reconcileEquivalentWebpageArtifacts } = await import('./webpageVariantReconciliation')
        removedPaths = await reconcileEquivalentWebpageArtifacts({ fs: args.fs, keepPath: saved.path, mirrorToHost: args.mirrorToHost !== false })
      }
      if (writesFrames && /^kgVideoAgentImport:\s*true\s*$/m.test(saved.text)) {
        const { readLegacyVideoSource } = await import('./videoSourceBundle')
        const source = await readLegacyVideoSource(args.fs, saved.path.slice(0, saved.path.lastIndexOf('/')), saved.source.url)
        if (!source) throw new Error('The saved video transcript is unavailable for frame extraction.')
        await persistFrames(saved.source.url, source)
      }
      args.onProgress?.({ phase: 'writing', current: 1, total: 1, label: 'Reused saved source; Refresh from source checks for updates' })
      return { createdPaths: [saved.path], ...(savedVideo ? { applyToGraph: !saved.path.endsWith('.video-agent.source.md') } : {}), ...(removedPaths.length ? { removedPaths } : {}), sources: [{ path: saved.path, source: saved.source }], skipped: [], failed: [],
        corpusManifest: buildCorpusImportManifest({ sourceUnits: [buildCorpusSourceUnit({ workspacePath: saved.path,
          relativePath: saved.path, originalName: saved.path, text, status: 'cached', importMode: 'url' })], skipped: [], failed: [] }) }
    }
  }

  const repoRef = parseGitHubRepoUrl(rawUrl)
  if (repoRef) {
    return importGitHubFolder({ fs: args.fs, repoRef, parentPath, onProgress: args.onProgress })
  }

  if (isXrImageAssetUrl(rawUrl)) {
    try {
      args.onProgress?.({ phase: 'fetching', current: 0, label: 'Fetching XR image asset' })
    } catch {
      void 0
    }
    const imported = await importXrImageWorkspaceAssetsFromUrl({
      fs: args.fs,
      url: rawUrl,
      parentPath: '/image/agentic-graph/xr',
    })
    try {
      args.onProgress?.({ phase: 'writing', current: imported.createdPaths.length, total: imported.createdPaths.length, label: 'Writing XR image assets' })
    } catch {
      void 0
    }
    const sourceUnit = buildCorpusSourceUnit({
      workspacePath: imported.createdPaths[0] || rawUrl,
      relativePath: rawUrl,
      originalName: rawUrl,
      text: imported.sourceText,
      mimeHint: 'image/*',
      byteSize: imported.sourceText.length,
      mediaKind: 'image',
      status: 'parsed',
      importMode: 'url',
    })
    return {
      createdPaths: imported.createdPaths,
      sources: imported.sources,
      skipped: [],
      failed: [],
      applyToGraph: true,
      corpusManifest: buildCorpusImportManifest({
        sourceUnits: [sourceUnit],
        skipped: [],
        failed: [],
      }),
    }
  }

  if (isPdfUrl) {
    const sourceUrl = normalizedImportedUrl
    const importParentPath = normalizeWorkspacePath(
      parentPath === WORKSPACE_ROOT_PATH ? WORKSPACE_AUTHORED_NOTES_SOURCE_ROOT_PATH : parentPath,
    )
    if (args.destinationPath) {
      throw new Error('PDF URL import uses a PDF workspace bundle and cannot be saved to one page destination.')
    }
    if (args.canvas2dRenderer || args.documentSemanticMode) {
      throw new Error('PDF URL import does not support renderer-specific Import URL variants.')
    }
    const saved = await findSavedUrlImport(args.fs, sourceUrl, candidate => !!parsePdfWorkspaceFrontmatter(candidate.text || ''))
    if (saved) {
      const removedPaths = await removeLegacyWebsiteStylePdfUrlArtifacts({
        fs: args.fs,
        sourceUrl,
        keepPath: saved.path,
      })
      return {
        createdPaths: [saved.path],
        sources: [{ path: saved.path, source: saved.source }],
        skipped: [],
        failed: [],
        ...(removedPaths.length ? { removedPaths } : {}),
        applyToGraph: shouldApplyImportedCanvasDocumentToGraph({
          path: saved.path,
          text: saved.text,
        }),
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
    const pdfImportId = beginPdfUrlImport()
    const reportPdfProgress = (stage: 'fetching' | 'writing', targetPath?: string) => {
      updatePdfUrlImport(pdfImportId, stage, targetPath)
      const status = getPdfUrlImportStatusSnapshot()
      if (status?.id !== pdfImportId) return
      try {
        args.onProgress?.({ phase: stage, current: 0, label: formatPdfUrlImportProgress(status) })
      } catch {
        void 0
      }
    }
    try {
      reportPdfProgress('fetching')
      const imported = await importPdfWorkspaceMarkdownFromUrl({
        url: sourceUrl,
        outputDirRel: readPdfWorkspaceOutputDirRel(),
      })
      const bundleName = buildPdfWorkspaceBundleFolderName(imported.name)
      const expectedBundlePath = normalizeWorkspacePath(`${importParentPath}/${bundleName}`)
      reportPdfProgress('writing', expectedBundlePath)
      await ensureWorkspaceFolderTreeIfMissing({ fs: args.fs, folderPath: importParentPath })
      const bundlePath = await args.fs.createFolder({
        parentPath: importParentPath,
        name: bundleName,
      })
      const createdPath = await args.fs.createFile({
        parentPath: bundlePath,
        name: imported.name,
        text: imported.text,
      })
      const normalized = normalizeWorkspacePath(createdPath)
      const sources: WorkspaceImportResult['sources'] = [{ path: normalized, source: { kind: 'url', url: sourceUrl } }]
      await recordUrlImport(args.fs, normalized, sourceUrl)
      const removedPaths = await removeLegacyWebsiteStylePdfUrlArtifacts({
        fs: args.fs,
        sourceUrl,
        keepPath: normalized,
      })
      return {
        createdPaths: [normalized],
        sources,
        skipped: [],
        failed: [],
        ...(removedPaths.length ? { removedPaths } : {}),
        applyToGraph: shouldApplyImportedCanvasDocumentToGraph({
          path: normalized,
          text: imported.text,
        }),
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
      endPdfUrlImport(pdfImportId)
    }
  }

  try {
    args.onProgress?.({ phase: 'fetching', current: 0, label: 'Fetching' })
  } catch {
    void 0
  }
  const fetchUrlContentImpl = args.fetchUrlContent || fetchWorkspaceUrlContent
  const fetched = legacySource ?? await fetchUrlContentImpl(rawUrl, {
    mode: 'import',
    viewHint: args.viewHint === 'json' ? 'json' : args.viewHint === 'html' ? 'html' : 'markdown',
    canvas2dRenderer: args.canvas2dRenderer,
    documentSemanticMode: args.documentSemanticMode,
    preferDirectFetch: args.preferDirectFetch,
    browserSessionId: args.browserSessionId,
    bypassCache: Boolean(args.browserSessionId),
    onProgress: p => {
      try {
        args.onProgress?.({ phase: 'fetching', current: p, total: 100, label: 'Fetching' })
      } catch {
        void 0
      }
    },
  })
  try {
    args.onProgress?.({ phase: 'writing', current: 0, label: 'Writing' })
  } catch {
    void 0
  }
  const sourceUrl = fetched.normalizedUrl || rawUrl
  const sharePrimaryPaths = await resolveImportedShareUrlArtifactPathsForWrite({
    fs: args.fs,
    url: sourceUrl,
    importedName: fetched.name,
    importedTitle: fetched.title,
    importedText: fetched.text,
  })
  const sharePrimaryPath = sharePrimaryPaths?.exportMarkdownPath || null
  if (args.destinationPath && (sharePrimaryPath || fetched.sourceMediaKind === 'video'
    || args.canvas2dRenderer || args.documentSemanticMode)) {
    throw new Error('This URL produces multiple import artifacts and cannot be saved to one page destination.')
  }
  const materializeVideo = async () => {
    const { materializeVideoAgentUrlImportDocument } = await import('./videoAgentUrlImport')
    return materializeVideoAgentUrlImportDocument({
      fs: args.fs, parentPath, sourceName: fetched.name, sourceText: fetched.text,
      canvas2dRenderer: args.canvas2dRenderer, documentSemanticMode: args.documentSemanticMode,
      sourceTranscriptJsonText: fetched.transcriptJsonText, sourceUrl, mirrorToHost: args.mirrorToHost,
    })
  }
  const asset = { originalName: fetched.name.replace(/\.source\.md$/i, ''), relativePath: sourceUrl, sourceUrl,
    mimeHint: fetched.sourceMimeHint, byteSize: fetched.sourceMediaKind === 'video' ? new TextEncoder().encode(fetched.text).length : undefined, importMode: 'url' as const }
  const preferVideoAgent = args.canvas2dRenderer !== 'storyboard' && (!!fetched.transcriptJsonText || !isVideoSequenceImportAsset(asset))
  const videoCanvasLines = videoUrlImportCanvasLines(args.canvas2dRenderer, args.documentSemanticMode)
  const primaryVideo = args.canvas2dRenderer !== 'storyboard' && fetched.sourceMediaKind === 'video' && !sharePrimaryPath
  const materializePrimaryVideo = async () => {
    if (preferVideoAgent) return materializeVideo()
    const { persistVideoSourceBundle } = await import('./videoSourceBundle')
    const folder = websiteSourceBundlePath(sourceUrl, normalizeWorkspacePath(parentPath))
    const path = folder + '/' + buildVideoSequenceWorkspaceDocumentName([asset])
    await persistVideoSourceBundle(args.fs, folder, [{ path, text: buildVideoSequenceTimelineImportMarkdown([asset], args.canvas2dRenderer ? videoCanvasLines : undefined) }], args.mirrorToHost)
    return path
  }
  const exactDestinationPath = args.destinationPath ? normalizeWorkspacePath(args.destinationPath) : ''
  const webpageUrlArtifact = sharePrimaryPath || primaryVideo
    ? null
    : exactDestinationPath
      ? null
      : await persistImportedWebpageUrlArtifact({
        fs: args.fs,
        url: sourceUrl,
        importedName: fetched.name,
        importedText: fetched.text,
        mirrorToHost: args.mirrorToHost,
      })
  const webpageUrlArtifactPath = webpageUrlArtifact?.exportMarkdownPath || null
  const exactDestination = exactDestinationPath
    ? await writeImportedPageToExactDestination({
        fs: args.fs,
        path: exactDestinationPath,
        sourceUrl,
        text: fetched.text,
        mirrorToHost: args.mirrorToHost,
      })
    : null
  const importedWorkspacePath = !sharePrimaryPath && !exactDestination && !webpageUrlArtifactPath && fetched.name.includes('/')
    ? normalizeWorkspacePath(fetched.name)
    : ''
  const createdPath = primaryVideo ? await materializePrimaryVideo() : sharePrimaryPath
    ? (await writeWorkspaceFileTextEnsuringFile({
        fs: args.fs,
        path: sharePrimaryPath,
        text: fetched.text,
      }), sharePrimaryPath)
    : exactDestination
      ? exactDestination.path
      : webpageUrlArtifactPath
        ? webpageUrlArtifactPath
        : importedWorkspacePath
          ? (await writeWorkspaceFileTextEnsuringFile({
              fs: args.fs,
              path: importedWorkspacePath,
              text: fetched.text,
            }), importedWorkspacePath)
          : await args.fs.createFile({ parentPath, name: fetched.name, text: fetched.text })
  try {
    args.onProgress?.({ phase: 'writing', current: 1, total: 1, label: 'Writing' })
  } catch {
    void 0
  }
  const normalized = normalizeWorkspacePath(createdPath)
  const persistedPrimaryText = exactDestination?.text || webpageUrlArtifact?.text || fetched.text
  const persistedShareArtifacts = await persistImportedShareUrlArtifacts({
    fs: args.fs,
    url: sourceUrl,
    importedName: fetched.name,
    importedTitle: fetched.title,
    importedText: fetched.text,
    importedThinkingText: fetched.thinkingText,
    ...(fetched.thinkingTextTask ? { importedThinkingTextTask: fetched.thinkingTextTask } : {}),
    importedWorkspacePath: normalized,
    mirrorToHost: args.mirrorToHost,
  })
  const sources: WorkspaceImportResult['sources'] = [{ path: normalized, source: { kind: 'url', url: webpageUrlArtifact?.sourceUrl || sourceUrl } }]
  const jsonSourceDocuments: NonNullable<WorkspaceImportResult['jsonSourceDocuments']> = []
  const removedPaths = [
    ...(webpageUrlArtifact?.removedPaths || []),
    ...(persistedShareArtifacts?.removedPaths || []),
    ...(exactDestination?.removedPaths || []),
  ]
  if (persistedShareArtifacts) {
    const knownSourcePaths = new Set(sources.map(item => normalizeWorkspacePath(item.path)))
    const artifactPaths = [persistedShareArtifacts.exportMarkdownPath, persistedShareArtifacts.exportThinkingPath]
      .filter((path): path is string => typeof path === 'string' && !!path.trim())
    for (const path of artifactPaths) {
      const artifactPath = normalizeWorkspacePath(path)
      if (!artifactPath || knownSourcePaths.has(artifactPath)) continue
      knownSourcePaths.add(artifactPath)
      sources.push({ path: artifactPath, source: { kind: 'url', url: sourceUrl } })
    }
  }
  const sourceUnit = buildCorpusSourceUnit({
    workspacePath: normalized,
    relativePath: fetched.name,
    originalName: fetched.name,
    text: persistedPrimaryText,
    mimeHint: fetched.sourceMimeHint || 'text/markdown',
    byteSize: persistedPrimaryText.length,
    mediaKind: fetched.sourceMediaKind,
    status: 'parsed',
    importMode: 'url',
  })
  const applyToGraph = shouldApplyImportedCanvasDocumentToGraph({
    path: normalized || fetched.name,
    text: persistedPrimaryText,
  })
  const createdPaths: WorkspacePath[] = [normalized]
  const csvJsonDerived = await materializeCsvJsonImportArtifacts({
    fs: args.fs,
    sourcePath: normalized,
    sourceName: fetched.name,
    sourceText: persistedPrimaryText,
    source: { kind: 'url', url: sourceUrl },
    options: { sourceKind: 'url', sourceUrl },
  })
  if (csvJsonDerived.createdPaths.length > 0 || csvJsonDerived.jsonSourceDocuments.length > 0) {
    createdPaths.push(...csvJsonDerived.createdPaths)
    sources.push(...csvJsonDerived.sources)
    jsonSourceDocuments.push(...csvJsonDerived.jsonSourceDocuments)
  }
  let effectiveApplyToGraph = primaryVideo ? !normalized.endsWith('.video-agent.source.md') : applyToGraph
  const removedVideoSourcePaths: WorkspacePath[] = []
  if (sourceUnit.mediaKind === 'video' && !primaryVideo) {
    let videoPath = preferVideoAgent ? await materializeVideo() : await materializeVideoSequenceTimelineImportDocument({
      fs: args.fs, parentPath,
      canvasLines: videoCanvasLines,
      assets: [{
        workspacePath: normalized, relativePath: sourceUrl,
        originalName: fetched.name.replace(/\.source\.md$/i, '') || fetched.name,
        sourceUrl, mimeHint: fetched.sourceMimeHint || '', byteSize: fetched.text.length, importMode: 'url',
      }],
    })
    if (!videoPath && args.canvas2dRenderer !== 'storyboard') videoPath = await materializeVideo()
    if (videoPath) {
      await args.fs.deleteEntry(normalized)
      removedVideoSourcePaths.push(normalized)
      createdPaths[0] = videoPath
      sources[0] = { path: videoPath, source: { kind: 'url', url: sourceUrl } }
      effectiveApplyToGraph = !videoPath.endsWith('.video-agent.source.md')
    }
  }
  if (args.canvas2dRenderer === 'storyboard') {
    const storyDoc = buildStrybldrStoryboardDocument({
      sourceUnits: [sourceUnit],
      mediaUrlBySourceUnitId: { [sourceUnit.id]: sourceUrl },
    })
    const storySource = storyDoc.sources[0] || null
    if (storySource) {
      const storyName = buildStrybldrWorkspaceDocumentName(storySource)
      const storyPath = await args.fs.createFile({
        parentPath,
        name: storyName,
        text: serializeStrybldrStoryboardMarkdown(storyDoc),
      })
      const normalizedStoryPath = normalizeWorkspacePath(storyPath)
      createdPaths.unshift(normalizedStoryPath)
      sources.unshift({ path: normalizedStoryPath, source: { kind: 'url', url: sourceUrl } })
      effectiveApplyToGraph = true
    }
  }
  // Multi-output format owners retain their own replay semantics; a single row cannot represent that set.
  if (/^https?:\/\//i.test(sourceUrl) && createdPaths.length === 1) await recordUrlImport(args.fs, createdPaths[0], webpageUrlArtifact?.sourceUrl || sourceUrl)
  if (writesFrames && fetched.sourceMediaKind === 'video') await persistFrames(sourceUrl, fetched)
  return {
    createdPaths,
    sources,
    ...(removedPaths.length > 0 || removedVideoSourcePaths.length > 0 ? { removedPaths: [...removedPaths, ...removedVideoSourcePaths] } : {}),
    ...(jsonSourceDocuments.length > 0 ? { jsonSourceDocuments } : {}),
    skipped: [],
    failed: [],
    applyToGraph: effectiveApplyToGraph,
    corpusManifest: buildCorpusImportManifest({
      sourceUnits: [sourceUnit],
      skipped: [],
      failed: [],
    }),
  }
}
