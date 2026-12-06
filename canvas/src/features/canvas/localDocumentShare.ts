import { deflateSync, inflateSync } from 'fflate'

const SHARE_FRAGMENT_PREFIX = '#kgShare='
const COMPRESSED_TOKEN_PREFIX = 'z1.'
const SHARE_PAYLOAD_VERSION = 1
const UNCOMPRESSED_MARKDOWN_THRESHOLD_BYTES = 4_096
export const LOCAL_DOCUMENT_SHARE_MAX_MARKDOWN_BYTES = 32_768
export const LOCAL_DOCUMENT_SHARE_MAX_URL_CHARS = 16_384
const MAX_DECOMPRESSED_SHARE_BYTES = LOCAL_DOCUMENT_SHARE_MAX_MARKDOWN_BYTES + 4_096

export type LocalDocumentShare = Readonly<{ title: string; markdown: string }>
export type ParsedLocalDocumentShare =
  | Readonly<{ status: 'shared'; document: LocalDocumentShare }>
  | Readonly<{ status: 'invalid' }>

const encodeBase64Url = (bytes: Uint8Array): string => {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '')
}

const decodeBase64Url = (value: string): Uint8Array => {
  if (!value || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error('Invalid share data')
  const base64 = value.replace(/-/gu, '+').replace(/_/gu, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

const validDocument = (value: unknown): LocalDocumentShare | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (row.version !== SHARE_PAYLOAD_VERSION || typeof row.title !== 'string' || typeof row.markdown !== 'string') return null
  const title = row.title.trim()
  if (!title || title.length > 160 || [...title].some(character => {
    const code = character.charCodeAt(0)
    return code < 32 || code === 127
  })) return null
  if (!row.markdown.trim() || new TextEncoder().encode(row.markdown).byteLength > LOCAL_DOCUMENT_SHARE_MAX_MARKDOWN_BYTES) return null
  return Object.freeze({ title, markdown: row.markdown })
}

export function isLocalDocumentShareFragment(hash: string): boolean {
  return String(hash || '').startsWith(SHARE_FRAGMENT_PREFIX)
}

export function buildLocalDocumentShareUrl(args: {
  title: string
  markdown: string
  baseUrl: string
}): string | null {
  const document = validDocument({ version: SHARE_PAYLOAD_VERSION, title: args.title, markdown: args.markdown })
  if (!document) return null
  try {
    const rawJsonBytes = new TextEncoder().encode(JSON.stringify({
      version: SHARE_PAYLOAD_VERSION,
      title: document.title,
      markdown: document.markdown,
    }))
    const markdownBytes = new TextEncoder().encode(document.markdown).byteLength
    const payload = markdownBytes <= UNCOMPRESSED_MARKDOWN_THRESHOLD_BYTES
      ? encodeBase64Url(rawJsonBytes)
      : `${COMPRESSED_TOKEN_PREFIX}${encodeBase64Url(deflateSync(rawJsonBytes, { level: 6 }))}`
    const url = new URL(args.baseUrl)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    url.search = ''
    url.hash = `kgShare=${payload}`
    return url.href.length <= LOCAL_DOCUMENT_SHARE_MAX_URL_CHARS ? url.href : null
  } catch {
    return null
  }
}

export function parseLocalDocumentShareHash(hash: string): ParsedLocalDocumentShare | null {
  const value = String(hash || '')
  if (!isLocalDocumentShareFragment(value)) return null
  const token = value.slice(SHARE_FRAGMENT_PREFIX.length)
  if (!token || token.length > LOCAL_DOCUMENT_SHARE_MAX_URL_CHARS) return { status: 'invalid' }
  try {
    let payloadBytes: Uint8Array
    if (token.startsWith(COMPRESSED_TOKEN_PREFIX)) {
      const compressedBytes = decodeBase64Url(token.slice(COMPRESSED_TOKEN_PREFIX.length))
      payloadBytes = inflateSync(compressedBytes, { out: new Uint8Array(MAX_DECOMPRESSED_SHARE_BYTES) })
      if (payloadBytes.byteLength > MAX_DECOMPRESSED_SHARE_BYTES) return { status: 'invalid' }
    } else {
      payloadBytes = decodeBase64Url(token)
    }
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes)
    const document = validDocument(JSON.parse(decoded))
    return document ? { status: 'shared', document } : { status: 'invalid' }
  } catch {
    return { status: 'invalid' }
  }
}
