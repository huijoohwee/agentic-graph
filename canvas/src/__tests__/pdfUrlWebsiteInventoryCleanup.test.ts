import assert from 'node:assert/strict'
import { createMemoryWorkspaceFs } from '@/features/workspace-fs/workspaceFsMemory'
import { IMPORT_INDEX_NAME, renderImportInventory } from '@/features/workspace-fs/importInventory'

export async function testWorkspaceEnsureSeedPrunesPdfOnlyWebsiteInventoryFolder() {
  const fs = createMemoryWorkspaceFs({
    initialEntries: [
      { path: '/websites', parentPath: '/', kind: 'folder', name: 'websites', updatedAtMs: 0 },
      { path: '/websites/project-octahedron-ml.learn.joinhandshake.com', parentPath: '/websites', kind: 'folder', name: 'project-octahedron-ml.learn.joinhandshake.com', updatedAtMs: 0 },
      {
        path: '/websites/project-octahedron-ml.learn.joinhandshake.com/_import-index.md',
        parentPath: '/websites/project-octahedron-ml.learn.joinhandshake.com',
        kind: 'file',
        name: IMPORT_INDEX_NAME,
        updatedAtMs: 1,
        text: renderImportInventory([
          { source: 'https://project-octahedron-ml.learn.joinhandshake.com/guide.pdf', status: 'not imported' },
        ]),
      },
    ],
  })

  await fs.ensureSeed()
  const entries = await fs.listEntries()
  assert.equal(entries.some(entry => entry.path === '/websites/project-octahedron-ml.learn.joinhandshake.com'), false)
  assert.equal(entries.some(entry => entry.path === '/websites/project-octahedron-ml.learn.joinhandshake.com/_import-index.md'), false)
}

export async function testWorkspaceEnsureSeedKeepsWebsiteInventoryFolderWhenNonPdfSourceRemains() {
  const fs = createMemoryWorkspaceFs({
    initialEntries: [
      { path: '/websites', parentPath: '/', kind: 'folder', name: 'websites', updatedAtMs: 0 },
      { path: '/websites/project-octahedron-ml.learn.joinhandshake.com', parentPath: '/websites', kind: 'folder', name: 'project-octahedron-ml.learn.joinhandshake.com', updatedAtMs: 0 },
      {
        path: '/websites/project-octahedron-ml.learn.joinhandshake.com/_import-index.md',
        parentPath: '/websites/project-octahedron-ml.learn.joinhandshake.com',
        kind: 'file',
        name: IMPORT_INDEX_NAME,
        updatedAtMs: 1,
        text: renderImportInventory([
          { source: 'https://project-octahedron-ml.learn.joinhandshake.com/guide.pdf', status: 'not imported' },
          { source: 'https://project-octahedron-ml.learn.joinhandshake.com/page', status: 'not imported' },
        ]),
      },
    ],
  })

  await fs.ensureSeed()
  const entries = await fs.listEntries()
  assert.ok(entries.some(entry => entry.path === '/websites/project-octahedron-ml.learn.joinhandshake.com'))
  assert.ok(entries.some(entry => entry.path === '/websites/project-octahedron-ml.learn.joinhandshake.com/_import-index.md'))
}
