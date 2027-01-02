import assert from 'node:assert/strict'
import { createStorageRoomDocumentSession } from '@/features/collaboration/storageRoomDocumentSession'
import { __resetAgenticGraphStorageDbForTests, listAgenticGraphCollaborationUpdates } from '@/lib/storage/agentic-graph-storage-db'
import { AgenticGraphCanvasSyncRoom } from '../../../cloudflare/workers/agentic-graph-storage/canvasSyncRoom'

type Message = Record<string, unknown>

const DOCUMENT_KEY = 'docs/shared.md'
const WORKSPACE_ID = 'kgws:room-test'

const settle = async () => {
  for (let index = 0; index < 20; index += 1) await new Promise<void>(resolve => globalThis.setTimeout(resolve, 0))
}

/** The Durable Object itself, with in-memory storage and in-process sockets. */
const createRoom = (stored: Map<string, unknown> = new Map()) => {
  const sockets: Array<{ send: (value: string) => void }> = []
  const room = new AgenticGraphCanvasSyncRoom({
    storage: {
      get: async (key: string) => stored.get(key),
      put: async (key: string, value: unknown) => void stored.set(key, value),
    } as never,
    acceptWebSocket: () => undefined,
    getWebSockets: () => sockets as never,
  })

  const join = (userId: string, initialText: string, role = 'editor') => {
    // `delivering` false holds room messages back, as a slow network would.
    const client = { text: initialText, online: true, delivering: true, held: [] as Message[], errors: [] as string[] }
    let attachment: unknown = null
    const deliver = (message: Message) => {
      if (message.type === 'room.connected') {
        session.connected({ role, hasPersistedDocument: message.hasPersistedDocument === true })
      }
      if (String(message.type).startsWith('document.')) void session.receive(message)
      if (message.type === 'error') client.errors.push(String(message.error))
    }
    const socket = {
      send: (value: string) => {
        if (!client.online) return
        const message = JSON.parse(value) as Message
        if (client.delivering) deliver(message)
        else client.held.push(message)
      },
      deserializeAttachment: () => attachment,
      serializeAttachment: (value: unknown) => {
        attachment = value
      },
    }
    const send = (body: Message): boolean => {
      if (!client.online) return false
      void room.webSocketMessage(socket as never, JSON.stringify(body))
      return true
    }
    const startSession = () => createStorageRoomDocumentSession({
      workspaceId: WORKSPACE_ID,
      documentKey: DOCUMENT_KEY,
      send,
      readEditorText: () => client.text,
      applyEditorText: text => {
        client.text = text
        void session.editorChanged(text)
      },
      onError: message => client.errors.push(message),
    })
    let session = startSession()
    const connect = async () => {
      const scope = globalThis as Record<string, unknown>
      const previousPair = scope.WebSocketPair
      scope.WebSocketPair = class {
        0 = {}
        1 = socket
      }
      sockets.push(socket)
      try {
        await room.fetch(new Request('https://storage.example/connect', {
          headers: {
            upgrade: 'websocket',
            'x-agentic-graph-room-workspace-id': WORKSPACE_ID,
            'x-agentic-graph-room-id': DOCUMENT_KEY,
            'x-agentic-graph-user-id': userId,
            'x-agentic-graph-session-id': `session:${userId}`,
            'x-agentic-graph-user-display-name': userId,
            'x-agentic-graph-room-role': role,
          },
        }))
      } catch {
        // Node cannot construct the 101 upgrade response; the room has already joined the socket.
      } finally {
        scope.WebSocketPair = previousPair
      }
      await settle()
    }
    return Object.assign(client, {
      connect,
      type: async (text: string) => {
        client.text = text
        void session.editorChanged(text)
        await settle()
      },
      release: async () => {
        client.delivering = true
        client.held.splice(0).forEach(deliver)
        await settle()
      },
      disconnect: () => {
        client.online = false
        sockets.splice(sockets.indexOf(socket), 1)
      },
      reconnect: async () => {
        client.online = true
        session = startSession()
        await connect()
      },
    })
  }
  return { join, stored }
}

export async function testStorageRoomMergesConcurrentEdits() {
  await __resetAgenticGraphStorageDbForTests()
  const room = createRoom()
  const ada = room.join('ada', 'middle')
  await ada.connect()
  const bo = room.join('bo', 'stale local copy')
  await bo.connect()
  assert.equal(bo.text, 'middle', 'a joiner takes the room text')

  // Bo types before Ada's edit has reached Bo.
  bo.delivering = false
  await ada.type('Ada middle')
  await bo.type('middle Bo')
  await bo.release()
  assert.equal(ada.text, 'Ada middle Bo')
  assert.equal(bo.text, 'Ada middle Bo')
  assert.deepEqual([...ada.errors, ...bo.errors], [])
}

export async function testStorageRoomMergesEditsMadeOffline() {
  await __resetAgenticGraphStorageDbForTests()
  const room = createRoom()
  const ada = room.join('ada', 'middle')
  await ada.connect()
  const bo = room.join('bo', 'middle')
  await bo.connect()

  bo.disconnect()
  await bo.type('middle Bo')
  await ada.type('Ada middle')
  assert.equal((await listAgenticGraphCollaborationUpdates(WORKSPACE_ID, DOCUMENT_KEY)).length, 1, 'the offline edit is queued')

  await bo.reconnect()
  assert.equal(ada.text, 'Ada middle Bo')
  assert.equal(bo.text, 'Ada middle Bo')
  assert.equal((await listAgenticGraphCollaborationUpdates(WORKSPACE_ID, DOCUMENT_KEY)).length, 0, 'acknowledged edits leave the queue')
}

export async function testStorageRoomRefusesViewerEdits() {
  await __resetAgenticGraphStorageDbForTests()
  const room = createRoom()
  const ada = room.join('ada', 'owner text')
  await ada.connect()
  const viewer = room.join('vi', 'owner text', 'viewer')
  await viewer.connect()

  await viewer.type('viewer change')
  assert.equal(ada.text, 'owner text')
  await ada.type('owner text, revised')
  assert.equal(viewer.text, 'owner text, revised')
}

export async function testStorageRoomConvertsSavedPlainTextOnce() {
  await __resetAgenticGraphStorageDbForTests()
  const key = `room-doc:${WORKSPACE_ID}:${DOCUMENT_KEY}`
  const room = createRoom(new Map([[key, { documentKey: DOCUMENT_KEY, text: 'saved before', revision: 3 }]]))
  const ada = room.join('ada', 'local copy')
  await ada.connect()
  const bo = room.join('bo', 'local copy')
  await bo.connect()
  await ada.type('saved before, then edited')
  assert.equal(bo.text, 'saved before, then edited')
  const stored = room.stored.get(key) as { stateBase64?: string; revision?: number }
  assert.ok(stored.stateBase64)
  assert.equal(stored.revision, 4)
}
