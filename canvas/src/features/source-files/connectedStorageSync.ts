import {
  FileSyncEngine,
  FileSyncOutbox,
  FileSyncProviderRegistry,
  type FileSyncReconcilePreview,
  type FileSyncReconcileResult,
} from 'agentic-gateway/transfer/file-sync'
import { getWorkspaceFs } from '@/features/workspace-fs/workspaceFs'
import {
  createFileSyncRelayProvider,
  readRelayCapabilities,
  readStorageRelayRuntimeContext,
  readStorageRuntime,
} from '@/lib/storage/agentic-graph-storage-browser-runtime'
import { readAgenticGraphStorageChatRelayConfig } from '@/lib/storage/agentic-graph-storage-chat-client'
import {
  createAgenticGraphFileSyncLedgerStore,
  createAgenticGraphFileSyncOutboxStore,
} from '@/lib/storage/agentic-graph-storage-engine-adapters'
import { normalizeSourceFileTransferScope } from './sourceFileCloudTransfer'
import { createSourceFilesSyncProvider, isSyncableSourceFile } from './sourceFilesSyncProvider'

export type ConnectedStorage = { providerId: string; label: string }
export type ConnectedStorageSummary = { upload: number; download: number; kept: string[]; failed: string[]; message: string }

/** Google Drive and OneDrive accounts the storage Worker reports; empty when none is ready. */
export const listConnectedStorage = async (): Promise<ConnectedStorage[]> => {
  const capabilities = await readRelayCapabilities(readAgenticGraphStorageChatRelayConfig())
  return capabilities.relayEnabled && capabilities.fileSigningReady
    ? capabilities.fileProviders.map(({ providerId, label }) => ({ providerId, label: label || providerId }))
    : []
}

export const summarizeConnectedStoragePreview = (preview: FileSyncReconcilePreview): ConnectedStorageSummary => {
  const files = preview.items.filter(item => item.action !== 'unchanged')
  const copies = files.filter(item => item.action === 'copy')
  const summary = {
    upload: copies.filter(item => item.direction === 'push').length,
    download: copies.filter(item => item.direction === 'pull').length,
    kept: files.filter(item => item.action === 'conflict').map(item => item.fileKey),
    failed: [],
  }
  return { ...summary, message: preview.complete
    ? `To upload ${summary.upload}; to download ${summary.download}; both versions kept ${summary.kept.length}.`
    : `Could not read every file, so nothing was compared. ${preview.message ?? ''}`.trim() }
}

export const summarizeConnectedStorageResult = (result: FileSyncReconcileResult): ConnectedStorageSummary => {
  const moved = result.outcomes.filter(outcome => outcome.status === 'transferred')
  const summary = {
    upload: moved.filter(outcome => outcome.direction === 'push').length,
    download: moved.filter(outcome => outcome.direction === 'pull').length,
    kept: result.outcomes.filter(outcome => outcome.status === 'conflict').map(outcome => outcome.fileKey),
    failed: result.outcomes.filter(outcome => outcome.status === 'error').map(outcome => outcome.fileKey),
  }
  return { ...summary, message: `Uploaded ${summary.upload}; downloaded ${summary.download}; both versions kept ${summary.kept.length}; failed ${summary.failed.length}.` }
}

let running = false

export const runConnectedStorageSync = async (args: {
  providerId: string
  prefix: string
  preview: boolean
}): Promise<ConnectedStorageSummary> => {
  if (running) throw new Error('A storage sync is already running.')
  running = true
  try {
    const context = await readStorageRelayRuntimeContext()
    const providers = new FileSyncProviderRegistry()
    providers.register(createFileSyncRelayProvider(context, args.providerId))
    // Source Files keep their own history, separate from the agent file cache.
    const workspaceId = `${context.workspaceId}:source-files`
    const engine = new FileSyncEngine({
      workspaceId,
      cacheProvider: createSourceFilesSyncProvider(await getWorkspaceFs()),
      providers,
      ledger: createAgenticGraphFileSyncLedgerStore(context.persistence),
      outbox: new FileSyncOutbox(createAgenticGraphFileSyncOutboxStore(context.persistence, workspaceId)),
      runtime: readStorageRuntime,
    })
    const options = {
      prefix: normalizeSourceFileTransferScope(args.prefix).replace(/^\/+/, ''),
      filter: isSyncableSourceFile,
    }
    return args.preview
      ? summarizeConnectedStoragePreview(await engine.previewReconcile(args.providerId, options))
      : summarizeConnectedStorageResult(await engine.reconcile(args.providerId, options))
  } finally {
    running = false
  }
}
