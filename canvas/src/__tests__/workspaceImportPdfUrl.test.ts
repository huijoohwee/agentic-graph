import assert from 'node:assert/strict'
import { createMemoryWorkspaceFs } from '@/features/workspace-fs/workspaceFsMemory'
import { importWorkspaceUrl } from '@/features/markdown-workspace/workspaceImport/urlImport'
import { importContentDigest, setWorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import { getPdfUrlImportStatusSnapshot, isPdfUrlImportCandidate } from '@/lib/pdf/pdfUrlImportStatus'

export async function testImportWorkspaceUrlPdfCandidateChecksPathname() {
  assert.equal(isPdfUrlImportCandidate('https://example.com/report.pdf?download=1'), true)
  assert.equal(isPdfUrlImportCandidate('https://example.com/?attachment=paper.pdf'), false)
  assert.equal(isPdfUrlImportCandidate('https://example.com/report.html#paper.pdf'), false)
}

async function seedUrlSource(path: string, url: string, text: string) {
  setWorkspaceEntrySource(path, {
    kind: 'url',
    url,
    importState: {
      identity: `url:${url}`,
      outputDigest: await importContentDigest(text),
      checkedAt: 1,
      status: 'imported',
    },
  }, { persist: 'sync' })
}

export async function testImportWorkspaceUrlPdfCreatesPdfWorkspaceBundle() {
  const originalFetch = globalThis.fetch
  const requests: string[] = []
  const progress: Array<{ phase: string; label: string; stage: string | null; targetPath: string | null }> = []
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      requests.push(url)
      if (url.startsWith('/__pdf_workspace/import?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          name: 'remote-paper.md',
          artifacts: {
            mdRelPath: '.agentic-graph-workspace/pdf-md/doc-url/output.md',
            anchorMapRelPath: '.agentic-graph-workspace/pdf-md/doc-url/anchor-map.json',
            reportRelPath: '.agentic-graph-workspace/pdf-md/doc-url/conversion-report.json',
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.startsWith('/__pdf_workspace/doc/doc-url?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          meta: {
            docId: 'doc-url',
            title: 'remote-paper.pdf',
            sourceName: 'remote-paper.pdf',
            sourceUrl: 'https://example.com/files/remote-paper.pdf',
            createdAtMs: 1,
            updatedAtMs: 2,
          },
          markdown: '## Page 1\n\n![Page 1](/__pdf_workspace/assets/doc-url/page-0001-img3.png)\n\nRemote PDF content',
          anchorMap: { docId: 'doc-url', nodes: [], domIdByAnchorId: {} },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ ok: false, error: 'unexpected request' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const fs = createMemoryWorkspaceFs({
      initialEntries: [{ path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 }],
    })
    const result = await importWorkspaceUrl({
      fs,
      urlRaw: 'https://example.com/files/remote-paper.pdf',
      parentPath: '/notes',
      onProgress: update => {
        const status = getPdfUrlImportStatusSnapshot()
        progress.push({ phase: update.phase, label: update.label || '', stage: status?.stage || null, targetPath: status?.targetPath || null })
      },
    })
    assert.deepEqual(progress, [
      { phase: 'fetching', label: 'Fetching PDF and converting pages…', stage: 'fetching', targetPath: null },
      { phase: 'writing', label: 'Writing Source Files: notes/remote-paper', stage: 'writing', targetPath: '/notes/remote-paper' },
    ])
    assert.equal(getPdfUrlImportStatusSnapshot(), null, 'PDF import status clears after Source Files are written')
    assert.deepEqual(result.createdPaths, ['/notes/remote-paper/remote-paper.md'])
    assert.equal(result.sources[0]?.source.kind, 'url')
    assert.equal(result.sources[0]?.source.url, 'https://example.com/files/remote-paper.pdf')
    const text = await fs.readFileText('/notes/remote-paper/remote-paper.md')
    assert.match(String(text || ''), /kgPdfWorkspaceDocId: "doc-url"/)
    assert.match(String(text || ''), /Page images are available in Source Files under `remote-paper\/assets`\./)
    assert.match(String(text || ''), /Remote PDF content/)
    const entries = await fs.listEntries()
    assert.ok(entries.find(entry => entry.path === '/notes/remote-paper' && entry.kind === 'folder'))
    assert.ok(entries.find(entry => entry.path === '/notes/remote-paper/remote-paper.md' && entry.kind === 'file'))
    assert.ok(requests.some(url => url.startsWith('/__pdf_workspace/import?outputDirRel=')))
    assert.ok(requests.some(url => url.startsWith('/__pdf_workspace/doc/doc-url?outputDirRel=')))
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testImportWorkspaceUrlPdfDefaultsRootImportsIntoNotesSourceRoot() {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/__pdf_workspace/import?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          name: 'remote-paper.md',
          artifacts: {
            mdRelPath: '.agentic-graph-workspace/pdf-md/doc-url/output.md',
            anchorMapRelPath: '.agentic-graph-workspace/pdf-md/doc-url/anchor-map.json',
            reportRelPath: '.agentic-graph-workspace/pdf-md/doc-url/conversion-report.json',
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.startsWith('/__pdf_workspace/doc/doc-url?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          meta: { docId: 'doc-url', title: 'remote-paper.pdf', sourceName: 'remote-paper.pdf', createdAtMs: 1, updatedAtMs: 2 },
          markdown: '## Page 1\n\nRemote PDF content',
          anchorMap: { docId: 'doc-url', nodes: [], domIdByAnchorId: {} },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const fs = createMemoryWorkspaceFs()
    const result = await importWorkspaceUrl({
      fs,
      urlRaw: 'https://example.com/files/remote-paper.pdf',
    })
    assert.deepEqual(result.createdPaths, ['/notes/remote-paper/remote-paper.md'])
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testImportWorkspaceUrlPdfReusesSavedBundleWithoutGenericFetch() {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/__pdf_workspace/import?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          name: 'remote-paper.md',
          artifacts: {
            mdRelPath: '.agentic-graph-workspace/pdf-md/doc-url/output.md',
            anchorMapRelPath: '.agentic-graph-workspace/pdf-md/doc-url/anchor-map.json',
            reportRelPath: '.agentic-graph-workspace/pdf-md/doc-url/conversion-report.json',
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.startsWith('/__pdf_workspace/doc/doc-url?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          meta: { docId: 'doc-url', title: 'remote-paper.pdf', sourceName: 'remote-paper.pdf', createdAtMs: 1, updatedAtMs: 2 },
          markdown: '## Page 1\n\nSaved remote PDF content',
          anchorMap: { docId: 'doc-url', nodes: [], domIdByAnchorId: {} },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const fs = createMemoryWorkspaceFs({
      initialEntries: [{ path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 }],
    })
    const first = await importWorkspaceUrl({
      fs,
      urlRaw: 'https://example.com/files/remote-paper.pdf',
      parentPath: '/notes',
    })
    assert.deepEqual(first.createdPaths, ['/notes/remote-paper/remote-paper.md'])

    globalThis.fetch = (async () => {
      throw new Error('saved PDF URL import should not fetch again')
    }) as typeof fetch
    const second = await importWorkspaceUrl({
      fs,
      urlRaw: 'https://example.com/files/remote-paper.pdf',
      parentPath: '/notes',
    })
    assert.deepEqual(second.createdPaths, ['/notes/remote-paper/remote-paper.md'])
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testImportWorkspaceUrlPdfDoesNotReuseLegacyWebsiteStyleHostFolder() {
  const originalFetch = globalThis.fetch
  try {
    const fs = createMemoryWorkspaceFs({
      initialEntries: [
        { path: '/websites', parentPath: '/', kind: 'folder', name: 'websites', updatedAtMs: 0 },
        { path: '/websites/isomer-user-content.by.gov.sg', parentPath: '/websites', kind: 'folder', name: 'isomer-user-content.by.gov.sg', updatedAtMs: 0 },
        {
          path: '/websites/isomer-user-content.by.gov.sg/NAIS_update.md',
          parentPath: '/websites/isomer-user-content.by.gov.sg',
          kind: 'file',
          name: 'NAIS_update.md',
          updatedAtMs: 1,
          text: '# Legacy webpage-style import',
        },
        { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 },
      ],
    })
    await seedUrlSource(
      '/websites/isomer-user-content.by.gov.sg/NAIS_update.md',
      'https://isomer-user-content.by.gov.sg/39/cb52d9a0-0d6c-484d-96fe-571031b37eb7/NAIS_update.pdf',
      '# Legacy webpage-style import',
    )

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/__pdf_workspace/import?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          name: 'NAIS_update.md',
          artifacts: {
            mdRelPath: '.agentic-graph-workspace/pdf-md/doc-url/output.md',
            anchorMapRelPath: '.agentic-graph-workspace/pdf-md/doc-url/anchor-map.json',
            reportRelPath: '.agentic-graph-workspace/pdf-md/doc-url/conversion-report.json',
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.startsWith('/__pdf_workspace/doc/doc-url?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          meta: { docId: 'doc-url', title: 'NAIS_update.pdf', sourceName: 'NAIS_update.pdf', createdAtMs: 1, updatedAtMs: 2 },
          markdown: '## Page 1\n\nFresh PDF import',
          anchorMap: { docId: 'doc-url', nodes: [], domIdByAnchorId: {} },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const result = await importWorkspaceUrl({
      fs,
      urlRaw: 'https://isomer-user-content.by.gov.sg/39/cb52d9a0-0d6c-484d-96fe-571031b37eb7/NAIS_update.pdf',
      parentPath: '/notes',
    })
    assert.deepEqual(result.createdPaths, ['/notes/NAIS_update/NAIS_update.md'])
    assert.deepEqual(result.removedPaths, ['/websites/isomer-user-content.by.gov.sg/NAIS_update.md'])
    const text = await fs.readFileText('/notes/NAIS_update/NAIS_update.md')
    assert.match(String(text || ''), /kgPdfWorkspaceDocId: "doc-url"/)
    const legacy = await fs.readFileText('/websites/isomer-user-content.by.gov.sg/NAIS_update.md')
    assert.equal(legacy, null)
    const entries = await fs.listEntries()
    assert.equal(entries.some(entry => entry.path === '/websites/isomer-user-content.by.gov.sg'), false)
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testImportWorkspaceUrlPdfReuseAlsoPrunesLegacyWebsiteHostFolder() {
  const originalFetch = globalThis.fetch
  try {
    const pdfText = [
      '---',
      'kgPdfWorkspaceDocId: "doc-url"',
      'kgPdfWorkspaceOutputDirRel: ".agentic-graph-workspace/pdf-md"',
      '---',
      '',
      '## Page 1',
      '',
      'Saved PDF bundle',
    ].join('\n')
    const fs = createMemoryWorkspaceFs({
      initialEntries: [
        { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 },
        { path: '/notes/NAIS_update', parentPath: '/notes', kind: 'folder', name: 'NAIS_update', updatedAtMs: 0 },
        { path: '/notes/NAIS_update/NAIS_update.md', parentPath: '/notes/NAIS_update', kind: 'file', name: 'NAIS_update.md', updatedAtMs: 1, text: pdfText },
        { path: '/websites', parentPath: '/', kind: 'folder', name: 'websites', updatedAtMs: 0 },
        { path: '/websites/isomer-user-content.by.gov.sg', parentPath: '/websites', kind: 'folder', name: 'isomer-user-content.by.gov.sg', updatedAtMs: 0 },
        { path: '/websites/isomer-user-content.by.gov.sg/NAIS_update.md', parentPath: '/websites/isomer-user-content.by.gov.sg', kind: 'file', name: 'NAIS_update.md', updatedAtMs: 1, text: '# Legacy webpage-style import' },
      ],
    })
    await seedUrlSource(
      '/notes/NAIS_update/NAIS_update.md',
      'https://isomer-user-content.by.gov.sg/39/cb52d9a0-0d6c-484d-96fe-571031b37eb7/NAIS_update.pdf',
      pdfText,
    )
    await seedUrlSource(
      '/websites/isomer-user-content.by.gov.sg/NAIS_update.md',
      'https://isomer-user-content.by.gov.sg/39/cb52d9a0-0d6c-484d-96fe-571031b37eb7/NAIS_update.pdf',
      '# Legacy webpage-style import',
    )

    globalThis.fetch = (async () => {
      throw new Error('saved PDF bundle reuse should not fetch again')
    }) as typeof fetch

    const result = await importWorkspaceUrl({
      fs,
      urlRaw: 'https://isomer-user-content.by.gov.sg/39/cb52d9a0-0d6c-484d-96fe-571031b37eb7/NAIS_update.pdf',
      parentPath: '/notes',
    })
    assert.deepEqual(result.createdPaths, ['/notes/NAIS_update/NAIS_update.md'])
    assert.deepEqual(result.removedPaths, ['/websites/isomer-user-content.by.gov.sg/NAIS_update.md'])
    const entries = await fs.listEntries()
    assert.equal(entries.some(entry => entry.path === '/websites/isomer-user-content.by.gov.sg'), false)
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testImportWorkspaceUrlPdfReimportsAndPrunesLegacyFlatNote() {
  const originalFetch = globalThis.fetch
  try {
    const legacyPdfText = [
      '---',
      'kgPdfWorkspaceDocId: "legacy-doc"',
      'kgPdfWorkspaceOutputDirRel: ".agentic-graph-workspace/pdf-md"',
      '---',
      '',
      '## Legacy flat PDF note',
    ].join('\n')
    const fs = createMemoryWorkspaceFs({
      initialEntries: [
        { path: '/notes', parentPath: '/', kind: 'folder', name: 'notes', updatedAtMs: 0 },
        { path: '/notes/NAIS_update.md.md', parentPath: '/notes', kind: 'file', name: 'NAIS_update.md.md', updatedAtMs: 1, text: legacyPdfText },
      ],
    })
    await seedUrlSource(
      '/notes/NAIS_update.md.md',
      'https://isomer-user-content.by.gov.sg/39/cb52d9a0-0d6c-484d-96fe-571031b37eb7/NAIS_update.pdf',
      legacyPdfText,
    )

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/__pdf_workspace/import?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          name: 'NAIS_update.md',
          artifacts: {
            mdRelPath: '.agentic-graph-workspace/pdf-md/doc-url/output.md',
            anchorMapRelPath: '.agentic-graph-workspace/pdf-md/doc-url/anchor-map.json',
            reportRelPath: '.agentic-graph-workspace/pdf-md/doc-url/conversion-report.json',
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.startsWith('/__pdf_workspace/doc/doc-url?')) {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-url',
          meta: { docId: 'doc-url', title: 'NAIS_update.pdf', sourceName: 'NAIS_update.pdf', createdAtMs: 1, updatedAtMs: 2 },
          markdown: '## Page 1\n\nFresh PDF import',
          anchorMap: { docId: 'doc-url', nodes: [], domIdByAnchorId: {} },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const result = await importWorkspaceUrl({
      fs,
      urlRaw: 'https://isomer-user-content.by.gov.sg/39/cb52d9a0-0d6c-484d-96fe-571031b37eb7/NAIS_update.pdf',
      parentPath: '/notes',
    })
    assert.deepEqual(result.createdPaths, ['/notes/NAIS_update/NAIS_update.md'])
    assert.deepEqual(result.removedPaths, ['/notes/NAIS_update.md.md'])
    assert.equal(await fs.readFileText('/notes/NAIS_update.md.md'), null)
    assert.equal(await fs.readFileText('/notes/NAIS_update/NAIS_update.md'), legacyPdfText)
    assert.equal((await fs.listEntries()).some(entry => entry.path.startsWith('/notes/NAIS_update-2')), false)
  } finally {
    globalThis.fetch = originalFetch
  }
}
