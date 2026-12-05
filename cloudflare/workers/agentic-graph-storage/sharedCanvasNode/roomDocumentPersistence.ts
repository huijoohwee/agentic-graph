import type { SharedNodeStorageLike } from './nodeStorage'

export type PersistedCanvasRoomDocument = {
  workspaceId: string
  roomId: string
  documentKey: string
  text: string
  revision: number
  updatedBy: string
  displayName: string
  updatedAtMs: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const roomDocumentKey = (workspaceId: string, roomId: string): string =>
  `room-doc:${workspaceId}:${roomId}`

export const canPublishRoomDocument = (role: string): boolean =>
  role !== 'viewer' && (role === 'editor' || role === 'owner' || role === 'provider-admin')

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
  return {
    workspaceId: String(raw.workspaceId || workspaceId),
    roomId: String(raw.roomId || roomId),
    documentKey,
    text: String(raw.text ?? ''),
    revision,
    updatedBy: String(raw.updatedBy || ''),
    displayName: String(raw.displayName || 'Room State'),
    updatedAtMs: typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs) ? raw.updatedAtMs : Date.now(),
  }
}

export const persistRoomDocumentUpdate = async (args: {
  storage: SharedNodeStorageLike
  workspaceId: string
  roomId: string
  documentKey: string
  text: string
  userId: string
  displayName: string
  nowMs?: number
}): Promise<PersistedCanvasRoomDocument> => {
  const existing = await readPersistedRoomDocument(args.storage, args.workspaceId, args.roomId)
  const next: PersistedCanvasRoomDocument = {
    workspaceId: args.workspaceId,
    roomId: args.roomId,
    documentKey: args.documentKey,
    text: args.text,
    revision: (existing?.revision ?? 0) + 1,
    updatedBy: args.userId,
    displayName: args.displayName,
    updatedAtMs: args.nowMs ?? Date.now(),
  }
  if (typeof args.storage.put === 'function') {
    await args.storage.put(roomDocumentKey(args.workspaceId, args.roomId), next)
  }
  return next
}
