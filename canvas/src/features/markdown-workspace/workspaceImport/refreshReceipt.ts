import {
  importContentDigest,
  setWorkspaceEntrySource,
  type WorkspaceEntrySource,
  type WorkspaceImportState,
} from '@/features/workspace-fs/sourceIndex'
import type { WorkspacePath } from '@/features/workspace-fs/types'

export async function assertWorkspaceRefreshBaseline(
  source: WorkspaceEntrySource | undefined,
  previousText: string,
): Promise<void> {
  const prior = source?.importState
  if (!prior) return
  if (await importContentDigest(previousText) !== prior.outputDigest) {
    throw new Error('The saved source was edited locally; its content was preserved')
  }
}

export async function buildWorkspaceRefreshImportState(args: {
  previousState?: WorkspaceImportState
  sourceUrl: string
  text: string
  previousText: string
  checkedAt?: number
}): Promise<WorkspaceImportState> {
  return {
    identity: args.previousState?.identity || `url:${new URL(args.sourceUrl).href}`,
    ...(args.previousState?.inputDigest ? { inputDigest: args.previousState.inputDigest } : {}),
    outputDigest: await importContentDigest(args.text),
    checkedAt: args.checkedAt ?? Date.now(),
    status: args.text === args.previousText ? 'unchanged' : 'imported',
    ...(args.previousState?.etag ? { etag: args.previousState.etag } : {}),
    ...(args.previousState?.lastModified ? { lastModified: args.previousState.lastModified } : {}),
  }
}

export async function recordWorkspaceRefreshReceipt(args: {
  path: WorkspacePath
  source: WorkspaceEntrySource | undefined
  sourceUrl: string
  text: string
  previousText: string
}): Promise<void> {
  const importState = await buildWorkspaceRefreshImportState({
    previousState: args.source?.importState,
    sourceUrl: args.sourceUrl,
    text: args.text,
    previousText: args.previousText,
  })
  setWorkspaceEntrySource(args.path, { kind: 'url', url: args.sourceUrl, importState }, { persist: 'sync' })
}
