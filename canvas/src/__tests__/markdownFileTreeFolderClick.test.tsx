import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { MarkdownFileTree } from '@/features/markdown-workspace/MarkdownFileTree'
import type { WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'

const tick = async () => {
  await new Promise<void>(resolve => {
    setTimeout(() => resolve(), 0)
  })
}

export async function testMarkdownFileTreeFolderClickDoesNotClearSelection() {
  const { dom, restore: restoreDom } = initJsdomHarness()
  const doc = dom.window.document
  const container = doc.createElement('section')
  doc.body.appendChild(container)

  let root: ReturnType<typeof createRoot> | null = null
  try {
    const expandedCalls: WorkspacePath[] = []
    const selectFileCalls: WorkspacePath[] = []

    const entries: WorkspaceEntry[] = [
      { path: '/', parentPath: null, kind: 'folder', name: '', updatedAtMs: 1 },
      { path: '/folder', parentPath: '/', kind: 'folder', name: 'folder', updatedAtMs: 1 },
      { path: '/folder/file.md', parentPath: '/folder', kind: 'file', name: 'file.md', text: '# ok', updatedAtMs: 1 },
      { path: '/folder/other.md', parentPath: '/folder', kind: 'file', name: 'other.md', text: '# other', updatedAtMs: 1 },
      { path: '/folder/z.md', parentPath: '/folder', kind: 'file', name: 'z.md', text: '# z', updatedAtMs: 1 },
      { path: '/folder/sub', parentPath: '/folder', kind: 'folder', name: 'sub', updatedAtMs: 1 },
      { path: '/folder/sub/a.md', parentPath: '/folder/sub', kind: 'file', name: 'a.md', text: '# a', updatedAtMs: 1 },
      { path: '/folder/sub/b.md', parentPath: '/folder/sub', kind: 'file', name: 'b.md', text: '# b', updatedAtMs: 1 },
      { path: '/folder/sub2', parentPath: '/folder', kind: 'folder', name: 'sub2', updatedAtMs: 1 },
      { path: '/folder/sub2/c.md', parentPath: '/folder/sub2', kind: 'file', name: 'c.md', text: '# c', updatedAtMs: 1 },
    ]

    const selectedFolders: WorkspacePath[] = []
    function Harness() {
      const [selected, select] = React.useState('/folder/file.md')
      const [expanded, expand] = React.useState(new Set<string>())
      return <MarkdownFileTree entries={entries} expandedPaths={expanded}
        toggleExpanded={path => {
          expandedCalls.push(path)
          expand(previous => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next })
        }} activePath={selected} onSelectFile={path => { selectFileCalls.push(path); select(path) }}
        onSelectFolder={path => { selectedFolders.push(path); select(path) }} />
    }
    root = createRoot(container as unknown as HTMLElement)
    await act(async () => { root!.render(<Harness />) })
    const folder = container.querySelector('button[aria-label="Folder folder"]')!
    if (container.querySelector('button[aria-label="Select folder folder"], svg.lucide-folder, svg.lucide-folder-open')) throw Error('Folders must use their names and disclosure controls without a folder icon')
    await act(async () => { (folder as HTMLButtonElement).click() })
    if (selectedFolders.join() !== '/folder' || folder.getAttribute('aria-current') !== 'page') throw Error('Folder name must select its folder')
    if (expandedCalls.length) throw Error('Folder selection must not also toggle expansion')
    const disclosure = container.querySelector('button[aria-label="Expand folder folder"]') as HTMLButtonElement
    if (!disclosure.classList.contains('agentic-tree-disclosure') || disclosure.classList.contains('self-stretch')) throw Error('Disclosure must be square, independent of row height')
    await act(async () => { disclosure.click() })
    if (expandedCalls.join() !== '/folder' || disclosure.getAttribute('aria-expanded') !== 'true') throw Error('Disclosure must expand children')
    if (!container.querySelector('button[aria-label="File file.md"]')) throw Error('Expanded folder must reveal its file')
    if (folder.getAttribute('aria-current') !== 'page' || selectedFolders.length !== 1) throw Error('Disclosure must preserve selection')
    if (selectFileCalls.length) throw Error('Folder controls must not open a file')
    const guideSelector = 'button[aria-label="Select ancestor /folder from hierarchy guide"]'
    const rowGuide = (name: string) => container.querySelector(`[data-directory-tree-path="/folder/${name}"] ${guideSelector}`)
    await act(async () => { (container.querySelector('button[aria-label="File other.md"]') as HTMLButtonElement).click() })
    if (rowGuide('file.md')?.getAttribute('data-shape') !== 'i' || rowGuide('other.md')?.getAttribute('data-shape') !== 'l' ||
        rowGuide('z.md')) throw Error('Sibling guides must continue and terminate at the selected file')
    const lastRow = container.querySelector('button[aria-label="File z.md"]') as HTMLButtonElement
    await act(async () => { lastRow.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true, relatedTarget: doc.body })) })
    if (rowGuide('z.md')?.getAttribute('data-shape') !== 'l') throw Error('Hover must preserve the terminal guide')
    await act(async () => { lastRow.dispatchEvent(new dom.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body })) })
    if (rowGuide('other.md')?.getAttribute('data-shape') !== 'l' || rowGuide('z.md')) throw Error('Leaving the tree must restore the selected path')
    const guide = rowGuide('other.md') as HTMLButtonElement
    if (!guide.querySelector('[role="img"]')) throw Error('Hierarchy guide must expose a named image inside a real control')
    await act(async () => { guide.click() })
    if (selectedFolders.join() !== '/folder,/folder' || expandedCalls.join() !== '/folder') throw Error('Hierarchy guide must select its parent without changing expansion')
    if (container.querySelector('button button')) throw Error('Tree affordances must not nest buttons')
    await act(async () => { (container.querySelector('button[aria-label="Expand folder sub"]') as HTMLButtonElement).click() })
    await act(async () => { (container.querySelector('button[aria-label="File b.md"]') as HTMLButtonElement).click() })
    const nestedRow = (name: string) => container.querySelector(`[data-directory-tree-path="/folder/sub/${name}"]`)
    const nestedGuide = 'button[aria-label="Select ancestor /folder/sub from hierarchy guide"]'
    const subRow = container.querySelector('[data-directory-tree-path="/folder/sub"]')
    if (subRow?.querySelector(guideSelector)?.getAttribute('data-shape') !== 'l' ||
        nestedRow('a.md')?.querySelector(nestedGuide)?.getAttribute('data-shape') !== 'i' ||
        nestedRow('b.md')?.querySelector(nestedGuide)?.getAttribute('data-shape') !== 'l') throw Error('Nested selection must connect both ancestors')
    await act(async () => { (container.querySelector('button[aria-label="Collapse folder sub"]') as HTMLButtonElement).click() })
    if (container.querySelector(nestedGuide)) throw Error('Collapsed children must remove their guides')
    await act(async () => { (container.querySelector('button[aria-label="Expand folder sub"]') as HTMLButtonElement).click() })
    await act(async () => { (container.querySelector('button[aria-label="Expand folder sub2"]') as HTMLButtonElement).click() })
    await act(async () => { (container.querySelector('button[aria-label="File c.md"]') as HTMLButtonElement).click() })
    const branchGuide = (path: string) => container.querySelector(`[data-directory-tree-path="${path}"] ${guideSelector}`)
    if (branchGuide('/folder/sub')?.getAttribute('data-shape') !== 'i' ||
        branchGuide('/folder/sub/a.md')?.getAttribute('data-shape') !== 'i' ||
        branchGuide('/folder/sub2')?.getAttribute('data-shape') !== 'l') throw Error('Selected branch must continue through preceding folders and files')
  } finally {
    try {
      root?.unmount()
    } catch {
      void 0
    }
    restoreDom()
  }
}

export async function testMarkdownFileTreeExcludesLegacyRootsAndKeepsCanonicalArtifacts() {
  const { dom, restore: restoreDom } = initJsdomHarness()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)

  let root: ReturnType<typeof createRoot> | null = null
  try {
    const entries: WorkspaceEntry[] = [
      { path: '/', parentPath: null, kind: 'folder', name: '', updatedAtMs: 1 },
      { path: '/agentic-canvas-os', parentPath: '/', kind: 'folder', name: 'agentic-canvas-os', updatedAtMs: 1 },
      { path: '/agentic-os-docs', parentPath: '/', kind: 'folder', name: 'agentic-os-docs', updatedAtMs: 1 },
      { path: '/video-runs', parentPath: '/', kind: 'folder', name: 'video-runs', updatedAtMs: 1 },
      { path: '/video-runs-24', parentPath: '/', kind: 'folder', name: 'video-runs-24', updatedAtMs: 1 },
      { path: '/video-runs-demo', parentPath: '/', kind: 'folder', name: 'video-runs-demo', updatedAtMs: 1 },
      { path: '/agentic-os-output_20260720T010203Z-video.mp4', parentPath: '/', kind: 'file', name: 'agentic-os-output_20260720T010203Z-video.mp4', updatedAtMs: 1 },
    ]

    root = createRoot(container as unknown as HTMLElement)
    root.render(
      <MarkdownFileTree
        entries={entries}
        expandedPaths={new Set()}
        toggleExpanded={() => undefined}
        activePath={null}
        onSelectFile={() => undefined}
        onSelectFolder={() => undefined}
        sourcesByPath={null}
      />,
    )
    await tick()

    if (!container.querySelector('section[aria-label="Folder agentic-canvas-os"]')) {
      throw new Error('expected canonical agentic-canvas-os root to remain visible')
    }
    if (container.querySelector('section[aria-label="Folder agentic-os-docs"]')) {
      throw new Error('expected legacy agentic-os-docs root to be excluded')
    }
    if (container.querySelector('section[aria-label="Folder video-runs"]') || container.querySelector('section[aria-label="Folder video-runs-24"]')) {
      throw new Error('expected legacy video-runs roots to be excluded')
    }
    if (!container.querySelector('section[aria-label="Folder video-runs-demo"]')) {
      throw new Error('expected similarly named nonlegacy folders to remain visible')
    }
    if (!container.querySelector('section[aria-label="File agentic-os-output_20260720T010203Z-video.mp4"]')) {
      throw new Error('expected the current generated artifact to remain visible')
    }
  } finally {
    try {
      root?.unmount()
    } catch {
      void 0
    }
    restoreDom()
  }
}
