import { readBoundedJson } from './travelAgency/boundedJson'

export type Network = `${string}:${string}`

export interface ResourceInfo {
  url: string
  description?: string
  mimeType?: string
  serviceName?: string
  tags?: string[]
  iconUrl?: string
}

export type PaymentRequirements = {
  scheme: string
  network: Network
  asset: string
  amount: string
  payTo: string
  maxTimeoutSeconds: number
  extra: Record<string, unknown>
}

export type PaymentRequired = {
  x402Version: number
  error?: string
  resource: ResourceInfo
  accepts: PaymentRequirements[]
  extensions?: Record<string, unknown>
}

export type PaymentPayload = {
  x402Version: number
  resource?: ResourceInfo
  accepted: PaymentRequirements
  payload: Record<string, unknown>
  extensions?: Record<string, unknown>
}

export type VerifyResponse = {
  isValid: boolean
  invalidReason?: string
  invalidMessage?: string
  payer?: string
  extensions?: Record<string, unknown>
  extra?: Record<string, unknown>
}

export type SettleResponse = {
  success: boolean
  errorReason?: string
  errorMessage?: string
  payer?: string
  transaction: string
  network: Network
  amount?: string
  extensions?: Record<string, unknown>
  extra?: Record<string, unknown>
}

export type SupportedKind = {
  x402Version: number
  scheme: string
  network: Network
  extra?: Record<string, unknown>
}

export type SupportedResponse = {
  kinds: SupportedKind[]
  extensions: string[]
  signers: Record<string, string[]>
}

export type SchemaParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: string }

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

export const PAYMENT_SIGNATURE_HEADER_CHARS = 32 * 1024
export const JSON_MAX_DEPTH = 32
export const JSON_MAX_NODES = 2_048
export const MAX_HTTP_RESPONSE_BYTES = 480_000

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const CAIP2_NETWORK_PATTERN = /^[a-z0-9-]{2,32}:[a-zA-Z0-9._-]{1,64}$/
const CANONICAL_UINT_PATTERN = /^(?:0|[1-9][0-9]{0,77})$/

export const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export const hasBoundedJsonShape = (root: unknown): boolean => {
  const pending: Array<Readonly<{ value: unknown; depth: number }>> = [{ value: root, depth: 0 }]
  let nodes = 0
  while (pending.length > 0) {
    const current = pending.pop() as { value: unknown; depth: number }
    nodes += 1
    if (nodes > JSON_MAX_NODES || current.depth > JSON_MAX_DEPTH) return false
    if (!current.value || typeof current.value !== 'object') continue
    if (Array.isArray(current.value)) {
      for (const item of current.value) pending.push({ value: item, depth: current.depth + 1 })
      continue
    }
    if (!isPlainRecord(current.value)) return false
    for (const key of Object.keys(current.value)) {
      if (FORBIDDEN_KEYS.has(key)) return false
      pending.push({ value: current.value[key], depth: current.depth + 1 })
    }
  }
  return true
}

export const canonicalizeX402Json = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalizeX402Json)
  if (!isPlainRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .filter(key => !FORBIDDEN_KEYS.has(key) && value[key] !== undefined)
      .sort()
      .map(key => [key, canonicalizeX402Json(value[key])]),
  )
}

export const canonicalX402Json = (value: unknown): string =>
  JSON.stringify(canonicalizeX402Json(value))

export const encodeBase64Utf8 = (value: string): string => {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

export const decodeBase64Utf8 = (encoded: string): string => {
  const trimmed = encoded.trim()
  if (!trimmed || trimmed.length > PAYMENT_SIGNATURE_HEADER_CHARS) {
    throw new Error('Invalid base64 header length')
  }
  const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
    throw new Error('Invalid base64 alphabet')
  }
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

const decodeHeaderJson = (header: string): unknown => {
  const parsed = JSON.parse(decodeBase64Utf8(header))
  if (!hasBoundedJsonShape(parsed)) throw new Error('Header JSON exceeds structural bounds')
  return parsed
}

export const encodePaymentRequiredHeader = (paymentRequired: PaymentRequired): string =>
  encodeBase64Utf8(JSON.stringify(paymentRequired))

export const decodePaymentRequiredHeader = (header: string): PaymentRequired => {
  const parsed = parsePaymentRequired(decodeHeaderJson(header))
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed.data
}

export const encodePaymentSignatureHeader = (paymentPayload: PaymentPayload): string =>
  encodeBase64Utf8(JSON.stringify(paymentPayload))

export const decodePaymentSignatureHeader = (header: string): unknown =>
  decodeHeaderJson(header)

export const encodePaymentResponseHeader = (settleResponse: SettleResponse): string =>
  encodeBase64Utf8(JSON.stringify(settleResponse))

export const decodePaymentResponseHeader = (header: string): SettleResponse => {
  const raw = decodeHeaderJson(header)
  if (
    !isPlainRecord(raw)
    || typeof raw.success !== 'boolean'
    || typeof raw.transaction !== 'string'
    || typeof raw.network !== 'string'
    || !CAIP2_NETWORK_PATTERN.test(raw.network)
  ) {
    throw new Error('Invalid payment response header')
  }
  return raw as unknown as SettleResponse
}

const parseResourceInfo = (value: unknown): ResourceInfo | null => {
  if (!isPlainRecord(value) || typeof value.url !== 'string' || !value.url.trim()) return null
  if (value.description !== undefined && typeof value.description !== 'string') return null
  if (value.mimeType !== undefined && typeof value.mimeType !== 'string') return null
  return value as unknown as ResourceInfo
}

export const parsePaymentRequirements = (value: unknown): SchemaParseResult<PaymentRequirements> => {
  if (!hasBoundedJsonShape(value) || !isPlainRecord(value)) {
    return { success: false, error: 'PaymentRequirements must be a bounded JSON object' }
  }
  const { scheme, network, asset, amount, payTo, maxTimeoutSeconds, extra } = value
  if (
    typeof scheme !== 'string' || !scheme.trim()
    || typeof network !== 'string' || !CAIP2_NETWORK_PATTERN.test(network)
    || typeof asset !== 'string' || !asset.trim()
    || typeof amount !== 'string' || !CANONICAL_UINT_PATTERN.test(amount)
    || typeof payTo !== 'string' || !payTo.trim()
    || typeof maxTimeoutSeconds !== 'number'
    || !Number.isSafeInteger(maxTimeoutSeconds)
    || maxTimeoutSeconds <= 0
    || (extra !== undefined && !isPlainRecord(extra))
  ) {
    return { success: false, error: 'Invalid PaymentRequirements fields' }
  }
  const normalized = extra === undefined ? { ...value, extra: {} } : { ...value }
  return { success: true, data: normalized as unknown as PaymentRequirements }
}

export const parsePaymentRequired = (value: unknown): SchemaParseResult<PaymentRequired> => {
  if (!hasBoundedJsonShape(value) || !isPlainRecord(value)) {
    return { success: false, error: 'PaymentRequired must be a bounded JSON object' }
  }
  if (
    value.x402Version !== 2
    || !parseResourceInfo(value.resource)
    || !Array.isArray(value.accepts)
    || value.accepts.length === 0
    || (value.error !== undefined && typeof value.error !== 'string')
    || (value.extensions !== undefined && !isPlainRecord(value.extensions))
  ) {
    return { success: false, error: 'Invalid PaymentRequired envelope' }
  }
  const accepts: PaymentRequirements[] = []
  for (const item of value.accepts) {
    const parsed = parsePaymentRequirements(item)
    if ('error' in parsed) return { success: false, error: parsed.error }
    accepts.push(parsed.data)
  }
  return {
    success: true,
    data: { ...value, accepts } as unknown as PaymentRequired,
  }
}

export const parsePaymentPayload = (value: unknown): SchemaParseResult<PaymentPayload> => {
  if (!hasBoundedJsonShape(value) || !isPlainRecord(value)) {
    return { success: false, error: 'PaymentPayload must be a bounded JSON object' }
  }
  if (
    value.x402Version !== 2
    || !isPlainRecord(value.payload)
    || (value.resource !== undefined && !parseResourceInfo(value.resource))
    || (value.extensions !== undefined && !isPlainRecord(value.extensions))
  ) {
    return { success: false, error: 'Invalid PaymentPayload envelope' }
  }
  const accepted = parsePaymentRequirements(value.accepted)
  if ('error' in accepted) return { success: false, error: accepted.error }
  return {
    success: true,
    data: { ...value, accepted: accepted.data } as unknown as PaymentPayload,
  }
}

export const boundedFetchJson = async (
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxBytes = MAX_HTTP_RESPONSE_BYTES,
  fetchFn: FetchLike = fetch,
): Promise<{ response: Response; body: unknown } | null> => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchFn(url, {
      ...init,
      redirect: 'error',
      signal: controller.signal,
    })
    const body = await readBoundedJson(response, maxBytes)
    if (body === null || !hasBoundedJsonShape(body)) return null
    return { response, body }
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}
