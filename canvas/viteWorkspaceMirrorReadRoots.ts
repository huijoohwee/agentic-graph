import path from 'node:path'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import { VIDEO_FRAME_FILE_RE } from 'grph-shared/rich-media/providers'
import { isWorkspaceSourceMirrorFileName, shouldEncodeWorkspaceSourceMirrorAsBase64 } from './src/features/workspace-fs/workspaceSourceMirrorFormats'

// Request-time loads must outlive Vite's short-lived configuration runner.
const requireNative = createRequire(import.meta.url)

const normalizeRoot = (value: unknown): string => {
  const root = String(value || '').trim()
  return root ? path.resolve(root) : ''
}

const isPathWithin = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

const normalizeAssetRelPath = (value: string): string => String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')

export const WORKSPACE_WEBSITE_ASSET_MAX_ENTRIES = 10_000
export const WORKSPACE_WEBSITE_ASSET_MAX_FILE_BYTES = 500 * 1024
export const WORKSPACE_WEBSITE_ASSET_MAX_TEXT_CHARS = 4 * 1024 * 1024

export type WorkspaceWebsiteAssetInventoryItem = {
  relPath: string
  kind: 'folder' | 'file'
  updatedAtMs: number
  size?: number
  text?: string
}

export function resolveWorkspaceWebsiteOutputRoot(docsAbsRoot: string): string {
  const docsRoot = normalizeRoot(docsAbsRoot)
  if (!docsRoot || docsRoot.split(path.sep).filter(Boolean).length <= 1) return ''
  return path.resolve(path.dirname(docsRoot), 'docs_', 'websites')
}

export async function readWorkspaceWebsiteAssetInventory(args: {
  rootAbsPath: string
  websiteRootAbsPath: string
  maxEntries?: number
}): Promise<{ items: WorkspaceWebsiteAssetInventoryItem[]; truncated: boolean }> {
  const websiteRoot = normalizeRoot(args.websiteRootAbsPath)
  const root = normalizeRoot(args.rootAbsPath)
  if (!websiteRoot || !root || !isPathWithin(websiteRoot, root)) throw new Error('Website asset root is not allowed')
  const realWebsiteRoot = await fs.realpath(websiteRoot)
  const realRoot = await fs.realpath(root)
  if (!isPathWithin(realWebsiteRoot, realRoot)) throw new Error('Website asset root escapes its host directory')
  const requestedLimit = Number(args.maxEntries)
  const maxEntries = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(WORKSPACE_WEBSITE_ASSET_MAX_ENTRIES, Math.floor(requestedLimit)))
    : WORKSPACE_WEBSITE_ASSET_MAX_ENTRIES
  const items: WorkspaceWebsiteAssetInventoryItem[] = []
  const queue = [realRoot]
  const visited = new Set<string>()
  let textChars = 0
  let truncated = false
  while (queue.length > 0) {
    const directory = queue.shift()
    if (!directory || visited.has(directory)) continue
    visited.add(directory)
    if (!isPathWithin(realWebsiteRoot, await fs.realpath(directory))) continue
    const entries = await fs.readdir(directory, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (items.length >= maxEntries) {
        truncated = true
        break
      }
      const absPath = path.resolve(directory, entry.name)
      const relPath = normalizeAssetRelPath(path.relative(realRoot, absPath))
      if (!relPath) continue
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'frames') continue
        const stat = await fs.lstat(absPath)
        items.push({ relPath, kind: 'folder', updatedAtMs: Number.isFinite(stat.mtimeMs) ? Math.floor(stat.mtimeMs) : 0 })
        queue.push(absPath)
        continue
      }
      if (!entry.isFile() || VIDEO_FRAME_FILE_RE.test(entry.name)) continue
      const stat = await fs.lstat(absPath)
      if (!stat.isFile() || !isPathWithin(realWebsiteRoot, await fs.realpath(absPath))) continue
      const item: WorkspaceWebsiteAssetInventoryItem = {
        relPath,
        kind: 'file',
        updatedAtMs: Number.isFinite(stat.mtimeMs) ? Math.floor(stat.mtimeMs) : 0,
        size: stat.size,
      }
      if (isWorkspaceSourceMirrorFileName(entry.name)
        && !shouldEncodeWorkspaceSourceMirrorAsBase64(entry.name)
        && stat.size <= WORKSPACE_WEBSITE_ASSET_MAX_FILE_BYTES
        && textChars + stat.size <= WORKSPACE_WEBSITE_ASSET_MAX_TEXT_CHARS) {
        item.text = await fs.readFile(absPath, 'utf8')
        textChars += item.text.length
      }
      items.push(item)
    }
    if (truncated) break
  }
  return { items, truncated }
}

export function resolveWorkspaceMirrorReadRoots(args: {
  repoRoot: string
  configuredRoots?: readonly unknown[]
}): string[] {
  const repoRoot = path.resolve(args.repoRoot)
  return [...new Set([
    repoRoot,
    path.resolve(repoRoot, '..'),
    path.resolve(repoRoot, '..', '..'),
    ...(args.configuredRoots || []).map(normalizeRoot).filter(Boolean),
  ])]
}

export function isWorkspaceMirrorReadPathAllowed(candidate: string, allowedRoots: readonly string[]): boolean {
  const resolved = path.resolve(candidate)
  return allowedRoots.some(root => resolved === root || resolved.startsWith(`${root}${path.sep}`))
}

// On-demand compatibility projection for the persisted flat documentation IDs.
export async function readNativeWorkspaceDocs(rootAbsPath: string, graphRoot: string, maxFiles: number) {
  if (!rootAbsPath.endsWith('/catalog/dictionaries')) return null
  const { resolveAgenticCanvasOsDocsRoot } = requireNative('../mcp/agentic-canvas-os-docs-runtime.js')
  if (rootAbsPath !== resolveAgenticCanvasOsDocsRoot({ rootDir: graphRoot })) return null
  const { readRuntimeDocsSources } = requireNative('../scripts/runtime-docs-sources.mjs') as typeof import('../scripts/runtime-docs-sources.mjs')
  const { stat } = requireNative('node:fs/promises') as typeof import('node:fs/promises')
  const sources = await readRuntimeDocsSources({ docsRoot: rootAbsPath, graphRoot })
  if (sources.length > maxFiles) throw new Error('Native docs projection exceeds the requested file limit')
  return Promise.all(sources.map(async entry => ({ relPath: entry.fileName,
    text: entry.bytes.toString('utf8'), updatedAtMs: Math.floor((await stat(entry.filePath)).mtimeMs) })))
}
