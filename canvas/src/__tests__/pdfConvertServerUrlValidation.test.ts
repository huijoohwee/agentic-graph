import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import type { ClientRequest, IncomingMessage } from 'node:http'
import type { RequestOptions } from 'node:https'
import { PassThrough } from 'node:stream'
import { convertPdfToMarkdown } from '@/lib/pdf/server/pdfConvertServer'
import { fetchBytesWithLimits } from '@/lib/pdf/server/pdfHttp'

function mockHttpsResponse(args: { status: number; headers?: Record<string, string>; body?: string }) {
  const originalGet = https.get
  let calls = 0
  let responseBodyWasRead = false
  https.get = ((url: string | URL, options: RequestOptions, callback?: (response: IncomingMessage) => void) => {
    void url
    void options
    calls += 1
    const request = new EventEmitter() as unknown as ClientRequest
    queueMicrotask(() => {
      const responseStream = new PassThrough()
      responseStream.on('data', () => { responseBodyWasRead = true })
      const response = responseStream as unknown as IncomingMessage
      response.statusCode = args.status
      response.headers = { ...args.headers }
      callback?.(response)
      if (!responseStream.destroyed) responseStream.end(args.body || '')
    })
    return request
  }) as typeof https.get
  return {
    calls: () => calls,
    responseBodyWasRead: () => responseBodyWasRead,
    restore: () => { https.get = originalGet },
  }
}

export async function testConvertPdfToMarkdownRejectsHtmlErrorResponsesForPdfUrls() {
  const transport = mockHttpsResponse({
    status: 403,
    headers: { 'content-type': 'text/html' },
    body: '<!DOCTYPE html><html><body>Forbidden</body></html>',
  })
  try {
    const result = await convertPdfToMarkdown({ url: 'https://93.184.216.34/blocked.pdf' })
    assert.deepEqual(result, {
      ok: false,
      error: 'Upstream fetch failed (403); received a non-PDF response (text/html)',
    })
  } finally {
    transport.restore()
  }
}

export async function testConvertPdfToMarkdownRejectsSuccessResponsesWithoutPdfMagicBytes() {
  const transport = mockHttpsResponse({
    status: 200,
    headers: { 'content-type': 'text/html' },
    body: '<!DOCTYPE html><html><body>Login shell</body></html>',
  })
  try {
    const result = await convertPdfToMarkdown({ url: 'https://93.184.216.34/login-shell.pdf' })
    assert.deepEqual(result, {
      ok: false,
      error: 'Upstream URL did not return a PDF (text/html)',
    })
  } finally {
    transport.restore()
  }
}

export async function testConvertPdfToMarkdownRejectsLoopbackPdfUrlsBeforeConnecting() {
  const result = await convertPdfToMarkdown({ url: 'http://127.0.0.1/private.pdf' })
  assert.deepEqual(result, { ok: false, error: 'Crawler target is not a public HTTP(S) URL' })
}

export async function testConvertPdfToMarkdownRejectsRedirectsToPrivateAddresses() {
  const transport = mockHttpsResponse({
    status: 302,
    headers: { location: 'http://127.0.0.1/private.pdf' },
    body: 'redirect response body',
  })
  try {
    const result = await convertPdfToMarkdown({ url: 'https://93.184.216.34/redirect.pdf' })
    assert.deepEqual(result, { ok: false, error: 'Crawler target is not a public HTTP(S) URL' })
    assert.equal(transport.calls(), 1, 'private redirect target must be rejected before a second request')
    assert.equal(transport.responseBodyWasRead(), false, 'redirect response body must not be drained')
  } finally {
    transport.restore()
  }
}

export async function testFetchBytesWithLimitsEnforcesStreamByteCapWithoutContentLength() {
  const transport = mockHttpsResponse({
    status: 200,
    headers: { 'content-type': 'application/pdf' },
    body: 'x'.repeat(2048),
  })
  try {
    await assert.rejects(
      fetchBytesWithLimits({ url: 'https://93.184.216.34/large.pdf', maxBytes: 1024, timeoutMs: 5_000 }),
      /Upstream response too large/,
    )
    assert.equal(transport.responseBodyWasRead(), true, 'streaming byte cap must inspect body data')
  } finally {
    transport.restore()
  }
}
