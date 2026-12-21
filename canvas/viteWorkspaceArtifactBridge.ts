import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadEnv, type Plugin } from 'vite'
import { createWorkspaceRevealHandler, WORKSPACE_REVEAL_PATH } from './viteWorkspaceReveal'
import { createWorkspaceProjectMiddleware, WORKSPACE_PROJECT_PATH } from './viteWorkspaceProject'

export const AG_FS_ARTIFACT_PATH = '/__agentic_os_fs_artifact' as const
export const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' as const

const mutationLockByPath = new Map<string, Promise<void>>()

export async function acquireKgFsMutationPathLock(candidate: string): Promise<() => void> {
  const key = path.resolve(candidate)
  const previous = mutationLockByPath.get(key)
  let unlock = (): void => undefined
  const current = new Promise<void>(resolve => { unlock = resolve })
  mutationLockByPath.set(key, current)
  if (previous) await previous
  let released = false
  return () => {
    if (released) return
    released = true
    unlock()
    if (mutationLockByPath.get(key) === current) mutationLockByPath.delete(key)
  }
}

export async function withKgFsMutationPathLock<T>(candidate: string, mutate: () => Promise<T>): Promise<T> {
  const release = await acquireKgFsMutationPathLock(candidate)
  try { return await mutate() } finally { release() }
}

export type KgFsPathPolicy = {
  isAllowed: (candidate: string) => boolean
  resolveHostPath: (candidate: string) => string
  resolveCanonicalWorkspacePath: (workspacePath: string) => string | null
  resolveWebsiteWorkspacePath: (workspacePath: string) => string | null
  resolveWebsiteWorkspaceRoot: () => string
  isCanonicalWorkspaceMutation: (candidate: string, workspacePath: string) => boolean
}

export type KgFsMutationRequest = {
  path?: unknown
  workspacePath?: unknown
  text?: unknown
  base64?: unknown
  encoding?: unknown
  mimeType?: unknown
  mkdirOnly?: unknown
  deleteOnly?: unknown
  expectedSha256?: unknown
  expectedAbsent?: unknown
  allowBlankText?: unknown
}

export const parseKgFsMutationRequest = (body: string): KgFsMutationRequest | null => {
  try {
    return JSON.parse(body) as KgFsMutationRequest
  } catch {
    return null
  }
}

export const createKgFsPathPolicy = (repoRoot: string): KgFsPathPolicy => {
  const worktreeMarker = `${path.sep}.worktrees${path.sep}`
  const worktreeMarkerIndex = path.resolve(repoRoot).indexOf(worktreeMarker)
  const workspaceMirrorRoot = worktreeMarkerIndex > 0
    ? path.resolve(repoRoot).slice(0, worktreeMarkerIndex)
    : path.resolve(repoRoot, '..')
  const allowedRoots = [path.resolve(repoRoot), workspaceMirrorRoot]
  const canonicalWorkspaceSeedsRoot = path.resolve(workspaceMirrorRoot, 'agentic-graph', 'docs', 'workspace-seeds')
  const configuredDocsRoot = String(process.env.VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT || '').trim()
  const websiteOutputRoot = configuredDocsRoot ? path.resolve(path.dirname(path.resolve(configuredDocsRoot)), 'docs_') : ''
  const resolveWebsiteWorkspacePath = (workspacePath: string): string | null => {
    const normalized = String(workspacePath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
    const parts = normalized.split('/').filter(Boolean)
    if (!websiteOutputRoot || parts[0] !== 'websites' || parts.length < 2 || parts.some(part => part === '.' || part === '..')) return null
    return path.resolve(websiteOutputRoot, ...parts)
  }
  const isAllowed = (candidate: string): boolean => {
    const resolved = path.resolve(candidate)
    return allowedRoots.some(root => resolved === root || resolved.startsWith(root + path.sep))
  }
  const resolveHostPath = (candidate: string): string => {
    const raw = String(candidate || '').trim()
    if (!raw) return ''
    const resolved = path.resolve(raw)
    if (isAllowed(resolved)) return resolved
    if (raw.startsWith('/')) return path.resolve(workspaceMirrorRoot, `.${raw}`)
    return path.resolve(workspaceMirrorRoot, raw)
  }
  const resolveCanonicalWorkspacePath = (workspacePath: string): string | null => {
    const normalized = String(workspacePath || '')
      .trim()
      .replace(/^workspace:/i, '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '')
    const parts = normalized.split('/').filter(Boolean)
    if (parts.some(part => part === '.' || part === '..')) return null
    if (parts[0] !== 'docs' || parts[1] !== 'workspace-seeds') return null
    return path.resolve(canonicalWorkspaceSeedsRoot, ...parts.slice(2))
  }
  const isCanonicalWorkspaceMutation = (candidate: string, workspacePath: string): boolean => {
    const resolved = path.resolve(candidate)
    const canonicalPath = resolveCanonicalWorkspacePath(workspacePath)
    if (canonicalPath) return resolved === canonicalPath
    const targetsWorkspaceSeeds = resolved === canonicalWorkspaceSeedsRoot
      || resolved.startsWith(`${canonicalWorkspaceSeedsRoot}${path.sep}`)
      || resolved.split(path.sep).join('/').endsWith('/docs/workspace-seeds')
      || resolved.split(path.sep).join('/').includes('/docs/workspace-seeds/')
    return !targetsWorkspaceSeeds
  }
  return { isAllowed, resolveHostPath, resolveCanonicalWorkspacePath, resolveWebsiteWorkspacePath, resolveWebsiteWorkspaceRoot: () => websiteOutputRoot, isCanonicalWorkspaceMutation }
}

const isPathInside = (root: string, candidate: string): boolean =>
  candidate === root || candidate.startsWith(root + path.sep)

const lstatIfPresent = async (candidate: string): Promise<import('node:fs').Stats | null> => {
  try {
    return await fs.lstat(candidate)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const realpathExistingAncestor = async (candidate: string): Promise<string> => {
  let current = path.resolve(candidate)
  while (true) {
    try {
      return await fs.realpath(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = path.dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}

export async function assertSafeWebsiteWorkspaceTarget(policy: KgFsPathPolicy, workspacePath: string): Promise<string | null> {
  const root = policy.resolveWebsiteWorkspaceRoot()
  const target = policy.resolveWebsiteWorkspacePath(workspacePath)
  if (!root || !target) return null
  if (!isPathInside(path.resolve(root), path.resolve(target))) throw new Error('Website target escapes the local output root')
  const rootStat = await lstatIfPresent(root)
  if (rootStat && (!rootStat.isDirectory() || rootStat.isSymbolicLink())) throw new Error('Website output root must be a real directory')
  const anchor = rootStat ? await fs.realpath(root) : await realpathExistingAncestor(path.dirname(root))
  const parentRealPath = await realpathExistingAncestor(path.dirname(target))
  if (!isPathInside(anchor, parentRealPath)) throw new Error('Website target parent escapes the local output root')
  const targetStat = await lstatIfPresent(target)
  if (targetStat?.isSymbolicLink()) throw new Error('Website target must not be a symbolic link')
  if (targetStat && !isPathInside(anchor, await fs.realpath(target))) throw new Error('Website target escapes the local output root')
  return target
}

export function resolveKgFsMutationTarget(args: {
  policy: KgFsPathPolicy
  incomingPath: string
  workspacePath: string
}): Readonly<
  | { ok: true; requestedAbsPath: string }
  | { ok: false; status: 400 | 403; error: string }
> {
  const incomingPath = String(args.incomingPath || '').trim()
  const workspacePath = String(args.workspacePath || '').trim()
  const canonicalWorkspacePath = args.policy.resolveCanonicalWorkspacePath(
    workspacePath,
  )
  if (canonicalWorkspacePath) {
    if (incomingPath) {
      return {
        ok: false,
        status: 400,
        error: 'Canonical workspace mutations accept workspacePath only',
      }
    }
    return { ok: true, requestedAbsPath: canonicalWorkspacePath }
  }
  const normalizedWorkspacePath = workspacePath
    .replace(/^workspace:/i, '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
  if (
    normalizedWorkspacePath === 'docs/workspace-seeds'
    || normalizedWorkspacePath.startsWith('docs/workspace-seeds/')
  ) {
    return {
      ok: false,
      status: 403,
      error: 'Invalid canonical workspace path',
    }
  }
  if (!incomingPath || incomingPath.includes('\u0000')) {
    return { ok: false, status: 400, error: 'Missing path' }
  }
  const requestedAbsPath = args.policy.resolveHostPath(incomingPath)
  if (!args.policy.isCanonicalWorkspaceMutation(requestedAbsPath, '')) {
    return {
      ok: false,
      status: 403,
      error: 'Canonical workspace mutations require workspacePath',
    }
  }
  return { ok: true, requestedAbsPath }
}

export async function enforceCanonicalWorkspaceMutation(args: {
  policy: KgFsPathPolicy
  requestedAbsPath: string
  workspacePath: string
  deleteOnly: boolean
  expectedSha256?: string
}): Promise<{ status: number; error?: string } | null> {
  if (!args.policy.isCanonicalWorkspaceMutation(args.requestedAbsPath, args.workspacePath)) {
    return { status: 403, error: 'Workspace repository ownership mismatch' }
  }
  if (!args.deleteOnly) return null
  if (args.deleteOnly) {
    const websiteTarget = args.policy.resolveWebsiteWorkspacePath(args.workspacePath)
    if (websiteTarget) {
      if (path.resolve(args.requestedAbsPath) !== websiteTarget || path.extname(websiteTarget).toLowerCase() !== '.md') {
        return { status: 403, error: 'Only exact website Markdown variants can be deleted' }
      }
      if (!/^[a-f0-9]{64}$/.test(args.expectedSha256 || '')) return { status: 400, error: 'A current website digest is required for deletion' }
      try {
        const safeTarget = await assertSafeWebsiteWorkspaceTarget(args.policy, args.workspacePath)
        if (!safeTarget || path.resolve(args.requestedAbsPath) !== safeTarget) {
          return { status: 403, error: 'Website variant target is not safe' }
        }
        const stat = await fs.lstat(args.requestedAbsPath)
        if (!stat.isFile() || stat.isSymbolicLink()) return { status: 409, error: 'Website variant is not a regular file' }
        const bytes = await fs.readFile(args.requestedAbsPath)
        if (createHash('sha256').update(bytes).digest('hex') !== args.expectedSha256) {
          return { status: 409, error: 'Website variant was edited locally; it was preserved' }
        }
        await fs.rm(args.requestedAbsPath)
        return { status: 200 }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 404, error: 'Website variant no longer exists' }
        const message = error instanceof Error ? error.message : ''
        return { status: 500, error: message || 'Delete failed' }
      }
    }
  }
  const canonicalWorkspacePath = args.policy.resolveCanonicalWorkspacePath(args.workspacePath)
  const normalizedWorkspacePath = args.workspacePath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!canonicalWorkspacePath || normalizedWorkspacePath === '/docs/workspace-seeds' || normalizedWorkspacePath === 'docs/workspace-seeds') {
    return { status: 403, error: 'Only nested canonical workspace seed entries can be deleted' }
  }
  if (path.resolve(args.requestedAbsPath) !== path.resolve(canonicalWorkspacePath)
    || path.extname(canonicalWorkspacePath).toLowerCase() !== '.md') {
    return { status: 403, error: 'Only exact canonical Markdown seed files can be deleted' }
  }
  if (!/^[a-f0-9]{64}$/.test(args.expectedSha256 || '')) {
    return { status: 400, error: 'A current workspace seed digest is required for deletion' }
  }
  try {
    const stat = await fs.lstat(args.requestedAbsPath)
    if (!stat.isFile() || stat.isSymbolicLink()) return { status: 409, error: 'Workspace seed is not a regular file' }
    const bytes = await fs.readFile(args.requestedAbsPath)
    if (createHash('sha256').update(bytes).digest('hex') !== args.expectedSha256) {
      return { status: 409, error: 'Workspace seed changed since it was opened; it was preserved' }
    }
    await fs.unlink(args.requestedAbsPath)
    return { status: 200 }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 404, error: 'Workspace seed no longer exists' }
    const message = error instanceof Error ? error.message : ''
    return { status: 500, error: message || 'Delete failed' }
  }
}

export const decodeStrictBase64 = (value: string): Buffer | null => {
  const normalized = String(value || '').replace(/\s+/g, '')
  if (!normalized || normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) return null
  try {
    const decoded = Buffer.from(normalized, 'base64')
    return decoded.toString('base64').replace(/=+$/, '') === normalized.replace(/=+$/, '') ? decoded : null
  } catch {
    return null
  }
}

export const decodeXlsxArtifactBase64 = (args: {
  base64: string
  encoding: string
  mimeType: string
}): Buffer | null => {
  if (String(args.encoding || '').trim().toLowerCase() !== 'base64') return null
  if (String(args.mimeType || '').trim().toLowerCase() !== XLSX_MIME_TYPE) return null
  const decoded = decodeStrictBase64(args.base64)
  return decoded?.[0] === 0x50 && decoded?.[1] === 0x4b && decoded?.[2] === 0x03 && decoded?.[3] === 0x04
    ? decoded
    : null
}

const createArtifactHandler = (policy: KgFsPathPolicy): import('vite').Connect.NextHandleFunction =>
  async (request, response, next) => {
    if (request.method !== 'GET') {
      next()
      return
    }
    const requestUrl = new URL(String(request.url || ''), 'http://localhost')
    const requestedPath = policy.resolveHostPath(String(requestUrl.searchParams.get('path') || ''))
    if (!requestedPath || !policy.isAllowed(requestedPath) || path.extname(requestedPath).toLowerCase() !== '.xlsx') {
      response.statusCode = 400
      response.setHeader('Content-Type', 'application/json; charset=utf-8')
      response.end(JSON.stringify({ ok: false, error: 'A permitted .xlsx artifact path is required' }))
      return
    }
    try {
      const stat = await fs.stat(requestedPath)
      if (!stat.isFile()) throw new Error('Artifact is not a file')
      response.statusCode = 200
      response.setHeader('Content-Type', XLSX_MIME_TYPE)
      response.setHeader('Content-Length', String(stat.size))
      response.setHeader('Content-Disposition', `attachment; filename="${path.basename(requestedPath).replace(/["\\]/g, '')}"`)
      response.setHeader('Cache-Control', 'no-store')
      createReadStream(requestedPath).pipe(response)
    } catch {
      response.statusCode = 404
      response.setHeader('Content-Type', 'application/json; charset=utf-8')
      response.end(JSON.stringify({ ok: false, error: 'Artifact not found' }))
    }
  }

export const createWorkspaceArtifactBridgePlugin = (repoRoot: string): Plugin => {
  const policy = createKgFsPathPolicy(repoRoot)
  const projectStoreKey = 'AGENTIC_GRAPH_PROJECT_STORE'
  let projectStore: string | undefined
  return {
    name: 'agentic-graph-workspace-artifact-bridge',
    configResolved({ mode, envDir, root }) {
      projectStore = process.env[projectStoreKey] ?? loadEnv(mode, envDir || root, projectStoreKey)[projectStoreKey]
    },
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(WORKSPACE_PROJECT_PATH, createWorkspaceProjectMiddleware(server.httpServer, projectStore))
      server.middlewares.use(WORKSPACE_REVEAL_PATH, createWorkspaceRevealHandler(repoRoot, policy))
      server.middlewares.use(AG_FS_ARTIFACT_PATH, createArtifactHandler(policy))
    },
    configurePreviewServer(server) {
      server.middlewares.use(WORKSPACE_PROJECT_PATH, createWorkspaceProjectMiddleware(server.httpServer, projectStore))
      server.middlewares.use(WORKSPACE_REVEAL_PATH, createWorkspaceRevealHandler(repoRoot, policy))
      server.middlewares.use(AG_FS_ARTIFACT_PATH, createArtifactHandler(policy))
    },
  }
}
