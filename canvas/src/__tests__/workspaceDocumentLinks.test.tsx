import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { restoreMarkdownLinkSource } from 'grph-shared/markdown/wikiLinks'
import { buildDocDeepLinkIntentKey, pushLocalDocHistoryEntry, setLocalDocDeepLinkPath } from '@/features/canvas/canvasDocDeepLink'
import { computeWorkspaceBacklinks } from '@/features/markdown-explorer/backlinks'
import { buildWorkspaceDocumentLinkIndex, findMarkdownAnchorLine, resolveWorkspaceDocumentLink, type WorkspaceDocumentLink } from '@/features/markdown-explorer/documentLinks'
import { MarkdownDocumentLinksContext, type MarkdownDocumentLinks } from '@/features/markdown-explorer/documentLinksContext'
import { useInitialWorkspacePaneVisibility } from '@/features/markdown-workspace/main/useInitialWorkspacePaneVisibility'
import type { MarkdownWorkspacePaneVisibility } from '@/features/markdown-workspace/main/types'
import MarkdownPreview from '@/features/markdown/ui/MarkdownPreview'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { createMemoryWorkspaceFs } from '@/features/workspace-fs/workspaceFsMemory'
import { normalizeInvocationTokenSpacing } from '@/lib/markdown/invocationTokens'
import type { MarkdownWorkspaceSelectionArgs } from '@/lib/markdown-workspace-runtime/markdownWorkspaceRuntime.types'
import { useMarkdownWorkspaceDocumentLinks } from '@/lib/markdown-workspace-runtime/useMarkdownWorkspaceDocumentLinks'
import { useMarkdownWorkspaceSelection } from '@/lib/markdown-workspace-runtime/useMarkdownWorkspaceSelection'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const file = (path: string, text = ''): WorkspaceEntry => (
  { path, parentPath: '/', kind: 'file', name: path.split('/').pop() || '', text, updatedAtMs: 0 })

async function withDom(run: (args: { document: Document; window: Window & typeof globalThis; render: (node: React.ReactNode) => Promise<void> }) => Promise<void>) {
  const { restore, dom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await run({ document: dom.window.document, window: dom.window as unknown as Window & typeof globalThis,
      render: async node => { await act(async () => { root.render(node); await tick() }) } })
  } finally {
    await act(async () => { root.unmount(); await tick() })
    restore()
  }
}

export function testWorkspaceDocumentLinksResolveEverySourceForm() {
  const index = buildWorkspaceDocumentLinkIndex(['/a/index.md', '/b/index.md', '/b/index.json', '/b/Target Note.md', '/b/sub/page (1).md', '/中文 页面.md', '/docs/guide.md'])
  const open = (href: string, from = '/b/hub.md') => {
    const link = resolveWorkspaceDocumentLink(index, href, from)
    return link?.kind === 'document' ? `${link.path}${link.anchorId ? `#${link.anchorId}` : ''}` : link?.kind || null
  }
  assert.equal(open('#md-wiki:target-note~deep-section'), '/b/Target Note.md#deep-section')
  assert.equal(open('#md-wiki:index'), '/b/index.md', 'Markdown in the nearest folder wins')
  assert.equal(open('#md-wiki:index', '/a/x.md'), '/a/index.md')
  assert.equal(open('#md-wiki:a%2Findex'), '/a/index.md')
  assert.equal(open('#md-wiki:%E4%B8%AD%E6%96%87-%E9%A1%B5%E9%9D%A2'), '/中文 页面.md')
  assert.equal(open('./Target%20Note.md#deep'), '/b/Target Note.md#deep')
  assert.equal(open('sub/page (1).md'), '/b/sub/page (1).md')
  assert.equal(open('../a/index.md'), '/a/index.md')
  assert.equal(open('docs/guide.md'), '/docs/guide.md', 'repository-root links are the second reading')
  assert.equal(open('workspace:/docs/guide.md'), '/docs/guide.md')
  assert.equal(open('#md-wiki:Nowhere'), 'missing')
  assert.equal(open('./gone.md'), 'missing')
  for (const href of ['https://example.com/a.md', '//example.com/a.md', 'mailto:a@b.c', '#local', './image.png', '/__codebase_asset?path=a.md', '']) {
    assert.equal(open(href), null, href)
  }
  const text = '# Top\n\n## Deep Section\n\nBlock. ^b1\n<a id="legacy"></a>'
  assert.deepEqual(['deep-section', '^b1', 'legacy', 'none'].map(id => findMarkdownAnchorLine(text, id)), [3, 5, 6, null])
}

export function testWorkspaceBacklinksMatchWhatTheViewerOpens() {
  const target = '/b/Target Note.md'
  const text = ['[[Target Note|alias]]', '[[Target Note#Deep]]', '[x](./Target%20Note.md#deep)', '`[[Target Note]]`', '~~~md', '[[Target Note]]', '~~~', '[[Other]]', '[[Target Note]] twice [[target-note]]'].join('\n')
  const lines = computeWorkspaceBacklinks({ activePath: target, entries: [file(target, '[[Target Note]]'), file('/b/m.md', text), file('/a/Target Note.md'), file('/a/m.md', '[[Target Note]]')] })
  assert.deepEqual(lines.map(link => `${link.fromPath}:${link.line}`), ['/b/m.md:1', '/b/m.md:2', '/b/m.md:3', '/b/m.md:9'])
}

export function testMarkdownLinkSourceSurvivesSerialization() {
  const source = 'See [[Page]], [[Page|name]], [[Page#Big Title|here]], [[#Local]] and [[Page#^b1]].'
  const rendered = 'New [Page](#md-wiki:Page), [name](#md-wiki:Page), [here](#md-wiki:Page~big-title), [Local](#local) and [^b1](#md-wiki:Page~%5Eb1).'
  assert.equal(restoreMarkdownLinkSource(rendered, source), source.replace('See', 'New'))
  assert.equal(restoreMarkdownLinkSource('[renamed](#md-wiki:Page~big-title)', source), '[[Page#big-title|renamed]]')
  assert.equal(restoreMarkdownLinkSource('[Local](#local)', '[Local](#local) [[#Local]]'), '[Local](#local)', 'an authored Markdown link stays one')
  for (const text of ['[[Page#Big Title]]', '[x](./page.md#deep)', 'https://example.com/a#b']) assert.equal(normalizeInvocationTokenSpacing(text), text)
  assert.equal(normalizeInvocationTokenSpacing('open#storyboard [[A#b]]'), 'open #storyboard [[A#b]]')
}

export async function testViewerFollowsLinksAndKeepsTheirSourceOnEdit() {
  await withDom(async ({ document, window, render }) => {
    const source = 'Go [[Page]], [rel](./b.md#x), [[Gone]] and [ext](https://example.com/a#b).'
    const opened: WorkspaceDocumentLink[] = []
    const replaced: string[][] = []
    const index = buildWorkspaceDocumentLinkIndex(['/n/Page.md', '/n/b.md'])
    const links: MarkdownDocumentLinks = { resolve: href => resolveWorkspaceDocumentLink(index, href, '/n/hub.md'), open: link => { opened.push(link) } }
    await render(<MarkdownDocumentLinksContext.Provider value={links}>
      <MarkdownPreview markdownText={source} activeDocumentPath="n/hub.md" highlightedLineRange={null} markdownWordWrap markdownPresentationMode={false}
        markdownTextHighlight={false} selectionKind={null} uiPanelTextFontClass="" uiPanelMonospaceTextClass="" previewOverlayScope="container" previewOverlayPortalTarget={null}
        previewScrollable showSidebar={false} viewMode="viewer" markdownTokenStoreSync={false} onReplaceLineRange={args => { replaced.push(args.replacementLines) }} />
    </MarkdownDocumentLinksContext.Provider>)
    const anchor = (label: string) => Array.from(document.querySelectorAll('a')).find(a => a.textContent === label)!
    const click = async (target: Element, init: MouseEventInit = {}) => {
      const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...init })
      await act(async () => { target.dispatchEvent(event); await tick() })
      return event
    }
    const editor = () => document.querySelector<HTMLElement>('[contenteditable="true"]')
    for (const label of ['Page', 'rel', 'Gone']) assert.equal((await click(anchor(label))).defaultPrevented, true, label)
    assert.deepEqual(opened, [
      { kind: 'document', path: '/n/Page.md', anchorId: null },
      { kind: 'document', path: '/n/b.md', anchorId: 'x' },
      { kind: 'missing', label: 'Gone' },
    ])
    assert.equal(editor(), null, 'following a link must not open the block editor')
    assert.match(anchor('Gone').title, /No page named “Gone”/)
    assert.equal(anchor('Page').title, '/n/Page.md')

    await click(anchor('Page'), { altKey: true })
    assert.equal(opened.length, 3, 'a modified click keeps its existing owner')
    const root = editor()
    assert(root, 'the block with a link stays editable')
    await act(async () => {
      root.prepend(document.createTextNode('Now '))
      root.dispatchEvent(new window.InputEvent('input', { bubbles: true, cancelable: true }))
      await tick()
      root.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }))
      for (let i = 0; i < 60 && !replaced.length; i += 1) await tick()
    })
    assert.deepEqual(replaced.at(-1), [`Now ${source}`])
  })
}

export async function testLinkedDocumentRevealWaitsForItsOwnText() {
  await withDom(async ({ render }) => {
    const highlights: unknown[] = []
    const statuses: string[] = []
    const selected: string[] = []
    const lastLoadedRef = { current: { path: '/hub.md', text: '# Hub\n\n## Deep' } }
    let hook!: ReturnType<typeof useMarkdownWorkspaceDocumentLinks>
    function Probe(props: { activePath: string; activeText: string }) {
      hook = useMarkdownWorkspaceDocumentLinks({
        ...props, entries: [file('/hub.md'), file('/page.md')], graphNodes: [{ id: 'NODE_A' } as never], lastLoadedRef,
        editorRef: { current: null }, layoutModeRef: { current: 'split' }, selectFile: path => { selected.push(path) }, revealLineInEditor: () => {},
        requestRevealLine: () => {}, setHighlightedLineRange: range => { highlights.push(range) }, setStatusWithAutoClear: label => { statuses.push(label) },
      })
      return null
    }
    const hub = '# Hub\n\n## Deep'
    const page = '# Page\n\ntext\n\n## Deep'
    await render(<Probe activePath="/hub.md" activeText={hub} />)
    assert.equal(hook.documentLinks.resolve('#md-wiki:NODE_A'), null, 'a flow node reference is not a missing page')
    await act(async () => { hook.documentLinks.open({ kind: 'document', path: '/page.md', anchorId: 'deep' }); await tick() })
    assert.deepEqual(selected, ['/page.md'])
    assert.deepEqual([...hook.linkedDocumentKeys], ['hub.md', 'page.md'])
    lastLoadedRef.current = { path: '/page.md', text: page }
    await render(<Probe activePath="/page.md" activeText={hub} />)
    assert.equal(hook.viewerReveal?.ready, false, 'the previous page must not answer for the target heading')
    await render(<Probe activePath="/page.md" activeText={page} />)
    assert.equal(hook.viewerReveal?.ready, true)
    assert.equal(hook.viewerReveal?.line, 5)
    assert.deepEqual(highlights.at(-1), { start: 5, end: 5 })
    await act(async () => { hook.documentLinks.open({ kind: 'missing', label: 'Gone' }); await tick() })
    assert.match(statuses.at(-1) || '', /No page named “Gone”/)
    await act(async () => { hook.revealLine(3); await tick() })
    assert.equal(hook.viewerReveal?.line, 3, 'the outline reaches the Viewer when no editor is open')
  })
}

export async function testLinkedDocumentsKeepReaderPanesAndHistory() {
  await withDom(async ({ window, render }) => {
    const viewerOnly: MarkdownWorkspacePaneVisibility = { json: false, markdown: false, viewer: true, html: false }
    let visibility = viewerOnly
    const linkedDocumentKeys = new Set<string>()
    function Probe({ documentKey }: { documentKey: string }) {
      const [panes, setPanes] = React.useState(viewerOnly)
      visibility = panes
      useInitialWorkspacePaneVisibility({ activeDocumentKey: documentKey, splitPaneVisibility: panes, workspaceEditorOverlayOpen: true, linkedDocumentKeys, setSplitPaneVisibility: setPanes })
      return null
    }
    linkedDocumentKeys.add('a.md').add('b.md')
    await render(<Probe documentKey="a.md" />)
    await render(<Probe documentKey="b.md" />)
    assert.deepEqual(visibility, viewerOnly)
    await render(<Probe documentKey="c.md" />)
    assert.equal(visibility.markdown, true, 'a page chosen in Explorer still applies its preset')

    setLocalDocDeepLinkPath('/a.md')
    const entries = window.history.length
    pushLocalDocHistoryEntry()
    assert.equal(window.history.length, entries + 1)
    assert.equal(buildDocDeepLinkIntentKey(window.location.search), '', 'the pushed entry is still the mirrored selection')
  })
}

export async function testDocumentSwitchRereadKeepsAnEditMadeMeanwhile() {
  await withDom(async ({ render }) => {
    const fs = createMemoryWorkspaceFs()
    const entries: WorkspaceEntry[] = []
    for (const [name, text] of [['hub.md', 'hub'], ['page.md', 'page text']]) entries.push(file(await fs.createFile({ parentPath: '/', name, text, mirrorToHost: false }), text))
    const activeTextRef = { current: 'hub' }
    const userEditedActiveTextRef = { current: false }
    const applied: string[] = []
    const args = {
      loading: false, activeText: '', setActivePath: () => {}, setActiveText: () => {},
      setActiveTextProgrammatic: (text: string) => { applied.push(text); activeTextRef.current = text; userEditedActiveTextRef.current = false },
      markdownDocumentName: '', markdownDocumentText: '', setActiveMarkdownDocument: async () => false,
      getFs: async () => fs,
      sourcesByPath: {}, viewerInlineEditActive: false, activeRef: { current: true }, activeTextRef, lastLoadedRef: { current: null }, userEditedActiveTextRef,
      collapsedSnapshotRef: { current: null }, prevCollapsedRef: { current: false }, effectiveBottomSurfaceCollapsed: false, canvas2dRenderer: 'svg',
      lastSetActivePath: null, lastRequestedActivePathRef: { current: null }, commitActiveTextBeforeSelectionRef: { current: null },
      patchWorkspaceEntryInlineText: () => {}, clearStatus: () => {}, setHighlightedLineRange: () => {},
    } satisfies Omit<MarkdownWorkspaceSelectionArgs, 'activePath' | 'entries'>
    function Probe(props: { activePath: string; entries: WorkspaceEntry[] }) {
      useMarkdownWorkspaceSelection({ ...args, ...props })
      return null
    }
    await render(<Probe activePath="/hub.md" entries={entries} />)
    await render(<Probe activePath="/page.md" entries={entries} />)
    const settle = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 5)))
    for (let i = 0; i < 400 && activeTextRef.current !== 'page text'; i += 1) await settle()
    assert.equal(activeTextRef.current, 'page text')
    activeTextRef.current = 'page text edited'
    userEditedActiveTextRef.current = true
    applied.length = 0
    await render(<Probe activePath="/page.md" entries={entries.map(entry => ({ ...entry }))} />)
    for (let i = 0; i < 20; i += 1) await settle()
    assert.deepEqual(applied, [], 'a repeat read of the same page must not replace the edit')
    assert.equal(activeTextRef.current, 'page text edited')
  })
}
