import {
  acknowledgeAgenticGraphCollaborationUpdate,
  enqueueAgenticGraphCollaborationUpdate,
  listAgenticGraphCollaborationUpdates,
} from '@/lib/storage/agentic-graph-storage-db'
import { createRoomDocumentReplica } from './roomDocumentReplica'

type RoomDocumentSessionArgs = {
  workspaceId: string
  documentKey: string
  /** Returns false when the room is not connected; the update then stays queued. */
  send: (body: Record<string, unknown>) => boolean
  readEditorText: () => string
  applyEditorText: (text: string) => void
  onError: (message: string) => void
}

const normalizeString = (value: unknown): string => String(value || '').trim()

export const createStorageRoomDocumentSession = (args: RoomDocumentSessionArgs) => {
  const { workspaceId, documentKey } = args
  let replica: ReturnType<typeof createRoomDocumentReplica> | null = null
  let canPublish = false
  let seededText: string | null = null
  let clientSeq = Date.now() * 1_000
  let queue: Promise<void> = Promise.resolve()
  // Room messages and local edits run in arrival order.
  const enqueue = (task: () => Promise<void> | void): Promise<void> => {
    queue = queue.then(task).catch(error => {
      args.onError(error instanceof Error ? error.message : 'Collaboration room sync failed')
    })
    return queue
  }

  const sendUpdate = (updateId: string, updateBase64: string) => {
    args.send({ type: 'document.update', documentKey, updateId, updateBase64 })
  }

  const publishEditorText = async (text: string): Promise<void> => {
    if (!replica) return
    if (!canPublish) {
      replica.noteShown(text)
      return
    }
    const updateBase64 = replica.readLocalEdit(text)
    const refreshed = replica.readEditorRefresh()
    if (refreshed !== null) args.applyEditorText(refreshed)
    if (!updateBase64) return
    clientSeq += 1
    const updateId = `collab:${globalThis.crypto.randomUUID()}`
    const createdAtMs = Date.now()
    await enqueueAgenticGraphCollaborationUpdate({
      updateId,
      roomId: documentKey,
      workspaceId,
      documentKey,
      provider: 'durable-object',
      clientSeq,
      updateBase64,
      attemptCount: 0,
      acknowledgedAtMs: null,
      createdAtMs,
      updatedAtMs: createdAtMs,
    })
    sendUpdate(updateId, updateBase64)
  }

  const receiveState = async (message: Record<string, unknown>): Promise<void> => {
    const stateBase64 = normalizeString(message.stateBase64)
    if (!stateBase64) return
    if (replica) {
      replica.applyRemote(stateBase64)
    } else {
      const queued = canPublish
        ? (await listAgenticGraphCollaborationUpdates(workspaceId, documentKey))
          .filter(update => update.provider === 'durable-object' && update.acknowledgedAtMs === null)
          .sort((left, right) => left.clientSeq - right.clientSeq)
        : []
      const editorText = args.readEditorText()
      const documentKind = message.documentKind === 'json' ? 'json' : 'markdown'
      const createReplica = (shownText: string) => createRoomDocumentReplica({
        documentKey,
        documentKind,
        stateBase64,
        queuedUpdates: queued.map(update => update.updateBase64),
        editorText: shownText,
      })
      // The peer that seeded the room may have kept typing while the room replied.
      const seeded = seededText !== null ? createReplica(seededText) : null
      const isOwnSeed = seeded !== null && seeded.text() === seededText
      replica = isOwnSeed ? seeded : createReplica(editorText)
      for (const update of queued) sendUpdate(update.updateId, update.updateBase64)
      if (isOwnSeed && editorText !== seededText) {
        await publishEditorText(editorText)
        return
      }
      if (editorText !== replica!.text()) args.applyEditorText(replica!.text())
      return
    }
    const refreshed = replica.readEditorRefresh()
    if (refreshed !== null) args.applyEditorText(refreshed)
  }

  return {
    documentKey,
    documentKind: () => replica?.documentKind ?? null,
    connected: (room: { role: string; hasPersistedDocument: boolean }): void => {
      canPublish = room.role !== 'viewer'
      if (room.hasPersistedDocument || !canPublish) return
      seededText = args.readEditorText()
      args.send({ type: 'document.seed', documentKey, text: seededText })
    },
    receive: (message: Record<string, unknown>): Promise<void> => enqueue(async () => {
      if (message.type === 'document.ack') {
        await acknowledgeAgenticGraphCollaborationUpdate(normalizeString(message.updateId))
        return
      }
      if (message.type === 'document.rejected') {
        await acknowledgeAgenticGraphCollaborationUpdate(normalizeString(message.updateId))
        args.onError(normalizeString(message.error) || 'Collaboration update was rejected')
        return
      }
      if (normalizeString(message.documentKey) !== documentKey) return
      if (message.type === 'document.state') {
        await receiveState(message)
        return
      }
      if (message.type === 'document.updated' && replica) {
        replica.applyRemote(normalizeString(message.updateBase64))
        const refreshed = replica.readEditorRefresh()
        if (refreshed !== null) args.applyEditorText(refreshed)
      }
    }),
    editorChanged: (text: string): Promise<void> => enqueue(() => publishEditorText(text)),
  }
}
