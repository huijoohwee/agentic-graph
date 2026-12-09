import { buildCodebaseFilePath, buildWebpageProxyUrl, isHttpUrl } from '@/lib/url'
import { clearWebpageSandboxDocCaches } from './webpageSandboxDoc'
import { clearWebpageSandboxBlobUrlCache } from './webpageSandboxBlobUrlCache'
import { createWebpageTextRequestCache } from './webpageTextRequestCache'
import { WEBPAGE_HTML_PREVIEW_MAX_BYTES, WEBPAGE_HTML_SOURCE_MAX_BYTES, WebpageHtmlPreviewLimitError } from './webpageHtmlPreviewBudget'

export type WebpageIframeMode = 'html' | 'json' | 'text'

export type WebsiteImportMeta = { importId: string; nodeId: string; outputDirRel?: string }

const CACHE_TTL_MS_PROXY = 2 * 60_000
const CACHE_TTL_MS_REPO = 10 * 60_000
const CACHE_TTL_MS_CONVERT = 8 * 60_000
const CACHE_TTL_MS_ARTIFACT = 60 * 60_000
const CACHE_TTL_MS_DEFAULT = 4 * 60_000
const FINAL_URL_CACHE_TTL_MS = 15 * 60_000
const FINAL_URL_CACHE_MAX_ENTRIES = 64
const sourceLimit = (requested: number | undefined, fallback: number): number => {
  if (!Number.isFinite(requested) || Number(requested) <= 0) return fallback
  return Math.min(WEBPAGE_HTML_SOURCE_MAX_BYTES, Math.floor(Number(requested)))
}

const cacheTtlMsForKey = (key: string): number => {
  if (key.startsWith('proxy:')) return CACHE_TTL_MS_PROXY
  if (key.startsWith('repo:')) return CACHE_TTL_MS_REPO
  if (key.startsWith('convert-json-client:')) return CACHE_TTL_MS_CONVERT
  if (key.startsWith('artifact:')) return CACHE_TTL_MS_ARTIFACT
  return CACHE_TTL_MS_DEFAULT
}

const textRequests = createWebpageTextRequestCache(cacheTtlMsForKey)
const fetchCached = textRequests.fetch
const fetchedFinalUrls = new Map<string, { finalUrl: string; at: number }>()

const normalizeTrackedFinalUrl = (value: unknown): string => {
  const raw = String(value || '').trim()
  if (!raw) return ''
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : ''
  } catch {
    return ''
  }
}

const pruneFetchedFinalUrls = (): void => {
  const now = Date.now()
  for (const [key, value] of fetchedFinalUrls) {
    if (!value.finalUrl || now - value.at > FINAL_URL_CACHE_TTL_MS) fetchedFinalUrls.delete(key)
  }
  while (fetchedFinalUrls.size > FINAL_URL_CACHE_MAX_ENTRIES) {
    const oldestKey = fetchedFinalUrls.keys().next().value
    if (oldestKey === undefined) break
    fetchedFinalUrls.delete(oldestKey)
  }
}

const rememberFetchedFinalUrl = (requestedUrl: string, finalUrl: string): void => {
  const requestKey = String(requestedUrl || '').trim()
  const normalizedFinalUrl = normalizeTrackedFinalUrl(finalUrl)
  if (!requestKey || !normalizedFinalUrl) return
  pruneFetchedFinalUrls()
  fetchedFinalUrls.set(requestKey, { finalUrl: normalizedFinalUrl, at: Date.now() })
}

const readResponseFinalUrl = (res: Response): string => {
  const headerUrl = normalizeTrackedFinalUrl(res.headers.get('x-agentic-os-final-url'))
  if (headerUrl) return headerUrl
  return ''
}

export function clearWebpageIframeSrcdocCaches(): void {
  textRequests.clear()
  fetchedFinalUrls.clear()
  clearWebpageSandboxDocCaches()
  clearWebpageSandboxBlobUrlCache()
}
export { buildCodeViewerSrcdoc, buildWebpageHtmlSrcdoc, buildWebpageSandboxHtmlAsync as buildWebpageHtmlSrcdocAsync } from './webpageSandboxDoc'

export function readFetchedWebpageFinalUrl(requestedUrl: string): string {
  pruneFetchedFinalUrls()
  return fetchedFinalUrls.get(String(requestedUrl || '').trim())?.finalUrl || ''
}

const yieldToMain = () => new Promise(resolve => setTimeout(resolve, 0))

const readContentLength = (res: Response): number | null => {
  try {
    const raw = res.headers.get('content-length')
    if (!raw) return null
    const n = Number.parseInt(raw, 10)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

const createHttpStatusError = (status: number): Error & { status: number } =>
  Object.assign(new Error(`HTTP ${status}`), { status })

const fetchBoundedText = async (
  res: Response,
  limit: number,
  onProgress?: (bytes: number, bytesTotal?: number | null) => void,
  htmlPreview = false,
): Promise<string> => {
  const tooLarge = () => htmlPreview
    ? new WebpageHtmlPreviewLimitError()
    : Object.assign(new Error(`Response too large (> ${(limit / 1024 / 1024).toFixed(1)}MB)`), {
        code: 'WEBPAGE_HTML_SOURCE_LIMIT_EXCEEDED',
        maxBytes: limit,
      })
  const bytesTotal = readContentLength(res)
  if (bytesTotal != null && bytesTotal > limit) {
    try { await res.body?.cancel() } catch { /* Preserve the limit error; never retry this body. */ }
    throw tooLarge()
  }
  if (!res.body) {
    const text = await res.text()
    if (new TextEncoder().encode(text).byteLength > limit) throw tooLarge()
    return text
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const parts: string[] = []
  let bytes = 0
  let lastProgressAt = 0
  let lastYieldAtBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        bytes += value.byteLength
        if (bytes > limit) throw tooLarge()
        parts.push(decoder.decode(value, { stream: true }))
        
        const now = Date.now()
        if (onProgress && now - lastProgressAt > 100) {
          onProgress(bytes, bytesTotal)
          lastProgressAt = now
        }
        
        if (bytes - lastYieldAtBytes > 500_000) {
          await yieldToMain()
          lastYieldAtBytes = bytes
        }

      }
    }
  } finally {
    try { await reader.cancel() } catch { void 0 }
    reader.releaseLock()
  }
  parts.push(decoder.decode())
  if (onProgress) onProgress(bytes, bytesTotal)
  return parts.join('')
}

export async function fetchWebpageHtmlViaProxy(args: {
  url: string
  signal: AbortSignal
  onProgress?: (bytes: number, bytesTotal?: number | null) => void
  bypassCache?: boolean
  fetchImpl?: typeof fetch
  htmlPreview?: boolean
  maxBytes?: number
}): Promise<string> {
  const u = String(args.url || '').trim()
  if (!u) return ''
  const limit = args.htmlPreview
    ? WEBPAGE_HTML_PREVIEW_MAX_BYTES
    : sourceLimit(args.maxBytes, 5_000_000)
  const key = `proxy:${u}:preview:${args.htmlPreview === true}:limit:${limit}`
  return fetchCached(
    key,
    async (signal) => {
      const fetchFn = typeof args.fetchImpl === 'function' ? args.fetchImpl : fetch
      const fetchHtmlText = async (requestUrl: string): Promise<string> => {
        const res = await fetchFn(requestUrl, { signal, headers: { Accept: 'text/html,*/*;q=0.9' } })
        if (!res.ok) throw createHttpStatusError(res.status)
        rememberFetchedFinalUrl(u, readResponseFinalUrl(res))
        return await fetchBoundedText(res, limit, args.onProgress, args.htmlPreview)
      }
      try {
        return await fetchHtmlText(buildWebpageProxyUrl(u, 'strip'))
      } catch (error) {
        if ((error as { status?: unknown })?.status !== 413) throw error
        try {
          return await fetchHtmlText(u)
        } catch {
          throw error
        }
      }
    },
    args.signal,
    { bypassCache: args.bypassCache },
  )
}

export async function fetchWebpageHtmlFromRepoFile(args: {
  relPath: string
  signal: AbortSignal
  onProgress?: (bytes: number, bytesTotal?: number | null) => void
  bypassCache?: boolean
  fetchImpl?: typeof fetch
  htmlPreview?: boolean
  maxBytes?: number
}): Promise<string> {
  const rel = String(args.relPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^file:\/\//i, '')
    .replace(/^\.+\//, '')
    .replace(/^\/+/, '')
    .split(/[?#]/)[0]
  if (!rel || rel.includes('..')) return ''
  const limit = args.htmlPreview
    ? WEBPAGE_HTML_PREVIEW_MAX_BYTES
    : sourceLimit(args.maxBytes, 8_000_000)
  const key = `repo:${rel}:preview:${args.htmlPreview === true}:limit:${limit}`
  return fetchCached(
    key,
    async (signal) => {
      const fetchFn = typeof args.fetchImpl === 'function' ? args.fetchImpl : fetch
      const res = await fetchFn(buildCodebaseFilePath(rel), { signal, headers: { Accept: 'text/html,*/*;q=0.9' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await fetchBoundedText(res, limit, args.onProgress, args.htmlPreview)
    },
    args.signal,
    { bypassCache: args.bypassCache },
  )
}

export async function fetchWebpageHtmlAuto(args: {
  url: string
  signal: AbortSignal
  onProgress?: (bytes: number, bytesTotal?: number | null) => void
  bypassCache?: boolean
  fetchImpl?: typeof fetch
  htmlPreview?: boolean
  maxBytes?: number
}): Promise<string> {
  const u = String(args.url || '').trim()
  if (!u) return ''
  if (isHttpUrl(u)) {
    return await fetchWebpageHtmlViaProxy({
      url: u,
      signal: args.signal,
      onProgress: args.onProgress,
      bypassCache: args.bypassCache,
      fetchImpl: args.fetchImpl,
      htmlPreview: args.htmlPreview,
      maxBytes: args.maxBytes,
    })
  }
  return await fetchWebpageHtmlFromRepoFile({
    relPath: u,
    signal: args.signal,
    onProgress: args.onProgress,
    bypassCache: args.bypassCache,
    fetchImpl: args.fetchImpl,
    htmlPreview: args.htmlPreview,
    maxBytes: args.maxBytes,
  })
}

export async function fetchWebpageConversionJsonViaConvert(args: {
  url: string
  includeImages: boolean
  signal: AbortSignal
}): Promise<string> {
  void args.includeImages
  const u = String(args.url || '').trim()
  if (!u) return ''
  const key = `convert-json-client:${u}`
  return fetchCached(
    key,
    async () => {
      let diag = ''
      const isJsdomLike = (() => {
        try {
          const p = (globalThis as unknown as { process?: unknown }).process as { versions?: { node?: unknown } } | undefined
          if (p && p.versions && p.versions.node) return true
        } catch {
          void 0
        }
        try {
          const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : ''
          if (ua && /jsdom/i.test(ua)) return true
        } catch {
          void 0
        }
        return false
      })()
      try {
        if (isJsdomLike) {
          diag = JSON.stringify({ ok: false, error: 'Iframe diagnostics skipped in jsdom' })
        } else {
          const { probeWebpageDomViaHiddenIframe } = await import('./webpageDomExport')
          const probe = await probeWebpageDomViaHiddenIframe({
            url: u,
            mode: 'text',
            timeoutMs: 45_000,
            maxChars: 250_000,
            scrollCrawl: true,
            expandDisclosures: true,
            minWaitAfterLoadMs: 650,
          })
          if (probe.ok !== true) {
            const p = probe as unknown as { stage?: unknown; error?: unknown; attempts?: unknown }
            diag = JSON.stringify({ ok: false, stage: p.stage, error: p.error, attempts: Array.isArray(p.attempts) ? p.attempts : [] })
          } else {
            diag = String(probe.result.diag || '').trim() || JSON.stringify({ ok: false, error: 'Iframe diagnostics empty' })
          }
        }
      } catch {
        diag = JSON.stringify({ ok: false, error: 'Iframe probe failed' })
      }
      const { convertWebpageUrlToMarkdownViaBrowser } = await import('./webpageClientConvert')
      const res = await convertWebpageUrlToMarkdownViaBrowser({ url: u })
      if (res.ok !== true) throw new Error(res.error)
      const payload: Record<string, unknown> = { ok: true, name: 'webpage.md', markdown: res.markdown, title: res.title, source_url: u, images: [] }
      if (diag && String(res.markdown || '').trim().length <= 140) payload.diagnostics = diag
      return JSON.stringify(payload, null, 2)
    },
    args.signal,
    { timeoutMs: 120_000 },
  )
}

export async function fetchWebsiteImportArtifact(args: {
  importId: string
  nodeId: string
  outputDirRel?: string
  kind: 'rawHtml' | 'markdown' | 'conversionJson'
  htmlPreview?: boolean
  signal: AbortSignal
}): Promise<string> {
  const importId = String(args.importId || '').trim()
  const nodeId = String(args.nodeId || '').trim()
  const outputDirRel = String(args.outputDirRel || '').trim()
  const kind = args.kind
  const htmlPreview = kind === 'rawHtml' && args.htmlPreview === true
  if (!importId || !nodeId) return ''
  const key = `artifact:${outputDirRel}:${importId}:${nodeId}:${kind}:preview:${htmlPreview}`
  return fetchCached(
    key,
    async (signal) => {
      const outputDirQuery = outputDirRel ? `outputDirRel=${encodeURIComponent(outputDirRel)}&` : ''
      const res = await fetch(
        `/__website_import/artifact?${outputDirQuery}importId=${encodeURIComponent(importId)}&nodeId=${encodeURIComponent(nodeId)}&kind=${encodeURIComponent(kind)}`,
        { signal, headers: { Accept: '*/*' } },
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await fetchBoundedText(res, htmlPreview ? WEBPAGE_HTML_PREVIEW_MAX_BYTES : 32 * 1024 * 1024, undefined, htmlPreview)
    },
    args.signal,
  )
}
