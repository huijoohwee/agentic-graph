import { stableJson } from '../bundle/bundle-runtime'
import type { RuntimeCascadeOutcome } from '../bundle/bundle-types'
import type { ProvenanceArchiveStore } from './provenance-archive-store'

export type ArchiveResult = Readonly<{ kind: 'written' | 'idempotent'; key: string; digest: string }>

export class ArchiveConflictError extends Error {
  readonly code = 'archive-immutable'

  constructor() {
    super('archive-immutable')
    this.name = 'ArchiveConflictError'
  }
}

export async function archiveCascade(
  archive: DurableObjectNamespace<ProvenanceArchiveStore>,
  bundleSnapshot: unknown,
  outcome: RuntimeCascadeOutcome,
): Promise<ArchiveResult> {
  const key = `provenance/${encodeURIComponent(outcome.bundleId)}/${encodeURIComponent(outcome.cascadeId)}.json`
  const body = stableJson({ schema: 'agentic-graph-travel-commerce-provenance/v1', bundleSnapshot, outcome })
  const digest = await sha256(body)
  const kind = await archive.getByName(outcome.bundleId).put(outcome.cascadeId, digest, body)
  if (kind === 'conflict') throw new ArchiveConflictError()
  return Object.freeze({ kind, key, digest })
}

export function isArchiveConflict(error: unknown): error is ArchiveConflictError {
  return error instanceof ArchiveConflictError
    || Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'archive-immutable')
}

async function sha256(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
