import {
  buildPdfWorkspaceMarkdownText,
  importPdfWorkspaceMarkdown,
} from '@/lib/pdf/pdfWorkspaceImportedMarkdown'

function createPdfFile(name = 'evidence.pdf'): File {
  return new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], name, { type: 'application/pdf' })
}

export async function testImportPdfWorkspaceMarkdownBuildsSharedWorkspaceText() {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; contentType: string }> = []
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = String(init?.method || 'GET').toUpperCase()
      const contentType = String((init?.headers as Record<string, string> | undefined)?.['Content-Type'] || '')
      calls.push({ url, method, contentType })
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
          markdown: '# Converted\n\n![asset](/__pdf_workspace/assets/doc-123/page-0001-img3.png)\n\n![inline](data:image/png;base64,AAAA)\n\nBody text',
          anchorMap: {},
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ ok: false, error: 'unexpected request' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const imported = await importPdfWorkspaceMarkdown({
      file: createPdfFile(),
      outputDirRel: '.agentic-graph-workspace',
    })

    if (imported.name !== 'evidence.md') {
      throw new Error(`expected markdown filename, got ${JSON.stringify(imported.name)}`)
    }
    if (!imported.text.includes('kgPdfWorkspaceDocId: "doc-123"')) {
      throw new Error('expected workspace docId frontmatter in imported text')
    }
    if (!imported.text.includes('kgPdfWorkspaceOutputDirRel: ".agentic-graph-workspace"')) {
      throw new Error('expected workspace output dir frontmatter in imported text')
    }
    if (!imported.text.includes('Page images are available in Source Files under `evidence/assets`.')) {
      throw new Error('expected shared helper to point users to the projected PDF asset folder')
    }
    if (!imported.text.includes('Embedded base64 image data omitted for editor readability.')) {
      throw new Error('expected shared helper to add embedded image notice')
    }
    if (imported.text.includes('data:image/png;base64,AAAA')) {
      throw new Error('expected base64 image payload to be stripped from imported text')
    }
    if (!imported.text.includes('data:image/omitted;base64,')) {
      throw new Error('expected stripped data URI placeholder in imported text')
    }
    const requestSummary = calls.map(call => `${call.method} ${call.url}`).join('\n')
    if (!requestSummary.includes('POST /__pdf_workspace/import?outputDirRel=')) {
      throw new Error(`expected workspace import POST, got:\n${requestSummary}`)
    }
    if (!requestSummary.includes('GET /__pdf_workspace/doc/doc-123?outputDirRel=')) {
      throw new Error(`expected workspace doc GET, got:\n${requestSummary}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testBuildPdfWorkspaceMarkdownTextUsesSharedWorkspaceSemantics() {
  const built = buildPdfWorkspaceMarkdownText({
    docId: 'doc-456',
    outputDirRel: '.agentic-graph-workspace/pdf-md',
    markdown: '# Converted\n\n![asset](/__pdf_workspace/assets/doc-456/page-0001-img3.png)\n\n![inline](data:image/png;base64,BBBB)\n\nBody text',
    documentName: 'evidence.md',
  })
  if (!built.text.includes('kgPdfWorkspaceDocId: "doc-456"')) {
    throw new Error('expected shared workspace builder to include docId frontmatter')
  }
  if (!built.text.includes('kgPdfWorkspaceOutputDirRel: ".agentic-graph-workspace/pdf-md"')) {
    throw new Error('expected shared workspace builder to include output dir frontmatter')
  }
  if (!built.text.includes('Page images are available in Source Files under `evidence/assets`.')) {
    throw new Error('expected shared workspace builder to expose the PDF asset folder location')
  }
  if (!built.strippedEmbeddedBase64Images) {
    throw new Error('expected shared workspace builder to report stripped embedded image payloads')
  }
  if (built.text.includes('data:image/png;base64,BBBB')) {
    throw new Error('expected shared workspace builder to strip embedded base64 image payloads')
  }
  if (!built.text.includes('data:image/omitted;base64,')) {
    throw new Error('expected shared workspace builder to leave a stable stripped placeholder')
  }
}
