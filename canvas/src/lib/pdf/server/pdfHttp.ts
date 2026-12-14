import http from 'node:http'
import https from 'node:https'
import { resolveCrawlerTarget } from '../../websites/server/crawlerNetworkPolicy'

export function readNumberFromEnv(key: string, fallback: number): number {
  const raw = String(process.env[key] || '').trim()
  const n = raw ? Number(raw) : NaN
  return Number.isFinite(n) ? Math.floor(n) : fallback
}

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(String(value || '').trim())
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  const ms = Number.isFinite(timeoutMs) ? Math.max(1, Math.floor(timeoutMs)) : 0
  if (!ms) return promise
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise.finally(() => timeoutId != null && clearTimeout(timeoutId)), timeoutPromise])
}

export async function readRequestBodyBytes(args: {
  req: import('http').IncomingMessage
  maxBytes: number
  timeoutMs: number
}): Promise<Buffer> {
  const maxBytes = Number.isFinite(args.maxBytes) ? Math.max(0, Math.floor(args.maxBytes)) : 0
  const timeoutMs = Number.isFinite(args.timeoutMs) ? Math.max(0, Math.floor(args.timeoutMs)) : 0
  return await withTimeout(
    new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0

      const cleanup = () => {
        args.req.off('data', onData)
        args.req.off('end', onEnd)
        args.req.off('error', onError)
        args.req.off('aborted', onAborted)
        args.req.off('close', onClose)
      }

      const fail = (err: unknown) => {
        cleanup()
        reject(err)
      }

      const onError = (err: unknown) => fail(err)
      const onAborted = () => fail(new Error('Request aborted'))
      const onClose = () => fail(new Error('Request closed'))

      const onData = (chunk: Buffer) => {
        size += chunk.length
        if (maxBytes > 0 && size > maxBytes) {
          try {
            args.req.pause()
          } catch {
            void 0
          }
          fail(new Error('Request body too large'))
          return
        }
        chunks.push(chunk)
      }

      const onEnd = () => {
        cleanup()
        resolve(Buffer.concat(chunks))
      }

      args.req.on('data', onData)
      args.req.on('end', onEnd)
      args.req.on('error', onError)
      args.req.on('aborted', onAborted)
      args.req.on('close', onClose)
    }),
    timeoutMs,
    'Request body read timed out',
  )
}

export async function fetchBytesWithLimits(args: {
  url: string
  maxBytes: number
  timeoutMs: number
  headers?: Record<string, string>
}): Promise<{ bytes: Buffer; contentType: string | null; status: number }> {
  const url = String(args.url || '').trim()
  if (!url) throw new Error('Missing url')
  const maxBytes = Number.isFinite(args.maxBytes) ? Math.max(0, Math.floor(args.maxBytes)) : 0
  const timeoutMs = Number.isFinite(args.timeoutMs) ? Math.max(0, Math.floor(args.timeoutMs)) : 0
  const controller = new AbortController()
  const timeoutId = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    let current = new URL(url)
    for (let hop = 0; hop <= 5; hop += 1) {
      const target = await resolveCrawlerTarget(current.toString(), false, controller.signal)
      const response = await new Promise<{
        bytes: Buffer
        contentType: string | null
        location: string | null
        status: number
      }>((resolve, reject) => {
        const request = (target.url.protocol === 'https:' ? https : http).get(
          target.url,
          {
            signal: controller.signal,
            family: target.family,
            lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
            headers: { ...args.headers, 'Accept-Encoding': 'identity' },
          },
          upstream => {
            const status = upstream.statusCode || 0
            const contentType = String(upstream.headers['content-type'] || '').trim() || null
            const location = String(upstream.headers.location || '').trim() || null
            if (status >= 300 && status < 400 && location) {
              upstream.destroy()
              resolve({ bytes: Buffer.alloc(0), contentType, location, status })
              return
            }
            const contentLengthHeader = String(upstream.headers['content-length'] || '').trim()
            const contentLength = contentLengthHeader ? Number(contentLengthHeader) : NaN
            if (maxBytes > 0 && Number.isFinite(contentLength) && contentLength > maxBytes) {
              upstream.destroy()
              reject(new Error('Upstream response too large'))
              return
            }
            const chunks: Buffer[] = []
            let size = 0
            upstream.on('data', (chunk: Buffer) => {
              size += chunk.length
              if (maxBytes > 0 && size > maxBytes) {
                upstream.destroy()
                reject(new Error('Upstream response too large'))
                return
              }
              chunks.push(chunk)
            })
            upstream.on('end', () => resolve({
              bytes: Buffer.concat(chunks), contentType, location: null, status,
            }))
            upstream.on('error', reject)
            upstream.on('aborted', () => reject(new Error('Upstream response aborted')))
          },
        )
        request.on('error', reject)
      })
      if (!response.location) {
        return { bytes: response.bytes, contentType: response.contentType, status: response.status }
      }
      if (hop === 5) throw new Error('Upstream redirect limit exceeded')
      current = new URL(response.location, target.url)
    }
    throw new Error('Upstream redirect limit exceeded')
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}
