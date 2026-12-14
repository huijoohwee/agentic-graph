import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MarkdownFileTree } from '@/features/markdown-workspace/MarkdownFileTree'
import { pdfWorkspaceAssetFolderPath, projectPdfWorkspaceAssetTree } from '@/features/source-files/usePdfWorkspaceAssetEntries'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

export async function testPdfWorkspaceAssetProjectionReusesFolderFileExplorerStructure() {
  const note: WorkspaceEntry = {
    path: '/notes/Dola Work × Lark 案例演示｜中英全文/Dola Work × Lark 案例演示｜中英全文.md',
    parentPath: '/notes/Dola Work × Lark 案例演示｜中英全文',
    kind: 'file',
    name: 'Dola Work × Lark 案例演示｜中英全文.md',
    updatedAtMs: 1,
    text: [
      '---',
      'kgPdfWorkspaceDocId: "doc-123"',
      'kgPdfWorkspaceOutputDirRel: ".agentic-graph-workspace"',
      '---',
      '',
      '![Page 79](/__pdf_workspace/assets/doc-123/page-0079-img3.png)',
      '![Page 80](/__pdf_workspace/assets/doc-123/nested/page-0080-img1.png)',
      '',
    ].join('\n'),
  }
  const projected = projectPdfWorkspaceAssetTree([
    { path: '/', parentPath: null, kind: 'folder', name: '', updatedAtMs: 0 },
    { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 },
    { path: '/notes/Dola Work × Lark 案例演示｜中英全文', parentPath: '/notes', kind: 'folder', name: 'Dola Work × Lark 案例演示｜中英全文', updatedAtMs: 0 },
    note,
  ])
  const assetRoot = pdfWorkspaceAssetFolderPath(note.path)
  assert.ok(projected.find(entry => entry.path === assetRoot && entry.kind === 'folder'))
  const image = projected.find(entry => entry.path === `${assetRoot}/page-0079-img3.png`)
  assert.deepEqual(image?.savedAsset, { url: '/__pdf_workspace/assets/doc-123/page-0079-img3.png' })
  const nested = projected.find(entry => entry.path === `${assetRoot}/nested/page-0080-img1.png`)
  assert.deepEqual(nested?.savedAsset, { url: '/__pdf_workspace/assets/doc-123/nested/page-0080-img1.png' })

  const { restore } = initJsdomHarness()
  const container = document.createElement('section')
  document.body.appendChild(container)
  const root = createRoot(container)
  const expanded = new Set(['/', '/notes', '/notes/Dola Work × Lark 案例演示｜中英全文', assetRoot, `${assetRoot}/nested`])
  try {
    await act(async () => {
      root.render(
        <MarkdownFileTree
          entries={projected}
          expandedPaths={expanded}
          toggleExpanded={() => {}}
          activePath={note.path}
          onSelectFile={() => {}}
          onSelectFolder={() => {}}
        />,
      )
    })
    assert.ok(container.querySelector(`button[aria-label="Folder ${assetRoot.split('/').at(-1)}"]`))
    assert.ok(container.querySelector('button[aria-label="File page-0079-img3.png"]'))
    assert.ok(container.querySelector('button[aria-label="Folder nested"]'))
    assert.ok(container.querySelector('button[aria-label="File page-0080-img1.png"]'))
  } finally {
    await act(async () => root.unmount())
    restore()
  }
}
