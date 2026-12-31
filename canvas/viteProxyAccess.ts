import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import type { CommonServerOptions, Connect, Plugin } from 'vite'
import { resolveCrawlerTarget } from './src/lib/websites/server/crawlerNetworkPolicy'

// The dev server runs on this computer, so any website open in the browser can send it requests.
// These checks keep its routes from giving such a website anything that is not already public.

/** A page other than this app sent the request. Programs outside a browser send neither header. */
const isFromAnotherPage = ({ headers }: IncomingMessage): boolean => {
  const site = headers['sec-fetch-site']
  if (typeof site === 'string') return site !== 'same-origin' && site !== 'none'
  const { origin, host } = headers
  return typeof origin === 'string' && origin !== `http://${host}` && origin !== `https://${host}`
}

/** Fetches an address for a proxy route. Another page reaches public addresses only, also after a redirect. */
export async function fetchForProxy(req: IncomingMessage, url: string, init: RequestInit & { signal: AbortSignal }): Promise<Response> {
  const publicOnly = isFromAnotherPage(req)
  if (publicOnly) await resolveCrawlerTarget(url, false, init.signal)
  const response = await fetch(url, { ...init, redirect: 'follow' })
  if (publicOnly && response.redirected) {
    try {
      await resolveCrawlerTarget(response.url, false, init.signal)
    } catch (error) {
      void response.body?.cancel()
      throw error
    }
  }
  return response
}

/** A proxied page counts as this app only when the app loads it. Otherwise its scripts could use the app's file routes. */
export function isolateProxiedPage(req: IncomingMessage, res: ServerResponse): void {
  if (req.headers['sec-fetch-site'] !== 'same-origin') res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-presentation')
}

const isKnownHost = (header: string | undefined, { host, allowedHosts }: CommonServerOptions): boolean => {
  if (allowedHosts === true) return true
  const name = String(header ?? '').trim().replace(/:\d+$/, '')
  return isIP(name.replace(/^\[|\]$/g, '')) !== 0 || name === 'localhost' || name.endsWith('.localhost') || (name !== '' && name === host)
    || (allowedHosts ?? []).some(allowed => allowed === name || (allowed.startsWith('.') && (allowed.slice(1) === name || name.endsWith(allowed))))
}

const refuseUnknownHosts = (options: CommonServerOptions): Connect.NextHandleFunction => (req, res, next) => {
  if (isKnownHost(req.headers.host, options)) return next()
  res.statusCode = 403
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.end('This host name is not allowed. Add it to server.allowedHosts in canvas/vite.config.ts to use it.')
}

// The other routes under /__ and /agentic-os/ read and write files, start jobs or use the server's API keys,
// so only this app may call them. Open to other pages: the proxy routes above, and the MCP bridges, which
// apply their own same-site rule.
const DEV_ROUTE = /^\/(__|agentic-os\/)/i
const OPEN_TO_OTHER_PAGES = /^\/(__fetch_remote|__webpage_proxy|__webpage_asset_proxy|__webpage_asset_path|__agentic_graph_mcp_[a-z_]+|__agentic_graph_external_mcp)(?![\w-])/
// A sandboxed preview may still display a stored file: a page cannot read back what it shows this way.
const STORED_FILE_ROUTE = /^\/(__codebase_asset|__pdf_assets|__video_download_file)(?![\w-])/
const DISPLAY_ONLY = new Set(['image', 'video', 'audio', 'track', 'font', 'style'])

const refuseOtherPages: Connect.NextHandleFunction = (req, res, next) => {
  const route = req.url ?? ''
  if (!DEV_ROUTE.test(route) || OPEN_TO_OTHER_PAGES.test(route) || !isFromAnotherPage(req)) return next()
  const displays = (req.method === 'GET' || req.method === 'HEAD') && DISPLAY_ONLY.has(String(req.headers['sec-fetch-dest']))
  if (displays && STORED_FILE_ROUTE.test(route)) return next()
  res.statusCode = 403
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.end('Only this app may use this route of the dev server.')
}

/**
 * Both rules run before every plugin route. Vite refuses unknown host names too, but only after those routes
 * have answered.
 */
export const knownHostDevPlugin: Plugin = {
  name: 'agentic-graph-known-host-dev',
  configureServer: { order: 'pre', handler: server => { server.middlewares.use(refuseUnknownHosts(server.config.server)).use(refuseOtherPages) } },
  configurePreviewServer: { order: 'pre', handler: server => { server.middlewares.use(refuseUnknownHosts(server.config.preview)).use(refuseOtherPages) } },
}
