import { PDF_WORKSPACE_API, PDF_WORKSPACE_DIR_REL_DEFAULT } from './pdfWorkspaceConfig'
import type { PdfWorkspaceIndex, PdfWorkspaceAnchorMap, PdfWorkspaceDocumentMeta } from './pdfWorkspaceAnchors'
import { encodePdfImportFilenameHeader } from './pdfFilenameHeader'

export type PdfWorkspaceDocsResponse = { ok: true; index: PdfWorkspaceIndex } | { ok: false; error: string }

export type PdfWorkspaceImportOk = {
  ok: true
  docId: string
  name: string
  artifacts: { mdRelPath: string; anchorMapRelPath: string; reportRelPath: string }
}
export type PdfWorkspaceImportErr = { ok: false; error: string }
export type PdfWorkspaceImportResponse = PdfWorkspaceImportOk | PdfWorkspaceImportErr

export type PdfWorkspaceDocResponse =
  | { ok: true; docId: string; meta: PdfWorkspaceDocumentMeta | null; markdown: string; anchorMap: PdfWorkspaceAnchorMap }
  | { ok: false; error: string }

const readJson = async <T>(res: Response): Promise<T | null> => {
  try {
    return (await res.json()) as T
  } catch {
    return null
  }
}

const readWorkspaceError = (res: Response, json: unknown): PdfWorkspaceImportErr => {
  const value = json && typeof json === 'object' && 'error' in json
    ? (json as { error?: unknown }).error
    : null
  const error = typeof value === 'string' ? value.trim() : ''
  return { ok: false, error: error || `HTTP ${res.status}` }
}

const listWorkspaceDocumentsFallback = async (args: {
  docsEndpoint: string
  outputDirRel?: string | null
}): Promise<PdfWorkspaceDocsResponse> => {
  const outputDirRel = String(args.outputDirRel || '').trim()
  const qs = new URLSearchParams()
  if (outputDirRel) qs.set('outputDirRel', outputDirRel)
  const target = qs.size > 0 ? `${args.docsEndpoint}?${qs.toString()}` : String(args.docsEndpoint || '')
  const res = await fetch(target, { headers: { Accept: 'application/json' } })
  const json = await readJson<PdfWorkspaceDocsResponse>(res)
  if (!res.ok) return readWorkspaceError(res, json)
  if (json) return json
  return { ok: false, error: `HTTP ${res.status}` }
}

const importWorkspaceBinaryFallback = async (args: {
  file: File
  importEndpoint: string
  outputDirRel?: string | null
  contentType?: string
  fileNameHeader?: string
}): Promise<PdfWorkspaceImportResponse> => {
  const outputDirRel = String(args.outputDirRel || '').trim()
  const qs = new URLSearchParams()
  if (outputDirRel) qs.set('outputDirRel', outputDirRel)
  const target = qs.size > 0 ? `${args.importEndpoint}?${qs.toString()}` : String(args.importEndpoint || '')
  const body = await args.file.arrayBuffer()
  const res = await fetch(target, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': String(args.contentType || 'application/octet-stream'),
      [String(args.fileNameHeader || 'X-Import-Filename')]: encodePdfImportFilenameHeader(args.file.name || ''),
    },
    body,
  })
  const json = await readJson<PdfWorkspaceImportResponse>(res)
  if (!res.ok) return readWorkspaceError(res, json)
  if (json) return json
  return { ok: false, error: `HTTP ${res.status}` }
}

const importWorkspaceUrlFallback = async (args: {
  url: string
  importEndpoint: string
  outputDirRel?: string | null
  fileNameHeader?: string
  nameHint?: string
}): Promise<PdfWorkspaceImportResponse> => {
  const outputDirRel = String(args.outputDirRel || '').trim()
  const qs = new URLSearchParams()
  if (outputDirRel) qs.set('outputDirRel', outputDirRel)
  qs.set('url', String(args.url || '').trim())
  const target = `${String(args.importEndpoint || '')}?${qs.toString()}`
  const headers: Record<string, string> = { Accept: 'application/json' }
  const nameHint = String(args.nameHint || '').trim()
  if (nameHint) headers[String(args.fileNameHeader || 'X-Import-Filename')] = encodePdfImportFilenameHeader(nameHint)
  const res = await fetch(target, {
    method: 'POST',
    headers,
  })
  const json = await readJson<PdfWorkspaceImportResponse>(res)
  if (!res.ok) return readWorkspaceError(res, json)
  if (json) return json
  return { ok: false, error: `HTTP ${res.status}` }
}

const fetchWorkspaceDocumentFallback = async (args: {
  docId: string
  docEndpoint: string | ((docId: string) => string)
  outputDirRel?: string | null
  signal?: AbortSignal
  forceRefresh?: boolean
}): Promise<PdfWorkspaceDocResponse> => {
  const outputDirRel = String(args.outputDirRel || '').trim()
  const qs = new URLSearchParams()
  if (outputDirRel) qs.set('outputDirRel', outputDirRel)
  if (args.forceRefresh) qs.set('refresh', '1')
  const endpoint = typeof args.docEndpoint === 'function'
    ? args.docEndpoint(args.docId)
    : `${String(args.docEndpoint || '').replace(/\/+$/u, '')}/${encodeURIComponent(String(args.docId || '').trim())}`
  const target = qs.size > 0 ? `${endpoint}?${qs.toString()}` : endpoint
  const res = await fetch(target, {
    headers: { Accept: 'application/json' },
    signal: args.signal,
  })
  const json = await readJson<PdfWorkspaceDocResponse>(res)
  if (!res.ok) return readWorkspaceError(res, json)
  if (json) return json
  return { ok: false, error: `HTTP ${res.status}` }
}

type GatewayWorkspaceImportTransport = Partial<{
  listWorkspaceDocuments: typeof listWorkspaceDocumentsFallback
  importWorkspaceBinary: typeof importWorkspaceBinaryFallback
  importWorkspaceUrl: typeof importWorkspaceUrlFallback
  fetchWorkspaceDocument: typeof fetchWorkspaceDocumentFallback
}>

let gatewayWorkspaceImportTransportPromise: Promise<GatewayWorkspaceImportTransport> | null = null
let gatewayWorkspaceImportTransportOverride: GatewayWorkspaceImportTransport | null = null

async function readGatewayWorkspaceImportTransport(): Promise<GatewayWorkspaceImportTransport> {
  if (gatewayWorkspaceImportTransportOverride) return gatewayWorkspaceImportTransportOverride
  if (gatewayWorkspaceImportTransportPromise) return gatewayWorkspaceImportTransportPromise
  gatewayWorkspaceImportTransportPromise = import('agentic-gateway/transfer/browser-files')
    .then(module => module as GatewayWorkspaceImportTransport)
    .catch(() => ({}))
  return gatewayWorkspaceImportTransportPromise
}

export function __setPdfWorkspaceImportTransportForTests(transport: GatewayWorkspaceImportTransport | null): void {
  gatewayWorkspaceImportTransportOverride = transport
}

export function __resetPdfWorkspaceImportTransportForTests(): void {
  gatewayWorkspaceImportTransportOverride = null
  gatewayWorkspaceImportTransportPromise = null
}

export const getDefaultWorkspaceOutputDirRel = (): string => {
  return PDF_WORKSPACE_DIR_REL_DEFAULT
}

export async function listPdfWorkspaceDocs(args?: { outputDirRel?: string }): Promise<PdfWorkspaceDocsResponse> {
  const outputDirRel = String(args?.outputDirRel || PDF_WORKSPACE_DIR_REL_DEFAULT).trim() || PDF_WORKSPACE_DIR_REL_DEFAULT
  const gatewayWorkspaceImportTransport = await readGatewayWorkspaceImportTransport()
  const listWorkspaceDocuments = gatewayWorkspaceImportTransport.listWorkspaceDocuments || listWorkspaceDocumentsFallback
  return await listWorkspaceDocuments({
    docsEndpoint: PDF_WORKSPACE_API.docs,
    outputDirRel,
  })
}

export async function importPdfToWorkspace(args: {
  file: File
  outputDirRel?: string
}): Promise<PdfWorkspaceImportResponse> {
  const outputDirRel = String(args.outputDirRel || PDF_WORKSPACE_DIR_REL_DEFAULT).trim() || PDF_WORKSPACE_DIR_REL_DEFAULT
  const gatewayWorkspaceImportTransport = await readGatewayWorkspaceImportTransport()
  const importWorkspaceBinary = gatewayWorkspaceImportTransport.importWorkspaceBinary || importWorkspaceBinaryFallback
  return await importWorkspaceBinary({
    file: args.file,
    importEndpoint: PDF_WORKSPACE_API.import,
    outputDirRel,
    contentType: 'application/pdf',
    fileNameHeader: 'X-Import-Filename',
  })
}

export async function importPdfUrlToWorkspace(args: {
  url: string
  outputDirRel?: string
  nameHint?: string
}): Promise<PdfWorkspaceImportResponse> {
  const outputDirRel = String(args.outputDirRel || PDF_WORKSPACE_DIR_REL_DEFAULT).trim() || PDF_WORKSPACE_DIR_REL_DEFAULT
  const gatewayWorkspaceImportTransport = await readGatewayWorkspaceImportTransport()
  const importWorkspaceUrl = gatewayWorkspaceImportTransport.importWorkspaceUrl || importWorkspaceUrlFallback
  return await importWorkspaceUrl({
    url: args.url,
    importEndpoint: PDF_WORKSPACE_API.import,
    outputDirRel,
    fileNameHeader: 'X-Import-Filename',
    nameHint: args.nameHint,
  })
}

export async function fetchPdfWorkspaceDoc(args: {
  docId: string
  outputDirRel?: string
  signal?: AbortSignal
  forceRefresh?: boolean
}): Promise<PdfWorkspaceDocResponse> {
  const outputDirRel = String(args.outputDirRel || PDF_WORKSPACE_DIR_REL_DEFAULT).trim() || PDF_WORKSPACE_DIR_REL_DEFAULT
  if (args.forceRefresh) {
    return await fetchWorkspaceDocumentFallback({
      docId: args.docId,
      docEndpoint: PDF_WORKSPACE_API.doc,
      outputDirRel,
      signal: args.signal,
      forceRefresh: true,
    })
  }
  const gatewayWorkspaceImportTransport = await readGatewayWorkspaceImportTransport()
  const fetchWorkspaceDocument = gatewayWorkspaceImportTransport.fetchWorkspaceDocument || fetchWorkspaceDocumentFallback
  return await fetchWorkspaceDocument({
    docId: args.docId,
    docEndpoint: PDF_WORKSPACE_API.doc,
    outputDirRel,
    signal: args.signal,
  })
}
