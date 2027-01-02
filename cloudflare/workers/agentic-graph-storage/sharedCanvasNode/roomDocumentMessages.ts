import type { SharedNodeStorageLike } from './nodeStorage'
import {
  applyRoomDocumentUpdate,
  canPublishRoomDocument,
  seedRoomDocument,
  type PersistedCanvasRoomDocument,
} from './roomDocumentPersistence'

const readString = (record: Record<string, unknown>, key: string): string =>
  String(record[key] || '').trim()

export const toRoomDocumentStateMessage = (document: PersistedCanvasRoomDocument): Record<string, unknown> => {
  const { workspaceId, roomId, documentKey, documentKind, stateBase64, revision } = document
  return { type: 'document.state', workspaceId, roomId, documentKey, documentKind, stateBase64, revision }
}

/** Handles `document.seed` and `document.update` from one room peer. */
export const handleRoomDocumentMessage = async (args: {
  storage: SharedNodeStorageLike
  attachment: { workspaceId: string; roomId: string; userId: string; displayName: string; role: string }
  payload: Record<string, unknown>
  reply: (body: unknown) => void
  broadcast: (body: unknown, excludeSender: boolean) => void
}): Promise<void> => {
  const { attachment, payload } = args
  if (!canPublishRoomDocument(attachment.role)) {
    args.reply({ type: 'error', code: 'forbidden', error: 'viewer role cannot publish document updates' })
    return
  }
  const documentKey = readString(payload, 'documentKey')
  if (!documentKey) {
    args.reply({ type: 'error', error: 'missing document key for room sync' })
    return
  }
  const identity = {
    storage: args.storage,
    workspaceId: attachment.workspaceId,
    roomId: attachment.roomId,
    documentKey,
    userId: attachment.userId,
    displayName: attachment.displayName,
  }
  const updateId = readString(payload, 'updateId')
  try {
    if (payload.type === 'document.seed') {
      const seeded = await seedRoomDocument({ ...identity, text: String(payload.text || '') })
      args.broadcast(toRoomDocumentStateMessage(seeded), false)
      return
    }
    const updateBase64 = readString(payload, 'updateBase64')
    const updated = await applyRoomDocumentUpdate({ ...identity, updateBase64 })
    args.reply({ type: 'document.ack', updateId })
    args.broadcast({ type: 'document.updated', peerId: attachment.userId, documentKey, updateBase64, revision: updated.revision }, true)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'document update failed'
    args.reply({ type: 'document.rejected', updateId, error: message })
  }
}
