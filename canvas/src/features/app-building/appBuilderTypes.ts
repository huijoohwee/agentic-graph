export const APP_BUILDER_MAX_BRIEF_BYTES = 1_000
export const APP_BUILDER_MAX_DIAGRAM_BYTES = 32_768
export const APP_BUILDER_MAX_SOURCE_BYTES = 480_000
export const APP_BUILDER_MAX_OUTPUT_BYTES = 80_000
export const APP_BUILDER_MAX_MODULES = 8
export const APP_BUILDER_REQUEST_DEADLINE_MS = 15_000

export type AppBuilderFailureCode =
  | 'request-cancelled'
  | 'request-deadline-exceeded'
  | 'input-invalid'
  | 'input-stale'
  | 'workspace-conflict'
  | 'workspace-write-failed'
  | 'operation-failed'

export type AppBuilderFailure = Readonly<{
  code: AppBuilderFailureCode
  message: string
  retryable: boolean
  requestKey?: string
}>

export type AppBuilderRequestResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; failure: AppBuilderFailure }>

export type AppBuilderRequestContext = Readonly<{
  signal: AbortSignal
  deadlineAt: number
}>

export type AppBuilderPreviewReceipt = Readonly<{
  requestKey: string
  draftDigest: string
  viewportWidthCssPx: 360
  origin: 'opaque'
  networkPolicy: 'deny-all'
  renderedAt: string
}>

export class AppBuilderRequestError extends Error {
  constructor(readonly code: AppBuilderFailureCode, message: string, readonly retryable = false) {
    super(message)
    this.name = 'AppBuilderRequestError'
  }
}

export function assertAppBuilderRequestActive(context?: AppBuilderRequestContext): void {
  if (!context) return
  if (Date.now() >= context.deadlineAt) {
    throw new AppBuilderRequestError('request-deadline-exceeded', 'The local request exceeded its 15 second deadline.', true)
  }
  if (context.signal.aborted) {
    throw new AppBuilderRequestError('request-cancelled', 'The local request was cancelled.', true)
  }
}

export function toAppBuilderFailure(error: unknown, requestKey?: string): AppBuilderFailure {
  const typed = error instanceof AppBuilderRequestError
  return {
    code: typed ? error.code : 'operation-failed',
    message: error instanceof Error ? error.message : String(error),
    retryable: typed ? error.retryable : false,
    ...(requestKey ? { requestKey } : {}),
  }
}

export type AppBuilderDiagramRef = Readonly<{
  workspacePath: string
  digest: string
  groupId?: string
}>

export type AppBuilderSourceRef = Readonly<{
  workspacePath: string
  sourceUrl: string
  fetchedAt?: string
  digest: string
}>

export type AppBuilderInputSnapshot = Readonly<{
  brief: string
  diagramRef: AppBuilderDiagramRef
  diagramText: string
  sourceRef?: AppBuilderSourceRef
  sourceText?: string
}>

export type AppBuilderDraftFile = Readonly<{
  path: string
  text: string
  digest: string
}>

export type AppBuilderDraftSource = Readonly<{
  kind: 'diagram' | 'page'
  workspacePath: string
  digest: string
  groupId?: string
  sourceUrl?: string
  fetchedAt?: string
}>

export type AppBuilderLifecycleState = 'prepared' | 'reviewed' | 'applied' | 'exported' | 'failed'

export type AppBuilderDraft = Readonly<{
  title: string
  slug: string
  digest: string
  requestKey: string
  lifecycleState: AppBuilderLifecycleState
  bytes: number
  moduleCount: number
  digests: readonly string[]
  sources: readonly AppBuilderDraftSource[]
  checks: readonly string[]
  inputs: Pick<AppBuilderInputSnapshot, 'diagramRef' | 'sourceRef'>
  files: readonly AppBuilderDraftFile[]
}>

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

export async function digestText(value: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Secure SHA-256 is unavailable in this browser session.')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function appBuilderRequestKey(input: Pick<AppBuilderInputSnapshot, 'brief' | 'diagramRef' | 'sourceRef'>): Promise<string> {
  return digestText(JSON.stringify({
    target: 'local-full-stack-pwa/v1',
    brief: input.brief,
    diagram: input.diagramRef,
    source: input.sourceRef || null,
  }))
}

export function appTitleFromBrief(brief: string): string {
  const firstLine = String(brief || '').trim().split(/[.!?\n]/, 1)[0]?.trim() || 'My local app'
  return firstLine.slice(0, 64) || 'My local app'
}

export function appSlugFromTitle(title: string): string {
  const slug = String(title || '').normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
  return slug || 'local-app'
}
