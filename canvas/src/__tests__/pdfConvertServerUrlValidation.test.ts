import assert from 'node:assert/strict'
import { convertPdfToMarkdown } from '@/lib/pdf/server/pdfConvertServer'

export async function testConvertPdfToMarkdownRejectsHtmlErrorResponsesForPdfUrls() {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response('<!DOCTYPE html><html><body>Forbidden</body></html>', {
      status: 403,
      headers: { 'Content-Type': 'text/html' },
    })) as typeof fetch
    const result = await convertPdfToMarkdown({
      url: 'https://example.com/blocked.pdf',
    })
    assert.deepEqual(result, {
      ok: false,
      error: 'Upstream fetch failed (403); received a non-PDF response (text/html)',
    })
  } finally {
    globalThis.fetch = originalFetch
  }
}

export async function testConvertPdfToMarkdownRejectsSuccessResponsesWithoutPdfMagicBytes() {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response('<!DOCTYPE html><html><body>Login shell</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    })) as typeof fetch
    const result = await convertPdfToMarkdown({
      url: 'https://example.com/login-shell.pdf',
    })
    assert.deepEqual(result, {
      ok: false,
      error: 'Upstream URL did not return a PDF (text/html)',
    })
  } finally {
    globalThis.fetch = originalFetch
  }
}
