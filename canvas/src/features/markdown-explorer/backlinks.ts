import type { WorkspaceBacklink, WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'
import { normalizeWorkspacePath } from '@/features/workspace-fs/path'
import { buildWorkspaceDocumentLinkIndex, extractMarkdownDocumentLinks, resolveWorkspaceDocumentLink } from './documentLinks'

type BacklinkEntryLike = Pick<WorkspaceEntry, 'path' | 'kind' | 'name' | 'text'>

export type WorkspaceBacklinkSourceSummary = {
  sourceDocKey: string
  sourceLabel: string
  count: number
}

/** Lines that link to one document, resolved exactly as the Viewer opens them. */
export function computeWorkspaceBacklinks(args: {
  activePath?: WorkspacePath | null
  targetDocKey?: string | null
  entries: ReadonlyArray<BacklinkEntryLike>
}): WorkspaceBacklink[] {
  const requested = String(args.activePath || args.targetDocKey || '').trim()
  if (!requested) return []
  const target = normalizeWorkspacePath(requested)
  const files = (args.entries || []).filter(entry => entry?.kind === 'file')
  const index = buildWorkspaceDocumentLinkIndex([target, ...files.map(entry => entry.path)])
  const out: WorkspaceBacklink[] = []
  for (const entry of files) {
    if (normalizeWorkspacePath(entry.path) === target) continue
    let lastLine = 0
    for (const { line, lineText, href } of extractMarkdownDocumentLinks(String(entry.text ?? ''))) {
      if (line === lastLine) continue
      const link = resolveWorkspaceDocumentLink(index, href, entry.path)
      if (link?.kind !== 'document' || link.path !== target) continue
      lastLine = line
      out.push({ fromPath: entry.path, line, lineText })
    }
  }
  return out
}

export function summarizeWorkspaceBacklinksBySource(backlinks: ReadonlyArray<WorkspaceBacklink>): WorkspaceBacklinkSourceSummary[] {
  const countsBySource = new Map<string, WorkspaceBacklinkSourceSummary>()
  for (const backlink of backlinks || []) {
    const sourceDocKey = String(backlink.fromPath || '').trim()
    if (!sourceDocKey) continue
    const existing = countsBySource.get(sourceDocKey)
    if (existing) {
      existing.count += 1
      continue
    }
    countsBySource.set(sourceDocKey, {
      sourceDocKey,
      sourceLabel: sourceDocKey,
      count: 1,
    })
  }
  return [...countsBySource.values()].sort((left, right) => {
    if (right.count !== left.count) return right.count - left.count
    return left.sourceLabel.localeCompare(right.sourceLabel)
  })
}

export function computeBacklinks(args: { activePath: WorkspacePath; entries: WorkspaceEntry[] }): WorkspaceBacklink[] {
  return computeWorkspaceBacklinks({
    activePath: args.activePath,
    entries: args.entries,
  })
}
