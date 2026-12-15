import type { IncomingMessage, ServerResponse } from 'node:http'
import { NativeWebsiteCrawler } from './nativeWebsiteCrawler'
import { isCrawlableInternalUrl, isWithinCrawlHostScope, normalizeUrl, urlToTreePath } from './websiteImportCore'
import { collectSitemapUrls, indexInternalUrls, WEBSITE_DISCOVERY_LIMIT } from './websiteImportServerHelpers'
import { WebsiteDiscoveryCache, newDiscoveryMetrics } from './websiteDiscoveryCache'

export const WEBSITE_SELECTION_LIMIT = 500
const WEBSITE_DISCOVERY_INDEX_TIMEOUT_MS = 8_000
const discoveryCache = new WebsiteDiscoveryCache()
let discoveryActive = false

export function validateSelectedWebsiteUrls(rootUrl: string, value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || !value.length || value.length > WEBSITE_SELECTION_LIMIT) {
    throw new Error(`Select between 1 and ${WEBSITE_SELECTION_LIMIT} pages`)
  }
  const selected = new Set<string>()
  for (const raw of value) {
    const url = typeof raw === 'string' && raw.length <= 4096 ? normalizeUrl(raw) : null
    if (!url || new URL(url).username || new URL(url).password || !isWithinCrawlHostScope(url, rootUrl) || !isCrawlableInternalUrl(url, rootUrl)) {
      throw new Error('Selected pages must belong to the source website scope')
    }
    selected.add(url)
  }
  return [...selected]
}

export async function readWebsiteImportRequest(req: IncomingMessage): Promise<{ url?: unknown; rootUrl?: unknown; options?: unknown }> {
  const origin = req.headers.origin
  if (origin && new URL(origin).host !== req.headers.host) throw new Error('Cross-origin website import request rejected')
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > 256 * 1024) throw new Error('Website import request is too large')
    chunks.push(bytes)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid website import request')
  return value
}

export async function handleWebsiteDiscovery(req: IncomingMessage, res: ServerResponse, budgetMs = 30_000): Promise<void> {
  let crawler: NativeWebsiteCrawler | undefined
  let abort: (() => void) | undefined
  const controller = new AbortController()
  const started = performance.now()
  const metrics = newDiscoveryMetrics()
  let admitted = false
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    const body = await readWebsiteImportRequest(req)
    const rootUrl = typeof body.rootUrl === 'string' ? normalizeUrl(body.rootUrl) : null
    const url = typeof body.url === 'string' ? normalizeUrl(body.url) : null
    if (!rootUrl || !url) throw new Error('A public HTTP(S) source URL is required')
    validateSelectedWebsiteUrls(rootUrl, [url])
    if (discoveryActive) { res.statusCode = 429; res.setHeader('Retry-After', '1'); throw new Error('Website discovery is busy; retry shortly') }
    discoveryActive = true; admitted = true
    const stop = (reason: Error) => { controller.abort(reason); void crawler?.close() }
    const timeoutMs = Math.max(1, Math.min(30_000, budgetMs))
    deadline = setTimeout(() => stop(new Error(`Website discovery exceeded its ${timeoutMs}ms deadline`)), timeoutMs)
    abort = () => { if (!res.writableEnded) stop(new Error('Website discovery cancelled')) }
    res.once('close', abort)
    // Discovery never serializes the HTML, converts text, downloads assets, or writes files.
    const cached = discoveryCache.getRendered(url)
    if (cached) { metrics.cacheHits += 1; metrics.renderedCacheAgeMs = cached.ageMs }
    const sitemap = await collectSitemapUrls(rootUrl, new URL('/sitemap.xml', rootUrl).toString(), {
      discover: true, timeoutMs: 4_000, maxBytes: 4 * 1024 * 1024, maxSitemaps: 24,
      maxUrls: WEBSITE_DISCOVERY_LIMIT, signal: controller.signal,
      readText: (target, options) => discoveryCache.read(target, options, metrics),
    })
    const sitemapFailed = 'error' in sitemap
    const sitemapUrls = 'urls' in sitemap ? sitemap.urls : []
    const sitemapLimited = 'limited' in sitemap ? sitemap.limited : true
    const sitemapFailure = 'error' in sitemap ? sitemap.error : ''
    controller.signal.throwIfAborted()
    let capture = cached?.capture
    let captureFailure: unknown
    if (!capture && (sitemapFailed || sitemapUrls.length === 0)) {
      try {
        crawler = new NativeWebsiteCrawler({ concurrency: 1, proxyRotation: false, downloadAssets: false,
          maxDownloads: 0, maxDownloadBytes: 0, navigationTimeoutMs: 15_000 })
        metrics.browserLaunches += 1
        capture = await crawler.capture({ url, nodeDirAbs: '', sequence: 0, discoveryOnly: true,
          signal: controller.signal, onTransferBytes: bytes => { metrics.browserTransferBytes += bytes } })
      } catch (error) {
        captureFailure = error
      }
    }
    try { await crawler?.close() } catch (error) { captureFailure ??= error }
    crawler = undefined
    controller.signal.throwIfAborted()
    if (capture) validateSelectedWebsiteUrls(rootUrl, [capture.finalUrl])
    if (!capture && sitemapFailed) {
      const message = captureFailure instanceof Error ? captureFailure.message : ''
      throw new Error(message || sitemapFailure)
    }
    if (!capture && sitemapUrls.length === 0) {
      const message = captureFailure instanceof Error ? captureFailure.message : ''
      throw new Error(message || 'No website page or sitemap URLs were found')
    }
    if (capture && !cached) discoveryCache.setRendered(url, capture)
    const seedUrls = [
      ...(capture ? [capture.finalUrl, ...capture.links] : url !== rootUrl ? [url] : []),
      ...sitemapUrls,
    ]
    const indexed = await indexInternalUrls({
      rootUrl, seedUrls, maxPages: WEBSITE_DISCOVERY_LIMIT, timeoutMs: 4_000,
      maxBytes: 4 * 1024 * 1024, maxTotalBytes: 8 * 1024 * 1024,
      signal: controller.signal, budgetMs: WEBSITE_DISCOVERY_INDEX_TIMEOUT_MS,
      readText: (target, options) => discoveryCache.read(target, options, metrics),
    })
    // Only an observed redirect retires the requested spelling.
    const pages = indexed.urls.filter(link => !capture || link !== url || url === capture.finalUrl).map(pageUrl => ({
      url: pageUrl,
      path: urlToTreePath(pageUrl),
      ...(capture && pageUrl === capture.finalUrl ? { title: capture.title } : {}),
    }))
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    metrics.elapsedMs = Math.round(performance.now() - started)
    res.end(JSON.stringify({
      ok: true,
      rootUrl,
      pages,
      limited: capture?.linksLimited === true || sitemapFailed || sitemapLimited || indexed.limited,
      limit: WEBSITE_DISCOVERY_LIMIT,
      metrics,
    }))
  } catch (error) {
    clearTimeout(deadline)
    await crawler?.close()
    if (admitted) { discoveryActive = false; admitted = false }
    if (!res.destroyed) {
      if (res.statusCode !== 429) res.statusCode = controller.signal.aborted ? 504 : 400
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ ok: false, error: String((controller.signal.reason || error as Error).message || error) }))
    }
  } finally {
    controller.abort()
    clearTimeout(deadline)
    if (abort) res.off('close', abort)
    await crawler?.close()
    if (admitted) discoveryActive = false
  }
}
