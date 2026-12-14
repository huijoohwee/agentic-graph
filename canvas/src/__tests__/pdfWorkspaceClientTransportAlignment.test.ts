import {
  __resetPdfWorkspaceImportTransportForTests,
  __setPdfWorkspaceImportTransportForTests,
  fetchPdfWorkspaceDoc,
  importPdfToWorkspace,
  importPdfUrlToWorkspace,
  listPdfWorkspaceDocs,
} from '@/lib/pdf/pdfWorkspaceClient'
import { encodePdfImportFilenameHeader } from '@/lib/pdf/pdfFilenameHeader'

function createPdfFile(name = 'paper.pdf'): File {
  return new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], name, { type: 'application/pdf' })
}

export async function testPdfWorkspaceClientTransportAlignmentPreservesWorkspaceContract() {
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; method: string; contentType: string; fileName: string }> = []
  try {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = (init?.headers || {}) as Record<string, string>
      requests.push({
        url,
        method: String(init?.method || 'GET').toUpperCase(),
        contentType: String(headers['Content-Type'] || ''),
        fileName: String(headers['X-Import-Filename'] || ''),
      })
      if (url === '/__pdf_workspace/docs?outputDirRel=docs%2Fpdf') {
        return new Response(JSON.stringify({ ok: true, index: { version: 1, docs: [{
          docId: 'doc-1', title: 'Paper', sourceName: 'paper.pdf', createdAtMs: 1, updatedAtMs: 2,
        }] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === '/__pdf_workspace/import?outputDirRel=docs%2Fpdf') {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-1',
          name: 'paper.md',
          artifacts: {
            mdRelPath: 'docs/pdf/doc-1/output.md',
            anchorMapRelPath: 'docs/pdf/doc-1/anchor-map.json',
            reportRelPath: 'docs/pdf/doc-1/conversion-report.json',
          },
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === '/__pdf_workspace/doc/doc-1?outputDirRel=docs%2Fpdf') {
        return new Response(JSON.stringify({
          ok: true,
          docId: 'doc-1',
          meta: { docId: 'doc-1', title: 'Paper', sourceName: 'paper.pdf', createdAtMs: 1, updatedAtMs: 2 },
          markdown: '# Paper',
          anchorMap: { docId: 'doc-1', nodes: [], domIdByAnchorId: {} },
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('missing', { status: 404 })
    }) as typeof fetch

    const listed = await listPdfWorkspaceDocs({ outputDirRel: 'docs/pdf' })
    if (!listed.ok || listed.index.docs[0]?.docId !== 'doc-1') {
      throw new Error(`expected listPdfWorkspaceDocs to preserve workspace listing contract, got ${JSON.stringify(listed)}`)
    }

    const imported = await importPdfToWorkspace({
      file: createPdfFile(),
      outputDirRel: 'docs/pdf',
    })
    if (!imported.ok || imported.docId !== 'doc-1' || imported.name !== 'paper.md') {
      throw new Error(`expected importPdfToWorkspace to preserve workspace import contract, got ${JSON.stringify(imported)}`)
    }

    const fetched = await fetchPdfWorkspaceDoc({
      docId: 'doc-1',
      outputDirRel: 'docs/pdf',
    })
    if (!fetched.ok || fetched.markdown !== '# Paper' || fetched.meta?.title !== 'Paper') {
      throw new Error(`expected fetchPdfWorkspaceDoc to preserve workspace doc contract, got ${JSON.stringify(fetched)}`)
    }

    const summary = requests.map(request => `${request.method} ${request.url}`).join('\n')
    if (!summary.includes('GET /__pdf_workspace/docs?outputDirRel=docs%2Fpdf')) {
      throw new Error(`expected workspace docs request, got:\n${summary}`)
    }
    if (!summary.includes('POST /__pdf_workspace/import?outputDirRel=docs%2Fpdf')) {
      throw new Error(`expected workspace import request, got:\n${summary}`)
    }
    if (!summary.includes('GET /__pdf_workspace/doc/doc-1?outputDirRel=docs%2Fpdf')) {
      throw new Error(`expected workspace doc request, got:\n${summary}`)
    }
    const importRequest = requests.find(request => request.method === 'POST')
    if (!importRequest || importRequest.contentType !== 'application/pdf' || importRequest.fileName !== 'paper.pdf') {
      throw new Error(`expected PDF import request headers, got ${JSON.stringify(importRequest)}`)
    }
  } finally {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = originalFetch
  }
}

export async function testPdfWorkspaceClientPrefersInjectedWorkspaceTransport() {
  const originalFetch = globalThis.fetch
  const calls: string[] = []
  try {
    __setPdfWorkspaceImportTransportForTests({
      listWorkspaceDocuments: async () => {
        calls.push('list')
        return { ok: true, index: { version: 1, docs: [{ docId: 'transport-doc', title: 'Transport',
          sourceName: 'transport.pdf', createdAtMs: 1, updatedAtMs: 2 }] } }
      },
      importWorkspaceBinary: async () => {
        calls.push('import')
        return {
          ok: true,
          docId: 'transport-doc',
          name: 'transport.md',
          artifacts: {
            mdRelPath: 'transport.md',
            anchorMapRelPath: 'transport.json',
            reportRelPath: 'transport.report.json',
          },
        }
      },
      fetchWorkspaceDocument: async () => {
        calls.push('fetch')
        return {
          ok: true,
          docId: 'transport-doc',
          meta: { docId: 'transport-doc', title: 'Transport', sourceName: 'transport.pdf', createdAtMs: 1, updatedAtMs: 2 },
          markdown: '# Transport',
          anchorMap: { docId: 'transport-doc', nodes: [], domIdByAnchorId: {} },
        }
      },
    })
    globalThis.fetch = (async () => {
      throw new Error('fallback fetch should not run when injected transport is available')
    }) as typeof fetch

    const listed = await listPdfWorkspaceDocs({ outputDirRel: 'docs/pdf' })
    const imported = await importPdfToWorkspace({ file: createPdfFile(), outputDirRel: 'docs/pdf' })
    const fetched = await fetchPdfWorkspaceDoc({ docId: 'transport-doc', outputDirRel: 'docs/pdf' })

    if (!listed.ok || listed.index.docs[0]?.docId !== 'transport-doc') {
      throw new Error(`expected injected list transport to win, got ${JSON.stringify(listed)}`)
    }
    if (!imported.ok || imported.name !== 'transport.md') {
      throw new Error(`expected injected import transport to win, got ${JSON.stringify(imported)}`)
    }
    if (!fetched.ok || fetched.markdown !== '# Transport') {
      throw new Error(`expected injected fetch transport to win, got ${JSON.stringify(fetched)}`)
    }
    if (calls.join(',') !== 'list,import,fetch') {
      throw new Error(`expected injected transport call order list,import,fetch; got ${calls.join(',')}`)
    }
  } finally {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = originalFetch
  }
}

export async function testPdfWorkspaceClientEncodesUnicodeFilenameHeader() {
  const originalFetch = globalThis.fetch
  let importRequest: { fileName: string; contentType: string } | null = null
  try {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>
      importRequest = {
        fileName: String(headers['X-Import-Filename'] || ''),
        contentType: String(headers['Content-Type'] || ''),
      }
      return new Response(JSON.stringify({
        ok: true,
        docId: 'doc-unicode',
        name: 'unicode.md',
        artifacts: {
          mdRelPath: 'docs/pdf/doc-unicode/output.md',
          anchorMapRelPath: 'docs/pdf/doc-unicode/anchor-map.json',
          reportRelPath: 'docs/pdf/doc-unicode/conversion-report.json',
        },
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const file = createPdfFile('Dola Work × Lark 案例演示｜中英全文.pdf')
    const imported = await importPdfToWorkspace({ file, outputDirRel: 'docs/pdf' })
    if (!imported.ok || imported.docId !== 'doc-unicode') {
      throw new Error(`expected unicode import to succeed, got ${JSON.stringify(imported)}`)
    }
    if (!importRequest) {
      throw new Error('expected unicode import request to be captured')
    }
    if (importRequest.contentType !== 'application/pdf') {
      throw new Error(`expected application/pdf content type, got ${JSON.stringify(importRequest)}`)
    }
    const expected = encodePdfImportFilenameHeader(file.name)
    if (importRequest.fileName !== expected) {
      throw new Error(`expected encoded unicode filename header ${JSON.stringify(expected)}, got ${JSON.stringify(importRequest.fileName)}`)
    }
    if (importRequest.fileName.includes('案例演示')) {
      throw new Error(`expected header to avoid raw non latin characters, got ${JSON.stringify(importRequest.fileName)}`)
    }
  } finally {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = originalFetch
  }
}

export async function testPdfWorkspaceClientImportsPdfUrlThroughWorkspaceContract() {
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; method: string; fileName: string }> = []
  try {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = (init?.headers || {}) as Record<string, string>
      requests.push({
        url,
        method: String(init?.method || 'GET').toUpperCase(),
        fileName: String(headers['X-Import-Filename'] || ''),
      })
      return new Response(JSON.stringify({
        ok: true,
        docId: 'doc-url',
        name: 'remote-paper.md',
        artifacts: {
          mdRelPath: 'docs/pdf/doc-url/output.md',
          anchorMapRelPath: 'docs/pdf/doc-url/anchor-map.json',
          reportRelPath: 'docs/pdf/doc-url/conversion-report.json',
        },
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const imported = await importPdfUrlToWorkspace({
      url: 'https://example.com/files/remote-paper.pdf?download=1',
      outputDirRel: 'docs/pdf',
      nameHint: 'remote-paper.pdf',
    })
    if (!imported.ok || imported.docId !== 'doc-url') {
      throw new Error(`expected URL import to succeed, got ${JSON.stringify(imported)}`)
    }
    const request = requests[0]
    if (!request || request.method !== 'POST') {
      throw new Error(`expected POST request for PDF URL import, got ${JSON.stringify(requests)}`)
    }
    if (!request.url.includes('/__pdf_workspace/import?outputDirRel=docs%2Fpdf&url=')) {
      throw new Error(`expected workspace URL import contract, got ${request.url}`)
    }
    if (request.fileName !== encodePdfImportFilenameHeader('remote-paper.pdf')) {
      throw new Error(`expected encoded URL import filename header, got ${JSON.stringify(request.fileName)}`)
    }
  } finally {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = originalFetch
  }
}

export async function testPdfWorkspaceClientRejectsSuccessBodiesForHttpErrors() {
  const originalFetch = globalThis.fetch
  try {
    __setPdfWorkspaceImportTransportForTests({})
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, docId: 'unexpected' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch

    const results = await Promise.all([
      listPdfWorkspaceDocs(),
      importPdfToWorkspace({ file: createPdfFile() }),
      importPdfUrlToWorkspace({ url: 'https://example.com/paper.pdf' }),
      fetchPdfWorkspaceDoc({ docId: 'doc-1' }),
    ])
    for (const result of results) {
      if (!('error' in result) || result.error !== 'HTTP 503') {
        throw new Error(`expected HTTP failure to override a success body, got ${JSON.stringify(result)}`)
      }
    }
  } finally {
    __resetPdfWorkspaceImportTransportForTests()
    globalThis.fetch = originalFetch
  }
}
