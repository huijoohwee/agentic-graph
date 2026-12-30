import { normalizeWorkspacePath, workspaceBasename, workspaceExtLower, workspaceStem } from '@/features/workspace-fs/path'
import type { WorkspacePath } from '@/features/workspace-fs/types'
import { computeMarkdownOutline } from './outline'
import { buildMarkdownWikiHref, normalizeLooseKey, parseMarkdownWikiHref, parseWikiLinkInner } from 'grph-shared/markdown/wikiLinks'

/** `null` from the resolver means the href is not a workspace document link. */
export type WorkspaceDocumentLink =
  | { kind: 'document'; path: WorkspacePath; anchorId: string | null }
  | { kind: 'missing'; label: string }

export type WorkspaceDocumentLinkIndex = {
  paths: ReadonlySet<WorkspacePath>
  byLowerCasePath: ReadonlyMap<string, WorkspacePath>
  byLooseName: ReadonlyMap<string, readonly WorkspacePath[]>
}

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx'])
const isMarkdownFile = (path: string): boolean => MARKDOWN_EXTENSIONS.has(workspaceExtLower(path))
const looseName = (value: string): string => normalizeLooseKey(value) || value.trim().toLowerCase()
const parentSegments = (path: string): string[] => path.split('/').filter(Boolean).slice(0, -1)

const decode = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function buildWorkspaceDocumentLinkIndex(paths: Iterable<WorkspacePath>): WorkspaceDocumentLinkIndex {
  const known = new Set<WorkspacePath>()
  const byLowerCasePath = new Map<string, WorkspacePath>()
  const byLooseName = new Map<string, WorkspacePath[]>()
  for (const raw of paths) {
    const path = normalizeWorkspacePath(raw)
    if (known.has(path)) continue
    known.add(path)
    if (!byLowerCasePath.has(path.toLowerCase())) byLowerCasePath.set(path.toLowerCase(), path)
    for (const name of new Set([looseName(workspaceBasename(path)), looseName(workspaceStem(path))])) {
      const sameName = byLooseName.get(name)
      if (sameName) sameName.push(path)
      else byLooseName.set(name, [path])
    }
  }
  return { paths: known, byLowerCasePath, byLooseName }
}

const findPath = (index: WorkspaceDocumentLinkIndex, path: string): WorkspacePath | null =>
  index.paths.has(path) ? path : index.byLowerCasePath.get(path.toLowerCase()) || null

const sharedFolderDepth = (a: string[], b: string[]): number => {
  let depth = 0
  while (depth < a.length && depth < b.length && a[depth] === b[depth]) depth += 1
  return depth
}

/** Pages named by a wikilink: Markdown first, then the nearest folder, then a stable order. */
function resolveNamedDocument(index: WorkspaceDocumentLinkIndex, docKey: string, fromPath: string): WorkspacePath | null {
  const exact = findPath(index, normalizeWorkspacePath(docKey))
  if (exact) return exact
  const segments = docKey.split('/').map(segment => segment.trim()).filter(Boolean)
  const folders = segments.slice(0, -1).map(looseName)
  const from = parentSegments(fromPath)
  const rank = (path: string) => {
    const parents = parentSegments(path)
    const shared = sharedFolderDepth(parents, from)
    return [isMarkdownFile(path) ? 0 : 1, from.length - shared, parents.length - shared]
  }
  const candidates = (index.byLooseName.get(looseName(segments[segments.length - 1] || '')) || [])
    .filter(path => {
      const parents = parentSegments(path).map(looseName)
      return folders.every((folder, i) => parents[parents.length - folders.length + i] === folder)
    })
    .map(path => ({ path, rank: rank(path) }))
    .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2] || (a.path < b.path ? -1 : 1))
  return candidates[0]?.path || null
}

const joinRelativePath = (folder: string[], relative: string): string => {
  const out = relative.startsWith('/') ? [] : [...folder]
  for (const segment of relative.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') out.pop()
    else out.push(segment)
  }
  return `/${out.join('/')}`
}

/** Resolves a Markdown source href (`#md-wiki:…`, `./page.md#heading`, `workspace:/page.md`) from one document. */
export function resolveWorkspaceDocumentLink(
  index: WorkspaceDocumentLinkIndex,
  href: string,
  fromPath: WorkspacePath,
): WorkspaceDocumentLink | null {
  const raw = String(href || '').trim()
  const from = normalizeWorkspacePath(fromPath)
  const wiki = parseMarkdownWikiHref(raw)
  if (wiki) {
    const path = resolveNamedDocument(index, wiki.docKey, from)
    return path ? { kind: 'document', path, anchorId: wiki.anchorId } : { kind: 'missing', label: wiki.docKey }
  }
  const local = raw.replace(/^workspace:/i, '')
  if (!local || local.startsWith('#') || /^(?:\/(?:\/|__|[@?])|[a-z][a-z0-9+.-]*:)/i.test(local)) return null
  const [target, fragment = ''] = local.split('#', 2)
  const relative = decode((target || '').split('?')[0] || '')
  if (!relative) return null
  // Imported repositories also write links from their root, so that is the second reading.
  for (const candidate of [joinRelativePath(parentSegments(from), relative), joinRelativePath([], relative)]) {
    const path = findPath(index, candidate) || findPath(index, `${candidate}.md`)
    if (path) return { kind: 'document', path, anchorId: decode(fragment).trim() || null }
  }
  return isMarkdownFile(relative) ? { kind: 'missing', label: relative } : null
}

const LINK_RE = /\[\[([^\]\r\n]+)\]\]|\]\(\s*(?:<([^>\r\n]+)>|((?:[^\s()]|\([^\s()]*\))+))/g
const FENCE_RE = /^\s*(`{3,}|~{3,})/

/** Source hrefs of every link outside code, with their 1-based line. */
export function extractMarkdownDocumentLinks(text: string): { line: number; lineText: string; href: string }[] {
  const source = String(text || '')
  if (!source.includes('[[') && !source.includes('](')) return []
  const out: { line: number; lineText: string; href: string }[] = []
  let fence = ''
  source.split(/\r?\n/).forEach((lineText, i) => {
    const marker = FENCE_RE.exec(lineText)?.[1] || ''
    if (marker && (!fence || marker.startsWith(fence))) fence = fence ? '' : marker
    if (marker || fence) return
    for (const match of lineText.matchAll(LINK_RE)) {
      if ((lineText.slice(0, match.index).match(/`/g) || []).length % 2) continue
      const wiki = match[1] ? parseWikiLinkInner(match[1]) : null
      const href = wiki ? wiki.docKey && buildMarkdownWikiHref(wiki.docKey, wiki.anchorId) : match[2] || match[3]
      if (href) out.push({ line: i + 1, lineText, href })
    }
  })
  return out
}

/** Line of a heading id, a `^block-id`, or an explicit HTML anchor; `null` when the document has none. */
export function findMarkdownAnchorLine(text: string, anchorId: string): number | null {
  const heading = computeMarkdownOutline(text).find(item => item.id === anchorId)
  if (heading) return heading.line
  const index = text.split(/\r?\n/).findIndex(line => (
    anchorId.startsWith('^') ? line.trimEnd().endsWith(` ${anchorId}`) : line.includes(`id="${anchorId}"`)
  ))
  return index < 0 ? null : index + 1
}
