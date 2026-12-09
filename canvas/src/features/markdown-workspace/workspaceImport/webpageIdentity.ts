import { extractYamlFrontmatterBlock } from '@/lib/markdown/frontmatter'
import { importContentDigest } from '@/features/workspace-fs/sourceIndex'
import { isRasterImageSource } from '@/lib/ocr/ocrSource'

export type WebpageIdentity = {
  contentSha256: string
  pageSha256: string
}

const LOCAL_RASTER_IDENTITY = /(?:^|\/)assets\/[^/?#]+-([a-f0-9]{64})\.(?:avif|bmp|gif|jpe?g|png|webp)(?:[?#].*)?$/i

const stripGeneratedOcr = (value: string): string =>
  String(value || '').replace(/<!-- agentic-graph:image-ocr:browser:start -->[\s\S]*?<!-- agentic-graph:image-ocr:browser:end -->/g, '')

const decodeImageSource = (value: string): string => {
  const raw = String(value || '').trim()
  try {
    const url = new URL(raw, 'https://local.invalid')
    if (url.pathname === '/__fetch_remote') return url.searchParams.get('url') || raw
  } catch {
    return raw
  }
  return raw
}

const canonicalImageSource = (value: string): string => {
  const raw = decodeImageSource(value)
  const localIdentity = raw.match(LOCAL_RASTER_IDENTITY)?.[1]?.toLowerCase()
  if (localIdentity) return `asset:${localIdentity}`
  if (/^data:/i.test(raw)) return raw
  try {
    const url = new URL(raw, 'https://local.invalid')
    if (/^https?:$/i.test(url.protocol)) return `${url.origin}${url.pathname}${url.search}`
  } catch {
    return raw.replace(/\\/g, '/')
  }
  return raw.replace(/\\/g, '/')
}

export const webpageImageSourceDigest = async (value: string): Promise<string> => {
  const localIdentity = decodeImageSource(value).match(LOCAL_RASTER_IDENTITY)?.[1]?.toLowerCase()
  return localIdentity || importContentDigest(canonicalImageSource(value))
}

export const webpageImageSourceIdentity = async (value: string): Promise<string> =>
  `raster:${await webpageImageSourceDigest(value)}`

const normalizeIdentityText = (value: string): string => String(value || '')
  .replace(/\r\n?/g, '\n')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .trim()

const normalizeContentForIdentity = async (body: string): Promise<string> => {
  let normalized = stripGeneratedOcr(body)
  for (const match of [...normalized.matchAll(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^)]*)?\)/g)]) {
    if (!isRasterImageSource(match[2])) continue
    const identity = await webpageImageSourceIdentity(match[2])
    normalized = normalized.replace(match[0], `![${match[1]}]([[image:${identity}]])`)
  }
  for (const match of [...normalized.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)]) {
    if (!isRasterImageSource(match[1])) continue
    const identity = await webpageImageSourceIdentity(match[1])
    normalized = normalized.replace(match[0], match[0].replace(/(\bsrc\s*=\s*["'])[^"']+(["'])/i, `$1[[image:${identity}]]$2`))
  }
  return normalizeIdentityText(normalized)
}

export async function buildWebpageIdentity(text: string): Promise<WebpageIdentity> {
  const body = extractYamlFrontmatterBlock(text)?.bodyText || text
  const content = await normalizeContentForIdentity(body)
  const contentSha256 = await importContentDigest(content)
  return { contentSha256, pageSha256: contentSha256 }
}

export async function readWebpageIdentity(text: string): Promise<WebpageIdentity> {
  return buildWebpageIdentity(text)
}

export function upsertWebpageIdentity(text: string, identity: WebpageIdentity): string {
  const value = String(text || '')
  const header = extractYamlFrontmatterBlock(value)
  if (!header) return value
  const lines = header.yamlText.split(/\r?\n/).filter(line =>
    !/^kgWebpage(?:Content|Page)Sha256\s*:/.test(line))
  lines.push(`kgWebpageContentSha256: ${identity.contentSha256}`, `kgWebpagePageSha256: ${identity.pageSha256}`)
  return `---\n${lines.join('\n')}\n---${value.slice(header.rawBlock.length)}`
}

export function webpageSourcePageKey(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    parsed.search = ''
    parsed.pathname = parsed.pathname.replace(/\/+$/g, '') || '/'
    parsed.hostname = parsed.hostname.toLowerCase()
    parsed.protocol = parsed.protocol.toLowerCase()
    return parsed.href
  } catch {
    return ''
  }
}

export async function webpageSourcesAreEquivalent(args: {
  urlA: string
  textA: string
  urlB: string
  textB: string
}): Promise<boolean> {
  const key = webpageSourcePageKey(args.urlA)
  if (!key || key !== webpageSourcePageKey(args.urlB)) return false
  const [left, right] = await Promise.all([readWebpageIdentity(args.textA), readWebpageIdentity(args.textB)])
  return left.pageSha256 === right.pageSha256
}
