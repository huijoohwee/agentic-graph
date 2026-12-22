import assert from 'node:assert/strict'
import { test } from 'node:test'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import '@/tests/lib/registerCssLoader'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { buildPdfWorkspaceMarkdownText } from '@/lib/pdf/pdfWorkspaceImportedMarkdown'
import { beginPdfUrlImport, endPdfUrlImport, updatePdfUrlImport } from '@/lib/pdf/pdfUrlImportStatus'

test('active source remains identifiable and can be revealed through filtering and collapsed parents without reopening', async () => {
  const env = initJsdomHarness()
  const { MarkdownWorkspaceExplorer } = await import('@/features/markdown-workspace/MarkdownWorkspaceExplorer')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const activePath = '/notes/中立/long-document-name.with-details.md'
  const paths = ['/', '/notes', '/notes/中立', activePath, '/notes/long-document-name.with-details.md']
  const entries: WorkspaceEntry[] = paths.map((path, index) => ({ path,
    parentPath: path === '/' ? null : path.slice(0, path.lastIndexOf('/')) || '/',
    kind: index < 3 ? 'folder' : 'file', name: path.split('/').at(-1)!, updatedAtMs: 1,
    ...(index >= 3 ? { text: 'Unsaved text remains owned by the editor.' } : {}),
  }))
  const scrolled: string[] = []
  const prototype = env.dom.window.HTMLElement.prototype
  const focused: string[] = []
  const previousFocus = prototype.focus
  const previousScroll = prototype.scrollIntoView
  // The shared harness deliberately reports body as activeElement. Observe focus requests instead.
  prototype.focus = function (options) { focused.push(this.getAttribute('title') || ''); previousFocus.call(this, options) }
  prototype.scrollIntoView = function () { scrolled.push(this.getAttribute('title') || '') }
  let selected = 0
  let refreshes = 0
  let reset: () => void = () => {}
  let pdfImportId: number | null = null
  const noop = () => {}
  function Harness() {
    const [search, setSearch] = React.useState('unmatched')
    const [collapsed, setCollapsed] = React.useState(true)
    const [expanded, setExpanded] = React.useState(new Set<string>())
    reset = () => { setSearch('unmatched'); setCollapsed(true); setExpanded(new Set()) }
    return <MarkdownWorkspaceExplorer uiPanelTextFontClass="font-sans" sidebarWidthPx={260} sidebarWidthMinPx={200} sidebarWidthMaxPx={420}
      entries={entries} filteredEntries={search ? entries.filter(entry => entry.kind === 'folder') : entries}
      sourcesByPath={null} loading={false} loadError="" activePath={activePath} expandedPaths={expanded}
      toggleExpanded={path => setExpanded(previous => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next })}
      onSelectFile={() => { selected++ }} onSelectFolder={noop} search={search} setSearch={setSearch}
      sourceFilesCollapsed={collapsed} setSourceFilesCollapsed={setCollapsed} tocCollapsed backlinksCollapsed
      setTocCollapsed={noop} setBacklinksCollapsed={noop} tocTokens={[]} backlinks={[]} onRevealLine={noop}
      onOpenBacklink={noop} onTocReorder={noop} onCreateNewFile={noop} onRefresh={() => { refreshes++ }}
      canRefreshActiveFromSource={false} onRefreshActiveFromSource={noop} onRevealInFinder={noop}
      onClearFile={noop} onRenameEntry={noop} onDeleteEntry={noop} />
  }
  try {
    await act(async () => root.render(<Harness />))
    await act(async () => { pdfImportId = beginPdfUrlImport() })
    let pdfImportStatus = host.querySelector<HTMLElement>('[data-testid="pdf-url-import-status"]')
    assert.ok(pdfImportStatus, 'PDF import progress is visible in the Source Files header')
    assert.equal(pdfImportStatus?.textContent?.trim(), 'PDF import')
    await act(async () => updatePdfUrlImport(pdfImportId!, 'writing', '/notes/NAIS_update'))
    pdfImportStatus = host.querySelector<HTMLElement>('[data-testid="pdf-url-import-status"]')
    assert.equal(pdfImportStatus?.textContent?.trim(), 'Writing notes/NAIS_update')
    assert.equal(pdfImportStatus?.getAttribute('aria-label'), 'Writing Source Files: notes/NAIS_update')
    await act(async () => endPdfUrlImport(pdfImportId!))
    assert.equal(host.querySelector('[data-testid="pdf-url-import-status"]'), null)
    const reveal = host.querySelector<HTMLButtonElement>('button[aria-label="Reveal active file in Source Files"]')!
    const refreshSourceFiles = host.querySelector<HTMLButtonElement>('nav[aria-label="Explorer actions"] button[aria-label="Refresh"]')!
    assert.equal(host.querySelector('[aria-label="Active source file"]'), null, 'the duplicate full-path strip is removed')
    assert.ok(reveal.closest('nav[aria-label="Explorer actions"]'), 'reveal uses the shared Explorer header')
    assert.equal(reveal.title, activePath, 'the complete source identity remains available in the tooltip')
    assert.equal(reveal.textContent, '', 'reveal is an icon action')
    assert.equal(host.querySelector('[aria-label="Refresh Source Files"]'), null, 'the Source Files header has no duplicate refresh')
    assert.equal(host.querySelectorAll('button[aria-label="Refresh"]').length, 1, 'Explorer has one refresh action')
    await act(async () => refreshSourceFiles.click())
    assert.equal(refreshes, 1, 'source files refresh button must reuse the explorer refresh handler')
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt === 1) await act(async () => reset())
      scrolled.length = 0
      focused.length = 0
      await act(async () => reveal.click())
      assert.ok(host.querySelector(`button[aria-current="page"]`))
      assert.ok(focused.includes(activePath))
      assert.ok(scrolled.includes(activePath))
      assert.equal(selected, 0, 'reveal must not reload or replace the editor document')
      assert.equal(entries[3]!.text, 'Unsaved text remains owned by the editor.')
    }
  } finally {
    if (pdfImportId !== null) endPdfUrlImport(pdfImportId)
    await act(async () => root.unmount())
    prototype.scrollIntoView = previousScroll
    prototype.focus = previousFocus
    env.restore()
  }
})

test('active pdf workspace note routes explorer refresh through source refresh', async () => {
  const env = initJsdomHarness()
  const { MarkdownWorkspaceExplorer } = await import('@/features/markdown-workspace/MarkdownWorkspaceExplorer')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  let refresh = 0
  let refreshFromSource = 0
  const activePath = '/notes/imported.md'
  const text = buildPdfWorkspaceMarkdownText({
    docId: 'doc-123',
    outputDirRel: '.agentic-graph-workspace',
    markdown: '## Page 1\n\nOld extracted content',
  }).text
  const entries: WorkspaceEntry[] = [
    { path: '/', parentPath: null, kind: 'folder', name: '', updatedAtMs: 1 },
    { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 1 },
    { path: activePath, parentPath: '/notes', kind: 'file', name: 'imported.md', updatedAtMs: 1, text },
  ]
  try {
    await act(async () => root.render(
      <MarkdownWorkspaceExplorer uiPanelTextFontClass="font-sans" sidebarWidthPx={260} sidebarWidthMinPx={200} sidebarWidthMaxPx={420}
        entries={entries} filteredEntries={entries} sourcesByPath={{}} loading={false} loadError="" activePath={activePath} expandedPaths={new Set(['/notes'])}
        toggleExpanded={() => {}} onSelectFile={() => {}} onSelectFolder={() => {}} search="" setSearch={() => {}}
        sourceFilesCollapsed={false} setSourceFilesCollapsed={() => {}} tocCollapsed backlinksCollapsed
        setTocCollapsed={() => {}} setBacklinksCollapsed={() => {}} tocTokens={[]} backlinks={[]} onRevealLine={() => {}}
        onOpenBacklink={() => {}} onTocReorder={() => {}} onCreateNewFile={() => {}} onRefresh={() => { refresh += 1 }}
        canRefreshActiveFromSource={false} onRefreshActiveFromSource={() => { refreshFromSource += 1 }} onRevealInFinder={() => {}}
        onClearFile={() => {}} onRenameEntry={() => {}} onDeleteEntry={() => {}} />))
    const refreshButton = host.querySelector<HTMLButtonElement>('nav[aria-label="Explorer actions"] button[aria-label="Refresh"]')!
    await act(async () => refreshButton.click())
    assert.equal(refresh, 0)
    assert.equal(refreshFromSource, 1)
  } finally {
    await act(async () => root.unmount())
    env.restore()
  }
})
