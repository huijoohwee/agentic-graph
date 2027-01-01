import {
  FileSyncOperationError,
  computeFileSyncHashes,
  normalizeFileSyncKey,
  type FileSyncEntry,
  type FileSyncProvider,
} from 'agentic-gateway/transfer/file-sync'
import { WorkspaceSourceTextConflictError, type WorkspaceFs } from '@/features/workspace-fs/types'
import { resolveSourceFileCloudWorkspaceTarget } from './sourceFileCanonicalCloudSync'

const pathOf = (key: string): string => `/${normalizeFileSyncKey(key)}`

/** Folders, and the same documents the Cloudflare workspace accepts. */
export const isSyncableSourceFile = (key: string, entry?: FileSyncEntry): boolean =>
  entry?.kind === 'directory'
    ? key.split('/')[0] !== 'chat-log'
    : resolveSourceFileCloudWorkspaceTarget(`/${key}`) !== null

const describeFile = async (key: string, text: string, modifiedAtMs: number | null): Promise<{ entry: FileSyncEntry; bytes: Uint8Array }> => {
  const bytes = new TextEncoder().encode(text)
  const hashes = await computeFileSyncHashes(bytes)
  return {
    bytes,
    entry: {
      key, kind: 'file', entryType: 'standard', sizeBytes: bytes.byteLength, modifiedAtMs,
      hashes,
      revision: `${hashes[0]!.algorithm}:${hashes[0]!.value}`,
    },
  }
}

const describeFolder = (key: string, modifiedAtMs: number | null): FileSyncEntry => ({
  key, kind: 'directory', entryType: 'standard', sizeBytes: 0, hashes: [], revision: null, modifiedAtMs,
})

const decodeText = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new FileSyncOperationError('unsupported-entry', 'This file is not text, so it was not copied')
  }
}

/** Source Files as the local side of a sync. Writes never reach the Git-backed host folder. */
export const createSourceFilesSyncProvider = (fs: WorkspaceFs): FileSyncProvider => {
  const stat = async (key: string): Promise<FileSyncEntry | null> => {
    const path = pathOf(key)
    const entry = (await fs.listEntries()).find(candidate => candidate.path === path)
    if (!entry) return null
    if (entry.kind === 'folder') return describeFolder(key, entry.updatedAtMs)
    return (await describeFile(key, (await fs.readFileText(path)) ?? '', entry.updatedAtMs)).entry
  }

  const ensureFolder = async (path: string): Promise<void> => {
    if (path === '/' || (await fs.listEntries()).some(entry => entry.kind === 'folder' && entry.path === path)) return
    const index = path.lastIndexOf('/')
    const parentPath = path.slice(0, index) || '/'
    await ensureFolder(parentPath)
    await fs.createFolder({ parentPath, name: path.slice(index + 1), requireExactPath: true, mirrorToHost: false })
  }

  return {
    providerId: 'source-files',
    target: 'local-cache',
    async list(prefix) {
      const entries: FileSyncEntry[] = []
      for (const item of await fs.listEntries()) {
        const key = item.path.replace(/^\/+/, '')
        if (!key || (prefix && key !== prefix && !key.startsWith(`${prefix}/`))) continue
        if (item.kind === 'folder') entries.push(describeFolder(key, item.updatedAtMs))
        // Hash only what can sync; the workspace may hold large generated files.
        else if (isSyncableSourceFile(key)) {
          entries.push((await describeFile(key, (await fs.readFileText(item.path)) ?? '', item.updatedAtMs)).entry)
        }
      }
      return { entries, nextCursor: null, snapshotVersion: 'source-files', complete: true }
    },
    stat,
    async read(key) {
      const text = await fs.readFileText(pathOf(key))
      if (text === null) throw new Error('The Source File no longer exists')
      return describeFile(key, text, null)
    },
    async write({ entry, bytes, expectedRevision }) {
      const path = pathOf(entry.key)
      if (entry.kind === 'directory') {
        await ensureFolder(path)
        return describeFolder(entry.key, null)
      }
      const text = decodeText(bytes ?? new Uint8Array())
      const current = await fs.readFileText(path)
      const revision = current === null ? null : (await describeFile(entry.key, current, null)).entry.revision
      if (expectedRevision !== undefined && revision !== expectedRevision) {
        throw new FileSyncOperationError('conflict', 'The Source File changed during sync')
      }
      try {
        if (current === null) {
          const index = path.lastIndexOf('/')
          const parentPath = path.slice(0, index) || '/'
          await ensureFolder(parentPath)
          await fs.createFile({ parentPath, name: path.slice(index + 1), text, requireExactPath: true, mirrorToHost: false })
        } else {
          await fs.writeFileText(path, text, { expectedText: current, mirrorToHost: false })
        }
      } catch (error) {
        if (error instanceof WorkspaceSourceTextConflictError) {
          throw new FileSyncOperationError('conflict', 'The Source File changed during sync')
        }
        throw error
      }
      const written = await stat(entry.key)
      if (!written) throw new Error('The Source File was not saved')
      return written
    },
    async delete() {
      throw new FileSyncOperationError('runtime-forbidden', 'Sync never deletes Source Files')
    },
  }
}
