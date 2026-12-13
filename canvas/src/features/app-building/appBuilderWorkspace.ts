import { getWorkspaceFs } from '@/features/workspace-fs/workspaceFs'
import { normalizeWorkspacePath } from '@/features/workspace-fs/path'
import { loadWorkspaceSourceIndex, type WorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import { resolveWorkspaceImportSourceUrl } from '@/features/markdown-workspace/workspaceImport/sourceUrlIdentity'
import { useGraphStore } from '@/hooks/useGraphStore'
import type { GraphData } from '@/lib/graph/types'
import { readSubgraphs } from '@/lib/graph/subgraphs'
import { unwrapGraphCellValue } from '@/lib/graph/nodeProperties'
import { normalizeComposedSourcePath } from '@/features/source-files/composedSourceSelection'
import {
  APP_BUILDER_MAX_BRIEF_BYTES, APP_BUILDER_MAX_DIAGRAM_BYTES, APP_BUILDER_MAX_SOURCE_BYTES,
  AppBuilderRequestError, assertAppBuilderRequestActive, digestText, utf8ByteLength,
  type AppBuilderDraft, type AppBuilderInputSnapshot, type AppBuilderRequestContext,
  type AppBuilderSourceRef,
} from './appBuilderTypes'

export function extractAppBuilderDiagramText(markdown: string): string {
  const text = String(markdown || '')
  const frontmatter = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  const candidates = frontmatter ? [frontmatter[1], text.slice(frontmatter[0].length)] : [text]
  const readStructuredField = (candidate: string, field: 'flow' | 'mermaid'): string => {
    const lines = candidate.split(/\r?\n/)
    const start = lines.findIndex(line => new RegExp(`^${field}\\s*:`, 'i').test(line))
    if (start < 0) return ''
    let end = lines.length
    for (let index = start + 1; index < lines.length; index += 1) {
      if (/^[A-Za-z][\w-]*\s*:/.test(lines[index])) { end = index; break }
    }
    return lines.slice(start, end).join('\n').trim()
  }
  for (const candidate of candidates) {
    const flow = readStructuredField(candidate, 'flow')
    if (flow) return flow
  }
  const mermaid = /```mermaid[^\n]*\r?\n([\s\S]*?)```/i.exec(text)
  if (mermaid?.[1]?.trim()) return mermaid[1].trim()
  for (const candidate of candidates) {
    const field = readStructuredField(candidate, 'mermaid')
    if (field) return field
  }
  return ''
}

function serializeChatDiagram(graphData: GraphData | null | undefined, groupId?: string) {
  if (!graphData) return null
  const groups = readSubgraphs(graphData)
  const group = groupId
    ? groups.find(candidate => candidate.id === groupId)
    : [...groups].reverse().find(candidate => candidate.label.trim().toLowerCase() === 'diagram')
  if (!group) return null
  const memberIds = new Set(group.memberNodeIds)
  const nodes = graphData.nodes.filter(node => memberIds.has(node.id)).map(node => ({
    id: String(unwrapGraphCellValue(node.id) || ''),
    label: String(unwrapGraphCellValue(node.label) || unwrapGraphCellValue(node.id) || ''),
    type: String(unwrapGraphCellValue(node.type) || 'Concept'),
    position: {
      x: finiteCoordinate(node.x),
      y: finiteCoordinate(node.y),
    },
  })).sort((left, right) => left.position.y - right.position.y
    || left.position.x - right.position.x || left.id.localeCompare(right.id))
  const edges = graphData.edges.filter(edge => memberIds.has(edge.source) && memberIds.has(edge.target)).map(edge => ({
    id: String(unwrapGraphCellValue(edge.id) || ''),
    source: String(unwrapGraphCellValue(edge.source) || ''),
    target: String(unwrapGraphCellValue(edge.target) || ''),
    label: String(unwrapGraphCellValue(edge.label) || ''),
  })).sort((left, right) => left.id.localeCompare(right.id))
  return { groupId: group.id, label: group.label, text: JSON.stringify({ title: group.label, nodes, edges }) }
}

function finiteCoordinate(value: unknown): number {
  const coordinate = Number(unwrapGraphCellValue(value))
  return Number.isFinite(coordinate) ? coordinate : 0
}

export async function captureAppBuilderSourceRef(path: string): Promise<{ ref: AppBuilderSourceRef; text: string }> {
  const normalizedPath = normalizeWorkspacePath(path)
  const fs = await getWorkspaceFs()
  const text = await fs.readFileText(normalizedPath)
  if (text === null) throw new Error(`Workspace page is no longer available: ${normalizedPath}`)
  const bytes = utf8ByteLength(text)
  if (bytes > APP_BUILDER_MAX_SOURCE_BYTES) throw new Error(`Selected page is ${bytes.toLocaleString()} bytes; the 480,000 byte limit was retained.`)
  const sources = loadWorkspaceSourceIndex()
  const refSource = sources[normalizedPath] as WorkspaceEntrySource | undefined
  const sourceUrl = resolveWorkspaceImportSourceUrl(refSource, text)
  const digest = await digestText(text)
  const fetchedAt = appBuilderUrlFetchedAt(refSource, sourceUrl, digest)
  if (sourceUrl && !fetchedAt) throw new Error('This imported URL page is missing a matching retrieval receipt. Reimport it before accepting the source.')
  return {
    ref: { workspacePath: normalizedPath, sourceUrl, digest, ...(fetchedAt ? { fetchedAt } : {}) },
    text,
  }
}

function appBuilderUrlFetchedAt(source: WorkspaceEntrySource | undefined, sourceUrl: string, digest: string): string | undefined {
  if (!sourceUrl) return undefined
  let normalizedUrl: string
  try {
    const parsed = new URL(sourceUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    parsed.hash = ''
    normalizedUrl = parsed.href
  } catch { return undefined }
  const receipt = source?.importState
  if (source?.kind !== 'url' || source.url !== normalizedUrl || receipt?.identity !== `url:${normalizedUrl}`
    || receipt.outputDigest !== digest || !Number.isSafeInteger(receipt.checkedAt) || receipt.checkedAt <= 0) return undefined
  const date = new Date(receipt.checkedAt)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

export async function captureAppBuilderDiagramRef(path: string, expectedText: string): Promise<{ path: string; text: string; digest: string; groupId?: string }> {
  const normalizedPath = normalizeWorkspacePath(path)
  const sourceText = String(expectedText || '')
  const active = useGraphStore.getState()
  if (normalizeComposedSourcePath(active.markdownDocumentName) !== normalizedPath || active.markdownDocumentText !== sourceText) {
    throw new Error('The active Canvas document changed. Review the map again before accepting it.')
  }
  const chatDiagram = serializeChatDiagram(active.graphData, undefined)
  if (chatDiagram) {
    const bytes = utf8ByteLength(chatDiagram.text)
    if (bytes > APP_BUILDER_MAX_DIAGRAM_BYTES) throw new Error(`Canvas map is ${bytes.toLocaleString()} bytes; the ${APP_BUILDER_MAX_DIAGRAM_BYTES.toLocaleString()} byte map limit was retained.`)
    return { path: normalizedPath, text: chatDiagram.text, digest: await digestText(chatDiagram.text), groupId: chatDiagram.groupId }
  }
  const fs = await getWorkspaceFs()
  if (await fs.readFileText(normalizedPath) !== sourceText) throw new Error('Save the active Canvas document before accepting its app map.')
  const text = extractAppBuilderDiagramText(sourceText)
  if (!text) throw new Error('The saved Canvas document has no flow or Mermaid diagram. Open a Chat-authored map first.')
  const bytes = utf8ByteLength(text)
  if (bytes > APP_BUILDER_MAX_DIAGRAM_BYTES) throw new Error(`Canvas map is ${bytes.toLocaleString()} bytes; the ${APP_BUILDER_MAX_DIAGRAM_BYTES.toLocaleString()} byte map limit was retained.`)
  return { path: normalizedPath, text, digest: await digestText(text) }
}

export async function readBoundAppBuilderInputs(args: {
  brief: string
  diagramRef: AppBuilderDraft['inputs']['diagramRef']
  sourceRef?: AppBuilderSourceRef
}, context?: AppBuilderRequestContext): Promise<AppBuilderInputSnapshot> {
  assertAppBuilderRequestActive(context)
  const brief = String(args.brief || '').trim()
  const briefBytes = utf8ByteLength(brief)
  if (!brief || briefBytes > APP_BUILDER_MAX_BRIEF_BYTES) throw new AppBuilderRequestError('input-invalid', `Enter a brief of 1–${APP_BUILDER_MAX_BRIEF_BYTES.toLocaleString()} UTF-8 bytes.`)
  const fs = await getWorkspaceFs()
  assertAppBuilderRequestActive(context)
  const diagramPath = normalizeWorkspacePath(args.diagramRef.workspacePath)
  const activePath = normalizeComposedSourcePath(useGraphStore.getState().markdownDocumentName)
  let diagramText = ''
  if (args.diagramRef.groupId) {
    const active = useGraphStore.getState()
    const group = serializeChatDiagram(active.graphData, args.diagramRef.groupId)
    if (activePath !== diagramPath || !group || await digestText(group.text) !== args.diagramRef.digest) {
      throw new AppBuilderRequestError('input-stale', 'The accepted Chat map changed or is no longer active. Re-read and accept it before building.')
    }
    diagramText = group.text
  } else {
    const diagramSourceText = await fs.readFileText(diagramPath)
    assertAppBuilderRequestActive(context)
    diagramText = diagramSourceText === null ? '' : extractAppBuilderDiagramText(diagramSourceText)
  }
  if (!diagramText || await digestText(diagramText) !== args.diagramRef.digest) {
    throw new AppBuilderRequestError('input-stale', 'The accepted Canvas map changed. Re-read and accept the map before building.')
  }
  assertAppBuilderRequestActive(context)
  if (utf8ByteLength(diagramText) > APP_BUILDER_MAX_DIAGRAM_BYTES) throw new AppBuilderRequestError('input-invalid', 'The accepted Canvas map exceeds its input limit.')
  const activeDiagram = activePath === diagramPath
    ? extractAppBuilderDiagramText(String(useGraphStore.getState().markdownDocumentText || ''))
    : ''
  if (!args.diagramRef.groupId && activePath === diagramPath && activeDiagram !== diagramText) {
    throw new AppBuilderRequestError('input-stale', 'The active Canvas map has unsaved edits. Save and accept it again before building.')
  }

  if (!args.sourceRef) return { brief, diagramRef: args.diagramRef, diagramText }
  const sourcePath = normalizeWorkspacePath(args.sourceRef.workspacePath)
  const sourceText = await fs.readFileText(sourcePath)
  assertAppBuilderRequestActive(context)
  if (sourceText === null || utf8ByteLength(sourceText) > APP_BUILDER_MAX_SOURCE_BYTES) {
    throw new AppBuilderRequestError('input-invalid', 'The accepted source page is missing or exceeds the 480,000 byte limit.')
  }
  const currentSource = loadWorkspaceSourceIndex()[sourcePath] as WorkspaceEntrySource | undefined
  const currentSourceUrl = resolveWorkspaceImportSourceUrl(currentSource, sourceText)
  const currentDigest = await digestText(sourceText)
  const fetchedAt = appBuilderUrlFetchedAt(currentSource, currentSourceUrl, currentDigest)
  if (currentDigest !== args.sourceRef.digest || currentSourceUrl !== args.sourceRef.sourceUrl
    || fetchedAt !== args.sourceRef.fetchedAt || (currentSourceUrl && !fetchedAt)) {
    throw new AppBuilderRequestError('input-stale', 'The accepted source page changed. Select and accept it again before building.')
  }
  assertAppBuilderRequestActive(context)
  return { brief, diagramRef: args.diagramRef, diagramText, sourceRef: args.sourceRef, sourceText }
}

export async function applyAppBuilderDraft(
  draft: AppBuilderDraft,
  verifyCurrent: () => Promise<void>,
  context?: AppBuilderRequestContext,
): Promise<string> {
  const fs = await getWorkspaceFs()
  assertAppBuilderRequestActive(context)
  const folderPath = normalizeWorkspacePath(`/${draft.slug}-${draft.requestKey.slice(0, 12)}`)
  const existingFolder = (await fs.listEntries()).some(entry => entry.path === folderPath && entry.kind === 'folder')
  assertAppBuilderRequestActive(context)
  await verifyCurrent()
  assertAppBuilderRequestActive(context)
  if (!existingFolder) {
    try {
      await fs.createFolder({ parentPath: '/', name: folderPath.slice(1), requireExactPath: true, mirrorToHost: false })
    } catch (error) {
      const raced = (await fs.listEntries()).some(entry => entry.path === folderPath && entry.kind === 'folder')
      if (!raced) throw error
    }
  }

  const created: Array<{ path: string; text: string }> = []
  try {
    for (const file of draft.files) {
      assertAppBuilderRequestActive(context)
      const path = normalizeWorkspacePath(`${folderPath}/${file.path}`)
      const entry = (await fs.listEntries()).find(row => row.path === path)
      if (entry) {
        if (entry.kind !== 'file' || await fs.readFileText(path) !== file.text) {
          throw new AppBuilderRequestError('workspace-conflict', `Exact retry conflicts with existing workspace content at ${path}.`, false)
        }
        continue
      }
      await verifyCurrent()
      assertAppBuilderRequestActive(context)
      await fs.createFile({ parentPath: folderPath, name: file.path, text: file.text, requireExactPath: true, mirrorToHost: false })
      created.push({ path, text: file.text })
      if (await fs.readFileText(path) !== file.text) throw new Error(`Local read-back failed for ${file.path}.`)
    }
    assertAppBuilderRequestActive(context)
    return folderPath
  } catch (error) {
    let cleanupFailed = false
    for (const file of [...created].reverse()) {
      try { await fs.deleteEntry(file.path, { expectedText: file.text, mirrorToHost: false }) }
      catch { cleanupFailed = true }
    }
    const reason = error instanceof Error ? error.message : String(error)
    const code = error instanceof AppBuilderRequestError ? error.code : 'workspace-write-failed'
    const retryable = error instanceof AppBuilderRequestError ? error.retryable : true
    throw new AppBuilderRequestError(code, `${reason} The folder ${folderPath} was retained${cleanupFailed ? ' because a file changed during cleanup' : ' for exact retry or inspection'}.`, retryable)
  }
}
