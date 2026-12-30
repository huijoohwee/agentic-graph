import React from 'react'
import type { GraphNode } from '@/lib/graph/types'
import type { WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'
import { workspaceDocumentKey } from '@/features/workspace-fs/path'
import { pushLocalDocHistoryEntry } from '@/features/canvas/canvasDocDeepLink'
import { buildWorkspaceDocumentLinkIndex, findMarkdownAnchorLine, resolveWorkspaceDocumentLink } from '@/features/markdown-explorer/documentLinks'
import type { MarkdownDocumentLinks } from '@/features/markdown-explorer/documentLinksContext'
import type { HighlightedLineRange } from '@/features/markdown-workspace/markdownWorkspaceTypes'
import type { MarkdownWorkspaceViewerReveal } from '@/features/markdown-workspace/main/scroll/useViewerReveal'
import { normalizeMarkdownWorkspaceSelectionPath } from './markdownWorkspaceSelectionPath'
import type { MarkdownWorkspaceLoadedSnapshot } from './markdownWorkspaceRuntime.types'

type PendingLocation = MarkdownWorkspaceViewerReveal & {
  path: WorkspacePath
  fromPath: WorkspacePath | null
  anchorId: string | null
  revealInEditor: boolean
}

/** One owner for opening a document at a location, from Viewer links and Explorer backlinks alike. */
export function useMarkdownWorkspaceDocumentLinks(args: {
  entries: WorkspaceEntry[]
  graphNodes: readonly GraphNode[]
  activePath: WorkspacePath | null
  activeText: string
  lastLoadedRef: React.MutableRefObject<MarkdownWorkspaceLoadedSnapshot | null>
  editorRef: React.MutableRefObject<unknown>
  layoutModeRef: React.MutableRefObject<string>
  selectFile: (path: WorkspacePath) => void
  revealLineInEditor: (line: number) => void
  requestRevealLine: (line: number | null) => void
  setHighlightedLineRange: (range: HighlightedLineRange) => void
  setStatusWithAutoClear: (label: string) => void
}) {
  const latest = React.useRef(args)
  latest.current = args
  const [location, setLocation] = React.useState<PendingLocation | null>(null)
  const linkedDocumentKeysRef = React.useRef(new Set<string>())

  const openLocation = React.useCallback((target: { path: WorkspacePath; line?: number; anchorId?: string | null }, revealInEditor: boolean) => {
    const path = normalizeMarkdownWorkspaceSelectionPath(target.path)
    if (!path) return
    const fromPath = latest.current.activePath
    const documentKey = workspaceDocumentKey(path)
    if (fromPath && fromPath !== path) {
      linkedDocumentKeysRef.current.add(workspaceDocumentKey(fromPath)).add(documentKey)
      pushLocalDocHistoryEntry()
    }
    setLocation({ key: Date.now(), documentKey, line: target.line ?? null, ready: false,
      path, fromPath, anchorId: target.anchorId || null, revealInEditor })
    latest.current.selectFile(target.path)
  }, [])

  /** Outline jumps land in whichever of the editor and the Viewer is open. */
  const revealLine = React.useCallback((line: number) => {
    const { activePath, editorRef, layoutModeRef, revealLineInEditor, setHighlightedLineRange } = latest.current
    if (editorRef.current || layoutModeRef.current === 'presentation') revealLineInEditor(line)
    else setHighlightedLineRange({ start: line, end: line })
    if (activePath) setLocation({ key: Date.now(), documentKey: workspaceDocumentKey(activePath), line, ready: true,
      path: activePath, fromPath: null, anchorId: null, revealInEditor: false })
  }, [])

  // The line only means something once the target's own text has replaced the previous document.
  React.useEffect(() => {
    if (!location || location.ready) return
    if (args.activePath !== location.path) {
      if (args.activePath !== location.fromPath) setLocation(null)
      return
    }
    const loaded = args.lastLoadedRef.current
    if (loaded?.path !== location.path || loaded.text !== args.activeText) return
    const line = location.line ?? (location.anchorId ? findMarkdownAnchorLine(args.activeText, location.anchorId) : null)
    if (line) args.setHighlightedLineRange({ start: line, end: line })
    if (line && location.revealInEditor && args.editorRef.current) args.requestRevealLine(line)
    if (location.anchorId && !line) args.setStatusWithAutoClear(`No section “${location.anchorId}” in ${location.documentKey}`)
    setLocation({ ...location, line, ready: true })
  }, [args, location])

  // Keyed by names alone, so typing in a page does not rebuild the index.
  const pathsKey = React.useMemo(() => args.entries.filter(entry => entry.kind === 'file').map(entry => entry.path).join('\n'), [args.entries])
  const index = React.useMemo(() => buildWorkspaceDocumentLinkIndex(pathsKey.split('\n').filter(Boolean)), [pathsKey])
  const documentLinks = React.useMemo((): MarkdownDocumentLinks => ({
    resolve: href => {
      const link = resolveWorkspaceDocumentLink(index, href, args.activePath || '/')
      // `[[NODE_ID]]` names a node of the active flow, not an absent page.
      return link?.kind === 'missing' && latest.current.graphNodes.some(node => node.id === link.label) ? null : link
    },
    open: link => link.kind === 'document'
      ? openLocation(link, false)
      : latest.current.setStatusWithAutoClear(`No page named “${link.label}” in this workspace`),
  }), [args.activePath, index, openLocation])
  const openBacklink = React.useCallback((target: { path: WorkspacePath; line: number }) => openLocation(target, true), [openLocation])

  return { documentLinks, openBacklink, revealLine, viewerReveal: location, linkedDocumentKeys: linkedDocumentKeysRef.current as ReadonlySet<string> }
}
