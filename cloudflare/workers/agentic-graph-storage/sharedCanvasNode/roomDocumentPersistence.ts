import type { SharedNodeStorageLike } from './nodeStorage'
import {
  applyYjsUpdateBase64,
  createCollaborationYDoc,
  encodeCollaborationYDocStateBase64,
  resolveCollaborationDocumentKind,
  type CollaborationDocumentKind,
} from '../../../../grph-shared/src/collaboration/yjsSnapshot'

export type PersistedCanvasRoomDocument = {
  workspaceId: string
  roomId: string
  documentKey: string
  documentKind: CollaborationDocumentKind
  stateBase64: string
  revision: number
  updatedBy: string
  displayName: string
  updatedAtMs: number
}

type RoomDocumentIdentity = {
  storage: SharedNodeStorageLike
  workspaceId: string
  roomId: string
}

type RoomDocumentAuthor = { userId: string; displayName: string; nowMs?: number }

// A Durable Object storage value is limited to 2 MB.
export const ROOM_DOCUMENT_MAX_STATE_BASE64_LENGTH = 1_500_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const roomDocumentKey = (workspaceId: string, roomId: string): string =>
  `room-doc:${workspaceId}:${roomId}`

export const canPublishRoomDocument = (role: string): boolean =>
  role !== 'viewer' && (role === 'editor' || role === 'owner' || role === 'provider-admin')

const seedState = (
  documentKey: string,
  text: string,
): { documentKind: CollaborationDocumentKind; stateBase64: string } => {
  const seed = (documentKind: CollaborationDocumentKind) => ({
    documentKind,
    stateBase64: encodeCollaborationYDocStateBase64(
      createCollaborationYDoc({ documentKey, documentKind, initialText: text }),
    ),
  })
  const documentKind = resolveCollaborationDocumentKind(documentKey) ?? 'markdown'
  try {
    return seed(documentKind)
  } catch {
    // Text that is not valid JSON is merged as plain text.
    return seed('markdown')
  }
}

const writeRoomDocument = async (
  storage: SharedNodeStorageLike,
  record: PersistedCanvasRoomDocument,
): Promise<PersistedCanvasRoomDocument> => {
  if (record.stateBase64.length > ROOM_DOCUMENT_MAX_STATE_BASE64_LENGTH) {
    throw new Error('document is too large for live editing')
  }
  if (typeof storage.put === 'function') {
    await storage.put(roomDocumentKey(record.workspaceId, record.roomId), record)
  }
  return record
}

export const readPersistedRoomDocument = async (
  storage: SharedNodeStorageLike,
  workspaceId: string,
  roomId: string,
): Promise<PersistedCanvasRoomDocument | null> => {
  if (typeof storage.get !== 'function') return null
  const raw = await storage.get(roomDocumentKey(workspaceId, roomId))
  if (!isRecord(raw)) return null
  const documentKey = String(raw.documentKey || '').trim()
  const revision = typeof raw.revision === 'number' && Number.isInteger(raw.revision) && raw.revision >= 1
    ? raw.revision
    : 0
  if (!documentKey || revision < 1) return null
  const base = {
    workspaceId: String(raw.workspaceId || workspaceId),
    roomId: String(raw.roomId || roomId),
    documentKey,
    revision,
    updatedBy: String(raw.updatedBy || ''),
    displayName: String(raw.displayName || 'Room State'),
    updatedAtMs: typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs) ? raw.updatedAtMs : Date.now(),
  }
  const stateBase64 = String(raw.stateBase64 || '')
  if (stateBase64) {
    return { ...base, documentKind: raw.documentKind === 'json' ? 'json' : 'markdown', stateBase64 }
  }
  // A record saved as plain text is converted once, so every peer shares one merge history.
  return writeRoomDocument(storage, { ...base, ...seedState(documentKey, String(raw.text ?? '')) })
}

export const seedRoomDocument = async (
  args: RoomDocumentIdentity & RoomDocumentAuthor & { documentKey: string; text: string },
): Promise<PersistedCanvasRoomDocument> => {
  const existing = await readPersistedRoomDocument(args.storage, args.workspaceId, args.roomId)
  if (existing) return existing
  return writeRoomDocument(args.storage, {
    workspaceId: args.workspaceId,
    roomId: args.roomId,
    documentKey: args.documentKey,
    ...seedState(args.documentKey, args.text),
    revision: 1,
    updatedBy: args.userId,
    displayName: args.displayName,
    updatedAtMs: args.nowMs ?? Date.now(),
  })
}

export const applyRoomDocumentUpdate = async (
  args: RoomDocumentIdentity & RoomDocumentAuthor & { documentKey: string; updateBase64: string },
): Promise<PersistedCanvasRoomDocument> => {
  const existing = await readPersistedRoomDocument(args.storage, args.workspaceId, args.roomId)
  if (!existing || existing.documentKey !== args.documentKey) throw new Error('room document is not available')
  const doc = createCollaborationYDoc({
    documentKey: existing.documentKey,
    documentKind: existing.documentKind,
    initialText: existing.documentKind === 'json' ? '{}' : '',
  })
  applyYjsUpdateBase64({ doc, updateBase64: existing.stateBase64 })
  applyYjsUpdateBase64({ doc, updateBase64: args.updateBase64 })
  return writeRoomDocument(args.storage, {
    ...existing,
    stateBase64: encodeCollaborationYDocStateBase64(doc),
    revision: existing.revision + 1,
    updatedBy: args.userId,
    displayName: args.displayName,
    updatedAtMs: args.nowMs ?? Date.now(),
  })
}
