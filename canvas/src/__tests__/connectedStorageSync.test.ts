import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  FileSyncEngine,
  FileSyncOutbox,
  FileSyncProviderRegistry,
  createInMemoryFileSyncOutboxStore,
  type FileSyncLedgerRecord,
  type FileSyncProvider,
} from 'agentic-gateway/transfer/file-sync'
import { EditorWorkspaceSelect } from '@/components/toolbar/EditorWorkspaceSelect'
import { summarizeConnectedStoragePreview, summarizeConnectedStorageResult } from '@/features/source-files/connectedStorageSync'
import { createSourceFilesSyncProvider, isSyncableSourceFile } from '@/features/source-files/sourceFilesSyncProvider'
import { createMemoryWorkspaceFs } from '@/features/workspace-fs/workspaceFsMemory'
import {
  readWorkspaceCloudSyncEnabledSetting,
  readWorkspaceSeedSyncEnabledSetting,
  writeWorkspaceCloudSyncEnabledSetting,
} from '@/lib/workspace/workspaceStoreSyncSettings'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

export async function testConnectedStorageSyncsSourceFilesBothWays() {
  const fs = createMemoryWorkspaceFs(), drive = createMemoryWorkspaceFs()
  const ledger = new Map<string, FileSyncLedgerRecord>()
  const remote: FileSyncProvider = {
    ...createSourceFilesSyncProvider(drive), providerId: 'google-drive', backend: 'google-drive', target: 'external-file-storage',
  }
  const providers = new FileSyncProviderRegistry()
  assert.equal(providers.register(remote).status, 'registered')
  const engine = new FileSyncEngine({
    workspaceId: 'w:source-files', cacheProvider: createSourceFilesSyncProvider(fs), providers,
    ledger: { get: async (_w, _p, key) => ledger.get(key) ?? null, put: async record => { ledger.set(record.fileKey, record) } },
    outbox: new FileSyncOutbox(createInMemoryFileSyncOutboxStore()), runtime: () => 'dev',
  })
  const options = { prefix: 'notes', filter: isSyncableSourceFile }
  await fs.createFolder({ parentPath: '/', name: 'notes', mirrorToHost: false })
  await fs.createFile({ parentPath: '/notes', name: 'mine.md', text: '# Mine 保留', mirrorToHost: false })
  await fs.createFile({ parentPath: '/notes', name: 'both.md', text: 'local', mirrorToHost: false })
  await fs.createFile({ parentPath: '/', name: 'outside.md', text: 'not in scope', mirrorToHost: false })
  await drive.createFolder({ parentPath: '/', name: 'notes', mirrorToHost: false })
  await drive.createFolder({ parentPath: '/notes', name: 'deep', mirrorToHost: false })
  await drive.createFile({ parentPath: '/notes/deep', name: 'theirs.md', text: '# Theirs', mirrorToHost: false })
  await drive.createFile({ parentPath: '/notes', name: 'both.md', text: 'drive', mirrorToHost: false })

  const preview = summarizeConnectedStoragePreview(await engine.previewReconcile('google-drive', options))
  assert.equal(await fs.readFileText('/notes/deep/theirs.md'), null)
  assert.deepEqual(preview.kept, ['notes/both.md'])
  const result = summarizeConnectedStorageResult(await engine.reconcile('google-drive', options))
  assert.deepEqual(result.failed, [])
  assert.deepEqual([result.upload, result.download, result.kept], [preview.upload, preview.download, preview.kept])
  assert.equal(await drive.readFileText('/notes/mine.md'), '# Mine 保留')
  assert.equal(await fs.readFileText('/notes/deep/theirs.md'), '# Theirs')
  assert.equal(await fs.readFileText('/notes/both.md'), 'local')
  assert.equal(await drive.readFileText('/notes/both.md'), 'drive')
  assert.equal(await drive.readFileText('/outside.md'), null)

  await drive.writeFileText('/notes/mine.md', '# Edited in Drive', { mirrorToHost: false })
  await fs.deleteEntry('/notes/deep/theirs.md', { mirrorToHost: false })
  const second = summarizeConnectedStorageResult(await engine.reconcile('google-drive', options))
  assert.equal(await fs.readFileText('/notes/mine.md'), '# Edited in Drive')
  assert.equal(await drive.readFileText('/notes/deep/theirs.md'), '# Theirs')
  assert.deepEqual(second.kept, ['notes/both.md', 'notes/deep/theirs.md'])
}

export async function testToolbarAndSettingsShareOneStorageSyncSwitch() {
  const dom = initJsdomHarness()
  const previous = readWorkspaceCloudSyncEnabledSetting()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    writeWorkspaceCloudSyncEnabledSetting(false)
    const docsRefresh = readWorkspaceSeedSyncEnabledSetting()
    await act(async () => { root.render(React.createElement(EditorWorkspaceSelect, { iconSizeClass: 'h-4 w-4', iconStrokeWidth: 2 })) })
    const find = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Storage Sync:"]')
    if (!find()) await act(async () => { container.querySelector('button')?.click() })
    const button = find()
    assert.ok(button, 'expected the Storage Sync switch in the Workspace menu')
    assert.equal(button.getAttribute('aria-pressed'), 'false')
    await act(async () => { button.click() })
    assert.equal(readWorkspaceCloudSyncEnabledSetting(), true)
    assert.equal(readWorkspaceSeedSyncEnabledSetting(), docsRefresh)
    await act(async () => { writeWorkspaceCloudSyncEnabledSetting(false) })
    assert.equal(find()?.getAttribute('aria-pressed'), 'false')
  } finally {
    await act(async () => { root.unmount() })
    writeWorkspaceCloudSyncEnabledSetting(previous)
    container.remove()
    dom.restore()
  }
}
