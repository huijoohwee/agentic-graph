import assert from 'node:assert/strict'
import { createMemoryWorkspaceFs } from '@/features/workspace-fs/workspaceFsMemory'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { importPdfFile } from '@/features/markdown-workspace/workspaceImport/localImportPdf'
import { planPdfWorkspaceCollectionConsolidation } from '@/features/workspace-fs/pdfWorkspaceCollections'

const PDF_NOTE_TEXT = [
  '---',
  'kgPdfWorkspaceDocId: "doc-123"',
  'kgPdfWorkspaceOutputDirRel: ".agentic-graph-workspace/pdf-md"',
  '---',
  '',
  '![Page 1](/__pdf_workspace/assets/doc-123/page-0001-img3.png)',
].join('\n')

export async function testPdfWorkspaceCollectionsMigrateLegacyFlatNotesIntoBundleFolders() {
  const observed: WorkspaceEntry[] = [
    { path: '/', parentPath: null, kind: 'folder', name: '', updatedAtMs: 0 },
    { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 },
    {
      path: '/notes/Dola Work × Lark 案例演示｜中英全文.md.md',
      parentPath: '/notes',
      kind: 'file',
      name: 'Dola Work × Lark 案例演示｜中英全文.md.md',
      updatedAtMs: 1,
      text: PDF_NOTE_TEXT,
    },
  ]

  const plan = planPdfWorkspaceCollectionConsolidation(observed)
  const migratedPath = '/notes/Dola Work × Lark 案例演示｜中英全文/Dola Work × Lark 案例演示｜中英全文.md'
  assert.equal(plan.moved.get('/notes/Dola Work × Lark 案例演示｜中英全文.md.md'), migratedPath)
  assert.ok(plan.entries.find(entry => entry.path === '/notes/Dola Work × Lark 案例演示｜中英全文' && entry.kind === 'folder'))
  const migrated = plan.entries.find(entry => entry.path === migratedPath)
  assert.equal(migrated?.parentPath, '/notes/Dola Work × Lark 案例演示｜中英全文')
  assert.equal(migrated?.name, 'Dola Work × Lark 案例演示｜中英全文.md')
  assert.ok(migrated?.previousPaths?.includes('/notes/Dola Work × Lark 案例演示｜中英全文.md.md'))
}

export async function testMemoryWorkspaceEnsureSeedMigratesLegacyFlatPdfNoteIntoBundleFolder() {
  const fs = createMemoryWorkspaceFs({
    initialEntries: [
      { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 },
      {
        path: '/notes/Dola Work × Lark 案例演示｜中英全文.md.md',
        parentPath: '/notes',
        kind: 'file',
        name: 'Dola Work × Lark 案例演示｜中英全文.md.md',
        updatedAtMs: 1,
        text: PDF_NOTE_TEXT,
      },
    ],
  })

  await fs.ensureSeed()
  const entries = await fs.listEntries()
  assert.equal(entries.some(entry => entry.path === '/notes/Dola Work × Lark 案例演示｜中英全文.md.md'), false)
  assert.ok(entries.some(entry => entry.path === '/notes/Dola Work × Lark 案例演示｜中英全文' && entry.kind === 'folder'))
  assert.ok(entries.some(entry => entry.path === '/notes/Dola Work × Lark 案例演示｜中英全文/Dola Work × Lark 案例演示｜中英全文.md' && entry.kind === 'file'))
}

export async function testImportPdfFileCreatesBundleFolderAndSingleMarkdownName() {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/__pdf_workspace/import?')) {
      return new Response(JSON.stringify({
        ok: true,
        docId: 'doc-123',
        name: 'evidence.md',
        artifacts: {
          mdRelPath: '.agentic-graph-workspace/doc-123/output.md',
          anchorMapRelPath: '.agentic-graph-workspace/doc-123/anchor-map.json',
          reportRelPath: '.agentic-graph-workspace/doc-123/conversion-report.json',
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.startsWith('/__pdf_workspace/doc/doc-123?')) {
      return new Response(JSON.stringify({
        ok: true,
        docId: 'doc-123',
        meta: null,
        markdown: '# Converted\n',
        anchorMap: {},
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ ok: false, error: 'unexpected request' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch

  try {
    const fs = createMemoryWorkspaceFs({
      initialEntries: [
        { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 },
      ],
    })
    const createdPath = await importPdfFile({
      fs,
      file: new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'evidence.pdf', { type: 'application/pdf' }),
      parentPath: '/notes',
    })
    assert.equal(createdPath, '/notes/evidence/evidence.md')
    const entries = await fs.listEntries()
    assert.ok(entries.find(entry => entry.path === '/notes/evidence' && entry.kind === 'folder'))
    assert.ok(entries.find(entry => entry.path === '/notes/evidence/evidence.md' && entry.kind === 'file'))
    assert.equal(entries.some(entry => entry.path === '/notes/evidence.md.md'), false)
  } finally {
    globalThis.fetch = originalFetch
  }
}
