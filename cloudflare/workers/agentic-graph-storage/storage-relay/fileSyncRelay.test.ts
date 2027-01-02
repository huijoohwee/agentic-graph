import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  computeFileSyncQuickXor,
  computeFileSyncSha256,
  type FileStorageProvider,
} from 'agentic-gateway/connectors/file-storage'
import { FileSyncProviderRegistry } from './fileSyncProviderRegistry'
import { createFileSyncRelayHandler } from './fileSyncRelay'
import { GoogleDriveFileSyncProvider } from 'agentic-gateway/connectors/file-storage'
import { OneDriveFileSyncProvider } from 'agentic-gateway/connectors/file-storage'
import { createGoogleStorageRelayAccessToken } from 'agentic-gateway/connectors/file-storage'
import { StorageRelayOpaqueTokenCodec } from './storageRelayOpaqueToken'
import {
  StorageRelayError,
  StorageRelayOperation,
  type StorageRelayAuthHooks,
  type StorageRelayFetch,
} from './storageRelaySafety'

const activeEditorHooks: StorageRelayAuthHooks<{ userId: string }> = {
  async authenticate() {
    return { userId: 'user-1' }
  },
  async authorizeMembership() {
    return { role: 'editor', status: 'active' }
  },
}

test('relay seals provider IDs and withholds trash authority until listing completes', async () => {
  let trashCount = 0
  const fakeProvider: FileStorageProvider = {
    providerType: 'google-drive',
    async listPage() {
      return {
        entries: [{
          resourceId: 'raw-provider-item-id',
          parentResourceId: 'raw-provider-root-id',
          name: 'document.md',
          kind: 'file',
          size: 4,
          versionTag: 'google-version:1',
          hash: { algorithm: 'sha256', value: 'a'.repeat(64) },
          mimeType: 'text/markdown',
        }],
        nextCursor: 'raw-provider-next-page',
        incomplete: false,
      }
    },
    async read() {
      throw new Error('not used')
    },
    async createDirectory() {
      throw new Error('not used')
    },
    async writeFile() {
      throw new Error('not used')
    },
    async trash() {
      trashCount += 1
    },
  }
  const registry = new FileSyncProviderRegistry([{
    providerId: 'google-workspace',
    workspaceId: 'workspace-1',
    label: 'Google Workspace',
    rootKey: 'workspace-root',
    rootResourceId: 'raw-provider-root-id',
    provider: fakeProvider,
  }])
  const handler = createFileSyncRelayHandler({
    env: { AGENTIC_OS_STORAGE_DEV_REMOTE_RELAY_ENABLED: 'true' },
    authHooks: activeEditorHooks,
    registry,
    tokenCodec: new StorageRelayOpaqueTokenCodec({
      secret: 'test-secret-with-at-least-sixteen-characters',
    }),
  })
  const listResponse = await handler(new Request('http://localhost/api/storage/file-sync/relay', {
    method: 'POST',
    headers: {
      authorization: 'Bearer local-session',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      apiVersion: 'agentic-graph-storage-relay/v1',
      workspaceId: 'workspace-1',
      providerId: 'google-workspace',
      action: 'list',
    }),
  }))
  assert.equal(listResponse.status, 200)
  const listText = await listResponse.text()
  assert.equal(listText.includes('raw-provider-item-id'), false)
  assert.equal(listText.includes('raw-provider-next-page'), false)
  const page = JSON.parse(listText) as {
    entries: Array<{ entryKey: string; versionTag: string }>
    listingFence: string | null
    incomplete: boolean
  }
  assert.equal(page.incomplete, true)
  assert.equal(page.listingFence, null)

  const trashResponse = await handler(new Request('http://localhost/api/storage/file-sync/relay', {
    method: 'POST',
    headers: {
      authorization: 'Bearer local-session',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      apiVersion: 'agentic-graph-storage-relay/v1',
      workspaceId: 'workspace-1',
      providerId: 'google-workspace',
      action: 'trash',
      entryKey: page.entries[0]?.entryKey,
      expectedVersion: page.entries[0]?.versionTag,
      listingFence: null,
    }),
  }))
  assert.equal(trashResponse.status, 400)
  assert.equal(trashCount, 0)
})
