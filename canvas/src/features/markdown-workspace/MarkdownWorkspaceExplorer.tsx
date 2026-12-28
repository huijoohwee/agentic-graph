import React from 'react'
import { FileText, Files, LoaderCircle } from 'lucide-react'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import type { WorkspaceDeleteMode, WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'
import { ancestorPathsForWorkspacePath } from '@/features/workspace-fs/path'
import { MARKDOWN_EXPLORER_OPEN_SOURCE_FILES_EVENT } from '@/features/markdown/ui/useMarkdownExplorerSectionCollapseState'
import { MarkdownExplorerSection } from './MarkdownExplorerSection'
import type { WorkspaceSourceIndex } from '@/features/workspace-fs/sourceIndex'
import { loadWorkspaceSourceIndex } from '@/features/workspace-fs/sourceIndex'
import type { WorkspaceBacklink } from '@/features/workspace-fs/types'
import type { TokenWithLines } from '@/features/markdown/ui/markdownPreviewLex'
import { usePanelTypography } from '@/lib/ui/panelTypography'
import { WorkspaceHeaderRow } from '@/components/ui/WorkspaceHeader'

import { UI_RESPONSIVE_DEFAULT_GLYPH_CLASSNAME, UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_CONTENT_CLASSNAME } from '@/lib/ui/responsiveElementClasses'
import { UI_TEXT_TRUNCATE } from '@/lib/ui/textLayout'
import { MarkdownWorkspaceBacklinksList } from './MarkdownWorkspaceBacklinksList'
import { MarkdownWorkspaceTocList } from './MarkdownWorkspaceTocList'
import { MarkdownWorkspaceExplorerHeaderActions } from './MarkdownWorkspaceExplorerHeaderActions'
import { ExplorerToolbarIconButton } from './ExplorerToolbarIconButton'
import { MarkdownWorkspaceSourceFilesList } from './MarkdownWorkspaceSourceFilesList'
import { MarkdownFileTree } from './MarkdownFileTree'
import { resolveMarkdownExplorerDemoFile } from './markdownExplorerDemoFocus'
import { matchesAgentMissionSource } from '@/features/agent-ready/agentMissionSourceFiles'
import { useAgentRunInspection } from '@/features/agent-ready/agentRunInspectionStore'
import { MarkdownWorkspaceTocTree } from './MarkdownWorkspaceTocTree'
import { MarkdownExplorerSectionResizeHandle } from './MarkdownExplorerSectionResizeHandle'
import {
  formatPdfUrlImportHeaderLabel,
  formatPdfUrlImportProgress,
  getPdfUrlImportStatusSnapshot,
  subscribePdfUrlImportStatus,
} from '@/lib/pdf/pdfUrlImportStatus'
import {
  MARKDOWN_EXPLORER_SECTION_MIN_HEIGHT_PX,
  readMarkdownExplorerSectionHeightsPx,
  type MarkdownExplorerSectionHeightsPx,
  type MarkdownExplorerSectionId,
} from './markdownExplorerSectionResize'
import { useMarkdownTocModelState } from '@/features/markdown/ui/useMarkdownTocModelState'
import { parsePdfWorkspaceFrontmatter } from '@/lib/pdf/pdfWorkspaceFrontmatter'

export type MarkdownWorkspaceExplorerProps = {
  uiPanelTextFontClass: string

  sidebarWidthPx: number
  sidebarWidthMinPx: number
  sidebarWidthMaxPx: number

  entries: WorkspaceEntry[]
  filteredEntries: WorkspaceEntry[]
  sourcesByPath: WorkspaceSourceIndex | null
  activeDocumentKey?: string
  activeDocumentText?: string
  loading: boolean
  loadError: string
  expandedPaths: Set<string>
  toggleExpanded: (path: WorkspacePath) => void
  activePath: WorkspacePath | null
  onSelectFile: (path: WorkspacePath) => void
  onSelectFolder: (path: WorkspacePath) => void

  search: string
  setSearch: (next: string) => void

  sourceFilesCollapsed: boolean
  setSourceFilesCollapsed: (next: boolean) => void
  tocCollapsed: boolean
  setTocCollapsed: (next: boolean) => void
  backlinksCollapsed: boolean
  setBacklinksCollapsed: (next: boolean) => void

  tocTokens: TokenWithLines[]
  backlinks: WorkspaceBacklink[]
  onRevealLine: (line: number) => void
  onOpenBacklink: (args: { path: WorkspacePath; line: number }) => void

  onTocReorder: (parentId: string | null, fromIndex: number, toIndex: number) => void

  onCreateNewFile: (parentPath?: WorkspacePath) => void
  onRefresh: () => void

  canRefreshActiveFromSource: boolean
  onRefreshActiveFromSource: () => void
  onRevealInFinder: (path: WorkspacePath) => void
  onClearFile: (path: WorkspacePath) => void
  onRenameEntry: (path: WorkspacePath, nextName: string) => void
  onDeleteEntry: (path: WorkspacePath, mode?: WorkspaceDeleteMode) => void
  onRefreshFileFromSource?: (path: WorkspacePath, renderedPageRequestUrl?: string, options?: import('./useWorkspaceFileActions/types').WorkspaceRefreshOptions) => Promise<boolean> | void

  renderSourceFileRight?: (args: { entry: WorkspaceEntry; isActive: boolean }) => React.ReactNode
}

export const markdownExplorerOverlayWidth = (width: number, min: number, max: number) => `clamp(${min}px, ${width}px, ${max}px)`

export const MarkdownWorkspaceExplorer = React.memo(function MarkdownWorkspaceExplorer(props: MarkdownWorkspaceExplorerProps) {
  const {
    sidebarWidthPx, sidebarWidthMinPx, sidebarWidthMaxPx,
    entries,
    filteredEntries,
    sourcesByPath,
    activeDocumentKey,
    activeDocumentText,
    loading,
    loadError,
    expandedPaths,
    toggleExpanded,
    activePath,
    onSelectFile,
    onSelectFolder,
    search,
    setSearch,
    sourceFilesCollapsed,
    setSourceFilesCollapsed,
    tocCollapsed,
    setTocCollapsed,
    backlinksCollapsed,
    setBacklinksCollapsed,
    tocTokens,
    backlinks,
    onRevealLine,
    onOpenBacklink,
    onTocReorder,
    onCreateNewFile,
    onRefresh,
    canRefreshActiveFromSource,
    onRefreshActiveFromSource,
    onRevealInFinder,
    onClearFile,
    onRenameEntry,
    onDeleteEntry,
    onRefreshFileFromSource,
    renderSourceFileRight,
  } = props
  const panelTypography = usePanelTypography()
  const pdfUrlImportStatus = React.useSyncExternalStore(
    subscribePdfUrlImportStatus,
    getPdfUrlImportStatusSnapshot,
    () => null,
  )
  const missionInspection = useAgentRunInspection()
  const sourceFilesSectionRef = React.useRef<HTMLElement | null>(null)
  const tocSectionRef = React.useRef<HTMLElement | null>(null)
  const backlinksSectionRef = React.useRef<HTMLElement | null>(null)
  const [sectionHeightsPx, setSectionHeightsPx] = React.useState<MarkdownExplorerSectionHeightsPx | null>(null)
  const [revealPath, setRevealPath] = React.useState<WorkspacePath | null>(null)
  const [expandedDemoPath, setExpandedDemoPath] = React.useState<WorkspacePath | null>(null)
  const demoFile = React.useMemo(() => resolveMarkdownExplorerDemoFile({
    activePath, activeDocumentKey, activeDocumentText, entries,
  }), [activePath, activeDocumentKey, activeDocumentText, entries])
  const focusDemoFile = !!demoFile && expandedDemoPath !== demoFile.path && !search.trim()
  const focusedEntries = React.useMemo(() => demoFile ? [{ ...demoFile, parentPath: '/' }] : [], [demoFile])
  const revealFile = (path: WorkspacePath) => {
    setSearch('')
    setSourceFilesCollapsed(false)
    setExpandedDemoPath(path)
    for (const ancestor of ancestorPathsForWorkspacePath(path)) {
      if (!expandedPaths.has(ancestor)) toggleExpanded(ancestor)
    }
    setRevealPath(path)
  }
  const revealActiveFile = () => { if (activePath) revealFile(activePath) }
  React.useEffect(() => {
    const onOpen = (event: Event) => {
      const path = (event as CustomEvent<{ path?: WorkspacePath }>).detail?.path
      if (typeof path !== 'string' || !path.startsWith('/')) return
      setSearch('')
      setSourceFilesCollapsed(false)
      setExpandedDemoPath(path)
      setRevealPath(path)
    }
    window.addEventListener(MARKDOWN_EXPLORER_OPEN_SOURCE_FILES_EVENT, onOpen)
    return () => window.removeEventListener(MARKDOWN_EXPLORER_OPEN_SOURCE_FILES_EVENT, onOpen)
  })
  React.useLayoutEffect(() => {
    if (!revealPath) return
    if (revealPath !== activePath) return
    if (search || sourceFilesCollapsed || loading) return
    const treeRow = Array.from(sourceFilesSectionRef.current?.querySelectorAll<HTMLElement>('[data-directory-tree-path]') ?? [])
      .find(element => element.dataset.directoryTreePath === revealPath)
    const row = treeRow?.querySelector<HTMLButtonElement>('button[aria-label^="File "]')
    if (!row) return
    row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    const section = sourceFilesSectionRef.current
    const headerBottom = section?.querySelector('header')?.getBoundingClientRect().bottom
    if (section && headerBottom != null) {
      const overlap = headerBottom - row.getBoundingClientRect().top
      if (overlap > 0) section.scrollTop -= overlap
    }
    row.focus({ preventScroll: true })
    setRevealPath(null)
  }, [revealPath, activePath, search, sourceFilesCollapsed, loading, filteredEntries, expandedPaths])

  const readCurrentSectionHeightsPx = React.useCallback((): MarkdownExplorerSectionHeightsPx | null => {
    return readMarkdownExplorerSectionHeightsPx({
      sourceFilesElement: sourceFilesSectionRef.current,
      tocElement: tocSectionRef.current,
      backlinksElement: backlinksSectionRef.current,
    })
  }, [])

  const setPreviewSectionHeightsPx = React.useCallback((next: MarkdownExplorerSectionHeightsPx) => {
    setSectionHeightsPx(next)
  }, [])

  const commitSectionHeightsPx = React.useCallback((next: MarkdownExplorerSectionHeightsPx) => {
    setSectionHeightsPx(next)
  }, [])

  const resolveSectionStyle = React.useCallback((sectionId: MarkdownExplorerSectionId, collapsed: boolean): React.CSSProperties | undefined => {
    if (collapsed) return undefined
    const heightPx = sectionHeightsPx?.[sectionId]
    if (!Number.isFinite(heightPx) || !heightPx) return undefined
    return {
      flex: `0 0 ${Math.max(MARKDOWN_EXPLORER_SECTION_MIN_HEIGHT_PX, Math.round(heightPx))}px`,
      minHeight: `${MARKDOWN_EXPLORER_SECTION_MIN_HEIGHT_PX}px`,
    }
  }, [sectionHeightsPx])

  const canRefreshActivePathFromSource = React.useCallback(() => {
    const path = activePath
    if (!path) return false
    const source = sourcesByPath?.[path] || loadWorkspaceSourceIndex()[path]
    if (source && source.kind === 'url' && String(source.url || '').trim()) return true
    const activeEntry = entries.find(entry => entry.path === path)
    return !!parsePdfWorkspaceFrontmatter(activeEntry?.text || '')
  }, [activePath, entries, sourcesByPath])

  const handleRefresh = React.useCallback(() => {
    if (canRefreshActiveFromSource || canRefreshActivePathFromSource()) {
      onRefreshActiveFromSource()
      return
    }
    onRefresh()
  }, [canRefreshActiveFromSource, canRefreshActivePathFromSource, onRefresh, onRefreshActiveFromSource])
  const sourceFileCount = React.useMemo(() => entries.reduce((count, e) => (e.kind === 'file' ? count + 1 : count), 0), [entries])
  const {
    activeItemId: activeTocId,
    baseDepth: tocBaseDepth,
    collapsedIds: tocCollapsedIds,
    headingNumberById: tocHnById,
    items: tocItems,
    onNavRefChange,
    onReorderByIds: handleTocReorderByIds,
    onSelectItem: handleTocSelect,
    toggleExpanded: toggleTocExpanded,
  } = useMarkdownTocModelState({
    resetKey: activePath,
    tocCollapsed,
    tokens: tocTokens,
    onRevealLine,
    onReorder: onTocReorder,
  })

  return (
    <aside
      className="kg-markdown-workspace-explorer kg-workspace-overlay-pane z-10 h-full min-h-0 flex flex-col"
      style={{ width: markdownExplorerOverlayWidth(sidebarWidthPx, sidebarWidthMinPx, sidebarWidthMaxPx) }}
      aria-label="Markdown Explorer"
    >
      <WorkspaceHeaderRow className="kg-markdown-workspace-panel-toolbar-row kg-markdown-workspace-explorer-toolbar-row" ariaLabel="Explorer header">
        <section className="shrink-0 flex items-center" aria-label="Explorer title">
          <h2 className={`agentic-tree-title ${UI_THEME_TOKENS.text.secondary}`}>Explorer</h2>
        </section>
        <MarkdownWorkspaceExplorerHeaderActions
          panelTextClass={panelTypography.panelTextClass}
          onRefresh={handleRefresh}
          search={search}
          setSearch={setSearch}
          activePath={activePath}
          onRevealActiveFile={revealActiveFile}
        />
      </WorkspaceHeaderRow>


      <section className={UI_RESPONSIVE_MARKDOWN_WORKSPACE_EXPLORER_CONTENT_CLASSNAME} aria-label="Explorer content">
        <MarkdownExplorerSection
          title="Source Files"
          collapsed={sourceFilesCollapsed}
          setCollapsed={setSourceFilesCollapsed}
          sectionRef={element => {
            sourceFilesSectionRef.current = element
          }}
          sectionStyle={resolveSectionStyle('sourceFiles', sourceFilesCollapsed)}
          scrollMode="primary"
          resizeAfter={!sourceFilesCollapsed && !tocCollapsed}
          right={<>
            {pdfUrlImportStatus ? (
              <span
                role="status"
                aria-label={formatPdfUrlImportProgress(pdfUrlImportStatus)}
                aria-live="polite"
                title={formatPdfUrlImportProgress(pdfUrlImportStatus)}
                data-testid="pdf-url-import-status"
                className={`flex min-w-0 max-w-36 items-center gap-1 agentic-icon-text ${UI_THEME_TOKENS.text.secondary}`}
              >
                <LoaderCircle className={`${UI_RESPONSIVE_DEFAULT_GLYPH_CLASSNAME} shrink-0 animate-spin`} aria-hidden="true" />
                <span className={`${UI_TEXT_TRUNCATE} normal-case`}>{formatPdfUrlImportHeaderLabel(pdfUrlImportStatus)}</span>
              </span>
            ) : null}
            <span className={`agentic-icon-text ${UI_THEME_TOKENS.text.secondary}`}>{focusDemoFile ? 1 : sourceFileCount + (matchesAgentMissionSource(search) ? 1 + Number(!!missionInspection) : 0)}</span>
            {demoFile && !search.trim() && <ExplorerToolbarIconButton
              ariaLabel="Focus demo file"
              title={focusDemoFile ? 'Show all files' : 'Focus demo file'}
              ariaPressed={focusDemoFile}
              onClick={() => setExpandedDemoPath(focusDemoFile ? demoFile.path : null)}
            >
              {focusDemoFile
                ? <Files className={`${UI_RESPONSIVE_DEFAULT_GLYPH_CLASSNAME} shrink-0`} aria-hidden="true" />
                : <FileText className={`${UI_RESPONSIVE_DEFAULT_GLYPH_CLASSNAME} shrink-0`} aria-hidden="true" />}
            </ExplorerToolbarIconButton>}
          </>}
        >
          {focusDemoFile ? <MarkdownFileTree
            entries={focusedEntries} expandedPaths={expandedPaths} toggleExpanded={toggleExpanded} activePath={activePath}
            onSelectFile={onSelectFile} onSelectFolder={onSelectFolder} sourcesByPath={sourcesByPath}
            onRevealInFinder={onRevealInFinder} onClearFile={onClearFile} onRenameEntry={onRenameEntry}
            onDeleteEntry={onDeleteEntry} renderFileRight={renderSourceFileRight}
          /> : <MarkdownWorkspaceSourceFilesList
            search={search}
            loading={loading}
            loadError={loadError}
            textSizeClass={panelTypography.textSizeClass}
            entries={filteredEntries}
            allEntries={entries}
            expandedPaths={expandedPaths}
            activePath={activePath}
            activeDocumentKey={activeDocumentKey}
            activeDocumentText={activeDocumentText}
            toggleExpanded={toggleExpanded}
            onSelectFile={onSelectFile}
            onSelectFolder={onSelectFolder}
            sourcesByPath={sourcesByPath}
            onCreateNewFile={onCreateNewFile}
            onRevealInFinder={onRevealInFinder}
            onClearFile={onClearFile}
            onRenameEntry={onRenameEntry}
            onDeleteEntry={onDeleteEntry}
            onRefreshFileFromSource={onRefreshFileFromSource}
            renderFileRight={renderSourceFileRight}
          />}
        </MarkdownExplorerSection>

        {!sourceFilesCollapsed && !tocCollapsed ? (
          <MarkdownExplorerSectionResizeHandle
            ariaLabel="Resize Source Files and TOC"
            boundary="sourceFiles-toc"
            readCurrentHeightsPx={readCurrentSectionHeightsPx}
            setPreviewHeightsPx={setPreviewSectionHeightsPx}
            commitHeightsPx={commitSectionHeightsPx}
          />
        ) : null}

        <MarkdownExplorerSection
          title="TOC"
          collapsed={tocCollapsed}
          setCollapsed={setTocCollapsed}
          sectionRef={element => {
            tocSectionRef.current = element
          }}
          sectionStyle={resolveSectionStyle('toc', tocCollapsed)}
          scrollMode={tocItems.length > 0 || sectionHeightsPx ? 'secondary' : 'auto'}
          resizeAfter={!tocCollapsed && !backlinksCollapsed}
        >
          <MarkdownWorkspaceTocList
            items={tocItems}
            panelTextClass={panelTypography.panelTextClass}
            onNavRefChange={onNavRefChange}
          >
            <MarkdownWorkspaceTocTree
              items={tocItems}
              collapsedIds={tocCollapsedIds}
              activeItemId={activeTocId}
              headingNumbersById={tocHnById}
              baseDepth={tocBaseDepth}
              onToggleExpanded={toggleTocExpanded}
              onSelect={handleTocSelect}
              onReorder={handleTocReorderByIds}
            />
          </MarkdownWorkspaceTocList>
        </MarkdownExplorerSection>

        {!tocCollapsed && !backlinksCollapsed ? (
          <MarkdownExplorerSectionResizeHandle
            ariaLabel="Resize TOC and Backlinks"
            boundary="toc-backlinks"
            readCurrentHeightsPx={readCurrentSectionHeightsPx}
            setPreviewHeightsPx={setPreviewSectionHeightsPx}
            commitHeightsPx={commitSectionHeightsPx}
          />
        ) : null}

        <MarkdownExplorerSection
          title="Backlinks"
          collapsed={backlinksCollapsed}
          setCollapsed={setBacklinksCollapsed}
          sectionRef={element => {
            backlinksSectionRef.current = element
          }}
          sectionStyle={resolveSectionStyle('backlinks', backlinksCollapsed)}
          scrollMode={backlinks.length > 0 || sectionHeightsPx ? 'secondary' : 'auto'}
        >
          <MarkdownWorkspaceBacklinksList
            activePath={activePath}
            backlinks={backlinks}
            panelTextClass={panelTypography.panelTextClass}
            onOpenBacklink={onOpenBacklink}
          />
        </MarkdownExplorerSection>
      </section>
    </aside>
  )
})
