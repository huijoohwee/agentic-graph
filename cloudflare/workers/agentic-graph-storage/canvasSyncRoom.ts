import {
  AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID,
  AGENTIC_OS_STORAGE_API_VERSION,
  type AgenticGraphCanvasRoomPeerRecord,
  type AgenticGraphCanvasRoomStatusResponse,
  type AgenticGraphStorageChatRole,
} from './contract'
import {
  SharedCanvasNodeStore,
  type SharedNodeStorageLike,
} from './sharedCanvasNode/nodeStorage'
import {
  handleSharedNodeRoomMessage,
  isSharedNodeRoomMessage,
} from './sharedCanvasNode/nodeRoomDispatch'
import {
  applyRoomDocumentUpdate,
  canPublishRoomDocument,
  readPersistedRoomDocument,
  seedRoomDocument,
  type PersistedCanvasRoomDocument,
} from './sharedCanvasNode/roomDocumentPersistence'
import { resolveSharedNodeConfig, type SharedNodeRuntimeEnv } from './sharedCanvasNode/nodeRuntimeConfig'
import {
  readAcceptedTravelMutation,
  supportsTravelMutationOutbox,
  supportsTravelMutationOutboxTransaction,
  TravelMutationOutbox,
  type TravelMutationOutboxStorage,
} from './sharedCanvasNode/travelMutationOutbox'
const jsonHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: jsonHeaders })
const CANVAS_ROOM_INTERNAL_HEADERS = {
  workspaceId: 'x-agentic-graph-room-workspace-id',
  roomId: 'x-agentic-graph-room-id',
  userId: 'x-agentic-graph-user-id',
  sessionId: 'x-agentic-graph-session-id',
  devicePrincipalId: 'x-agentic-graph-device-principal-id',
  displayName: 'x-agentic-graph-user-display-name',
  role: 'x-agentic-graph-room-role',
  membershipId: 'x-agentic-graph-room-membership-id',
  transactionSide: 'x-agentic-graph-room-transaction-side',
} as const
const readJsonBody = async (request: Request): Promise<Record<string, unknown> | null> => {
  try {
    const value = await request.json()
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null
  } catch {
    return null
  }
}
const readString = (record: Record<string, unknown>, key: string): string =>
  String(record[key] || '').trim()
const readHeaderString = (request: Request, key: string): string =>
  String(request.headers.get(key) || '').trim()
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const isChatRole = (value: string): value is AgenticGraphStorageChatRole =>
  value === 'viewer' || value === 'editor' || value === 'owner' || value === 'provider-admin'
const isTransactionSide = (value: string): value is 'shopper' | 'merchant' =>
  value === 'shopper' || value === 'merchant'
const isWebSocketUpgrade = (request: Request): boolean =>
  String(request.headers.get('upgrade') || '').trim().toLowerCase() === 'websocket'
const parseWebSocketMessage = (message: string): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(message)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}
type AgenticGraphCanvasRoomSocketLike = WebSocket & {
  serializeAttachment?: (value: unknown) => void
  deserializeAttachment?: () => unknown
}
type CanvasRoomConnectionAttachment = {
  workspaceId: string
  roomId: string
  userId: string
  sessionId: string
  devicePrincipalId: string | null
  displayName: string
  role: AgenticGraphStorageChatRole
  membershipId: string | null
  transactionSide: 'shopper' | 'merchant' | null
  joinedAt: number
  caretLine: number | null
  runtimeDevice: string | null
  runtimeInstanceId: string | null
}
type RuntimeIdentityChallenge = {
  sessionId: string
  challenge: string
  issuedAtMs: number
  expiresAtMs: number
}
const RUNTIME_IDENTITY_ATTESTATION_SCHEMA = 'agentic-graph-runtime-identity-attestation/v1'
const RUNTIME_IDENTITY_CHALLENGE_TTL_MS = 60_000
const RUNTIME_IDENTITY_CHALLENGE_RENEWAL_WINDOW_MS = 10_000
const SHA256_PATTERN = /^[0-9a-f]{64}$/
type CanvasRoomAssetRecord = Record<string, unknown> & {
  workspaceId: string
  roomId: string
  artifactId: string
  contentHash: string
}
type WebSocketPairCtor = new () => {
  0: AgenticGraphCanvasRoomSocketLike
  1: AgenticGraphCanvasRoomSocketLike
}
type AgenticGraphDurableObjectStateLike = {
  storage: SharedNodeStorageLike | TravelMutationOutboxStorage
  acceptWebSocket?: (socket: WebSocket) => void
  getWebSockets?: () => WebSocket[]
}
export class AgenticGraphCanvasSyncRoom {
  private readonly state: AgenticGraphDurableObjectStateLike
  private readonly env: SharedNodeRuntimeEnv
  private sharedNodes: SharedCanvasNodeStore | null = null
  private travelMutationOutbox: TravelMutationOutbox | null = null
  private runtimeIdentityChallenge: RuntimeIdentityChallenge | null = null
  constructor(state: AgenticGraphDurableObjectStateLike, env: SharedNodeRuntimeEnv = {}) {
    this.state = state
    this.env = env
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/connect') {
      return this.handleConnect(request)
    }
    if (url.pathname === '/status') {
      return this.handleStatus(request)
    }
    if (url.pathname === '/asset-sync') {
      return this.handleAssetSync(request)
    }
    return json(404, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'canvas room route not found' })
  }
  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    if (typeof message !== 'string') return
    const payload = parseWebSocketMessage(message)
    if (!payload) {
      this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, { type: 'error', error: 'invalid room message payload' })
      return
    }
    const attachment = this.readAttachment(ws as AgenticGraphCanvasRoomSocketLike)
    if (!attachment) {
      this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, { type: 'error', error: 'missing room attachment' })
      return
    }
    if (payload.type === 'ping') {
      this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, { type: 'pong', ts: Date.now() })
      return
    }
    if (payload.type === 'runtime.identity.challenge.request') {
      if (attachment.roomId !== AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID) {
        this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, { type: 'error', error: 'runtime identity challenge requires the dedicated identity room' })
        return
      }
      this.broadcastRuntimeIdentityChallenge()
      return
    }
    if (payload.type === 'runtime.identity.attestation') {
      this.acceptRuntimeIdentityAttestation(ws as AgenticGraphCanvasRoomSocketLike, attachment, payload.attestation)
      return
    }
    if (attachment.roomId === AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID) {
      this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, { type: 'error', error: 'identity room accepts attestation messages only' })
      return
    }
    if (isSharedNodeRoomMessage(payload.type)) {
      const sharedNodeStore = this.resolveSharedNodeStore()
      if (!sharedNodeStore) {
        this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, {
          type: 'node.delta.rejected',
          rejection: { code: 'configuration-missing', fieldPath: 'sharedNode', reason: 'shared node runtime configuration is missing' },
        })
        return
      }
      await handleSharedNodeRoomMessage({
        store: sharedNodeStore,
        socket: ws as AgenticGraphCanvasRoomSocketLike,
        attachment,
        payload,
        broadcastJson: body => this.broadcastJson(body),
        onAccepted: async (accepted, storage) => {
          if (!readAcceptedTravelMutation(accepted)) return
          const outbox = this.resolveTravelMutationOutbox()
          if (!outbox) throw new Error('travel-mutation-outbox-storage-unavailable')
          if (!supportsTravelMutationOutboxTransaction(storage)) {
            throw new Error('travel-mutation-outbox-transaction-unavailable')
          }
          await outbox.enqueueAcceptedAtomically(accepted, storage)
        },
      })
      return
    }
    if (payload.type === 'presence.update') {
      const caretLineRaw = payload.caretLine
      const nextDisplayName = readString(payload, 'displayName') || attachment.displayName
      const caretLine = typeof caretLineRaw === 'number' && Number.isFinite(caretLineRaw)
        ? Math.max(0, Math.floor(caretLineRaw))
        : null
      const nextAttachment: CanvasRoomConnectionAttachment = {
        ...attachment,
        displayName: nextDisplayName,
        caretLine,
      }
      this.writeAttachment(ws as AgenticGraphCanvasRoomSocketLike, nextAttachment)
      this.broadcastJson({
        type: 'presence.updated',
        peer: this.toPeerRecord(nextAttachment),
      })
      return
    }
    if (payload.type === 'document.seed' || payload.type === 'document.update') {
      await this.handleDocumentMessage(ws as AgenticGraphCanvasRoomSocketLike, attachment, payload)
      return
    }
    if (payload.type === 'asset.latest.request') {
      const latestAsset = await this.readLatestAsset(attachment.workspaceId, attachment.roomId)
      this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, {
        type: 'asset.latest',
        asset: latestAsset,
      })
      return
    }
    this.sendJson(ws as AgenticGraphCanvasRoomSocketLike, { type: 'error', error: 'unsupported room message type' })
  }
  async alarm(): Promise<void> {
    const outbox = this.resolveTravelMutationOutbox()
    if (!outbox) throw new Error('travel-mutation-outbox-storage-unavailable')
    await outbox.drain()
  }
  webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): void {
    const attachment = this.readAttachment(ws as AgenticGraphCanvasRoomSocketLike)
    if (attachment) {
      this.broadcastJson({
        type: 'peer.left',
        peer: this.toPeerRecord(attachment),
        runtimeDevice: attachment.runtimeDevice,
        runtimeInstanceId: attachment.runtimeInstanceId,
        authenticatedDevicePrincipalId: attachment.devicePrincipalId,
        authenticatedSessionId: attachment.sessionId,
      }, ws)
    }
  }
  private async handleConnect(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return json(405, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'unsupported canvas room connect method' })
    }
    if (!isWebSocketUpgrade(request)) {
      return json(426, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'canvas room connect requires websocket upgrade' })
    }
    if (typeof this.state.acceptWebSocket !== 'function') {
      return json(500, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'canvas room websocket accept is unavailable' })
    }
    const attachment = this.readConnectionAttachment(request)
    if (!attachment) {
      return json(401, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'missing authenticated canvas room identity' })
    }
    if (
      attachment.roomId === AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID
      && this.listSockets().some(socket => {
        const existing = this.readAttachment(socket)
        return existing?.sessionId === attachment.sessionId
          && existing.devicePrincipalId !== attachment.devicePrincipalId
      })
    ) {
      return json(409, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'authenticated session is already bound to another device principal' })
    }
    const WebSocketPairClass = (globalThis as typeof globalThis & { WebSocketPair: WebSocketPairCtor }).WebSocketPair
    const webSocketPair = new WebSocketPairClass()
    const client = webSocketPair[0]
    const server = webSocketPair[1]
    this.state.acceptWebSocket(server)
    this.writeAttachment(server, attachment)
    const isIdentityRoom = attachment.roomId === AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID
    const latestAsset = isIdentityRoom ? null : await this.readLatestAsset(attachment.workspaceId, attachment.roomId)
    const persistedDoc = isIdentityRoom ? null : await readPersistedRoomDocument(this.state.storage, attachment.workspaceId, attachment.roomId)
    this.sendJson(server, { type: 'room.connected', workspaceId: attachment.workspaceId, roomId: attachment.roomId, peer: this.toPeerRecord(attachment), hasPersistedDocument: Boolean(persistedDoc), revision: persistedDoc?.revision ?? 0 })
    this.sendJson(server, { type: 'room.roster', peers: this.listPeers() })
    if (persistedDoc) {
      this.sendJson(server, this.toDocumentStateMessage(persistedDoc))
    }
    if (latestAsset) {
      this.sendJson(server, { type: 'asset.latest', asset: latestAsset })
    }
    this.broadcastJson({
      type: 'peer.joined',
      peer: this.toPeerRecord(attachment),
    }, server)
    return new Response(null, {
      status: 101,
      webSocket: client,
    } as ResponseInit & { webSocket: WebSocket })
  }
  private toDocumentStateMessage(document: PersistedCanvasRoomDocument): Record<string, unknown> {
    const { workspaceId, roomId, documentKey, documentKind, stateBase64, revision } = document
    return { type: 'document.state', workspaceId, roomId, documentKey, documentKind, stateBase64, revision }
  }
  private async handleDocumentMessage(
    socket: AgenticGraphCanvasRoomSocketLike,
    attachment: CanvasRoomConnectionAttachment,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const updateId = readString(payload, 'updateId')
    if (!canPublishRoomDocument(attachment.role)) {
      this.sendJson(socket, { type: 'error', code: 'forbidden', error: 'viewer role cannot publish document updates' })
      return
    }
    const documentKey = readString(payload, 'documentKey')
    if (!documentKey) {
      this.sendJson(socket, { type: 'error', error: 'missing document key for room sync' })
      return
    }
    const identity = {
      storage: this.state.storage,
      workspaceId: attachment.workspaceId,
      roomId: attachment.roomId,
      documentKey,
      userId: attachment.userId,
      displayName: attachment.displayName,
    }
    try {
      if (payload.type === 'document.seed') {
        const seeded = await seedRoomDocument({ ...identity, text: String(payload.text || '') })
        this.broadcastJson(this.toDocumentStateMessage(seeded))
        return
      }
      const updateBase64 = readString(payload, 'updateBase64')
      const updated = await applyRoomDocumentUpdate({ ...identity, updateBase64 })
      this.sendJson(socket, { type: 'document.ack', updateId })
      this.broadcastJson({ type: 'document.updated', peerId: attachment.userId, documentKey, updateBase64, revision: updated.revision }, socket)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'document update failed'
      this.sendJson(socket, { type: 'document.rejected', updateId, error: message })
    }
  }
  private async handleStatus(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return json(405, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'unsupported canvas room status method' })
    }
    const workspaceId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.workspaceId)
      || String(new URL(request.url).searchParams.get('workspaceId') || '').trim()
    const roomId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.roomId)
      || String(new URL(request.url).searchParams.get('roomId') || '').trim()
    if (!workspaceId || !roomId) {
      return json(400, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'workspaceId and roomId are required for canvas room status' })
    }
    const latestAssetKey = await this.readLatestAssetKey(workspaceId, roomId)
    const response: AgenticGraphCanvasRoomStatusResponse = {
      ok: true,
      apiVersion: AGENTIC_OS_STORAGE_API_VERSION,
      workspaceId,
      roomId,
      activePeerCount: this.listPeers().length,
      latestAssetKey,
      peers: this.listPeers(),
    }
    return json(200, response)
  }
  private async handleAssetSync(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return json(405, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'unsupported canvas room route method' })
    }
    const body = await readJsonBody(request)
    if (!body) {
      return json(400, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'invalid canvas room asset payload' })
    }
    const workspaceId = readString(body, 'workspaceId')
    const roomId = readString(body, 'roomId')
    const artifactId = readString(body, 'artifactId')
    const contentHash = readString(body, 'contentHash')
    if (!workspaceId || !roomId || !artifactId || !contentHash) {
      return json(400, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'missing canvas room asset identity' })
    }
    if (roomId === AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID) {
      return json(409, { ok: false, apiVersion: AGENTIC_OS_STORAGE_API_VERSION, error: 'identity room cannot persist assets' })
    }
    const assetRecord: CanvasRoomAssetRecord = {
      ...body,
      workspaceId,
      roomId,
      artifactId,
      contentHash,
    }
    const storageKey = `asset:${workspaceId}:${roomId}:${artifactId}`
    await this.state.storage.put(storageKey, assetRecord)
    await this.state.storage.put(`asset-latest:${workspaceId}:${roomId}`, storageKey)
    this.broadcastJson({
      type: 'asset.synced',
      asset: assetRecord,
    })
    return json(200, {
      ok: true,
      apiVersion: AGENTIC_OS_STORAGE_API_VERSION,
      workspaceId,
      roomId,
      artifactId,
    })
  }
  private readConnectionAttachment(request: Request): CanvasRoomConnectionAttachment | null {
    const workspaceId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.workspaceId)
    const roomId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.roomId)
    const userId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.userId)
    const sessionId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.sessionId)
    const devicePrincipalId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.devicePrincipalId)
    const displayName = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.displayName)
    const roleRaw = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.role)
    const membershipId = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.membershipId)
    const transactionSide = readHeaderString(request, CANVAS_ROOM_INTERNAL_HEADERS.transactionSide)
    if (
      !workspaceId
      || !roomId
      || !userId
      || !sessionId
      || !displayName
      || !isChatRole(roleRaw)
      || (roomId === AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID && !SHA256_PATTERN.test(devicePrincipalId))
    ) return null
    return {
      workspaceId,
      roomId,
      userId,
      sessionId,
      devicePrincipalId: devicePrincipalId || null,
      displayName,
      role: roleRaw,
      membershipId: membershipId || null,
      transactionSide: isTransactionSide(transactionSide) ? transactionSide : null,
      joinedAt: Date.now(),
      caretLine: null,
      runtimeDevice: null,
      runtimeInstanceId: null,
    }
  }
  private readAttachment(socket: AgenticGraphCanvasRoomSocketLike): CanvasRoomConnectionAttachment | null {
    if (typeof socket.deserializeAttachment !== 'function') return null
    const value = socket.deserializeAttachment()
    if (!isRecord(value)) return null
    const roleRaw = readString(value, 'role')
    const workspaceId = readString(value, 'workspaceId')
    const roomId = readString(value, 'roomId')
    const userId = readString(value, 'userId')
    const sessionId = readString(value, 'sessionId')
    const devicePrincipalId = readString(value, 'devicePrincipalId')
    const displayName = readString(value, 'displayName')
    const membershipId = readString(value, 'membershipId')
    const transactionSide = readString(value, 'transactionSide')
    const joinedAtRaw = value.joinedAt
    const caretLineRaw = value.caretLine
    if (!workspaceId || !roomId || !userId || !sessionId || !displayName || !isChatRole(roleRaw)) return null
    return {
      workspaceId,
      roomId,
      userId,
      sessionId,
      devicePrincipalId: SHA256_PATTERN.test(devicePrincipalId) ? devicePrincipalId : null,
      displayName,
      role: roleRaw,
      membershipId: membershipId || null,
      transactionSide: isTransactionSide(transactionSide) ? transactionSide : null,
      joinedAt: typeof joinedAtRaw === 'number' && Number.isFinite(joinedAtRaw) ? joinedAtRaw : Date.now(),
      caretLine: typeof caretLineRaw === 'number' && Number.isFinite(caretLineRaw) ? caretLineRaw : null,
      runtimeDevice: readString(value, 'runtimeDevice') || null,
      runtimeInstanceId: readString(value, 'runtimeInstanceId') || null,
    }
  }
  private broadcastRuntimeIdentityChallenge(): void {
    const nowMs = Date.now()
    if (
      !this.runtimeIdentityChallenge
      || this.runtimeIdentityChallenge.expiresAtMs - nowMs <= RUNTIME_IDENTITY_CHALLENGE_RENEWAL_WINDOW_MS
    ) {
      this.runtimeIdentityChallenge = {
        sessionId: AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID,
        challenge: globalThis.crypto.randomUUID(),
        issuedAtMs: nowMs,
        expiresAtMs: nowMs + RUNTIME_IDENTITY_CHALLENGE_TTL_MS,
      }
    }
    this.broadcastJson({
      type: 'runtime.identity.challenge',
      ...this.runtimeIdentityChallenge,
    })
  }
  private acceptRuntimeIdentityAttestation(
    socket: AgenticGraphCanvasRoomSocketLike,
    attachment: CanvasRoomConnectionAttachment,
    value: unknown,
  ): void {
    if (attachment.roomId !== AGENTIC_OS_RUNTIME_IDENTITY_ROOM_ID) {
      this.sendJson(socket, { type: 'error', error: 'runtime identity attestation requires the dedicated identity room' })
      return
    }
    if (!this.runtimeIdentityChallenge || this.runtimeIdentityChallenge.expiresAtMs <= Date.now()) {
      this.sendJson(socket, { type: 'error', error: 'runtime identity challenge is missing or expired' })
      return
    }
    if (!isRecord(value)) {
      this.sendJson(socket, { type: 'error', error: 'runtime identity attestation payload is invalid' })
      return
    }
    if (!attachment.devicePrincipalId) {
      this.sendJson(socket, { type: 'error', error: 'authenticated device principal is unavailable' })
      return
    }
    const identity = isRecord(value.identity) ? value.identity : null
    const runtimeDevice = identity ? readString(identity, 'device') : ''
    const runtimeInstanceId = readString(value, 'runtimeInstanceId')
    const identityDigest = readString(value, 'identityDigest')
    if (
      readString(value, 'schema') !== RUNTIME_IDENTITY_ATTESTATION_SCHEMA
      || readString(value, 'sessionId') !== this.runtimeIdentityChallenge.sessionId
      || readString(value, 'challenge') !== this.runtimeIdentityChallenge.challenge
      || !runtimeDevice
      || !runtimeInstanceId
      || !SHA256_PATTERN.test(identityDigest)
    ) {
      this.sendJson(socket, { type: 'error', error: 'runtime identity attestation does not match the active challenge' })
      return
    }
    if (
      (attachment.runtimeDevice && attachment.runtimeDevice !== runtimeDevice)
      || (attachment.runtimeInstanceId && attachment.runtimeInstanceId !== runtimeInstanceId)
    ) {
      this.sendJson(socket, { type: 'error', error: 'runtime identity cannot change within an authenticated room session' })
      return
    }
    this.writeAttachment(socket, {
      ...attachment,
      runtimeDevice,
      runtimeInstanceId,
    })
    this.broadcastJson({
      type: 'runtime.identity.attested',
      authenticatedPeerId: attachment.userId,
      authenticatedSessionId: attachment.sessionId,
      authenticatedDevicePrincipalId: attachment.devicePrincipalId,
      attestation: value,
    })
  }
  private resolveSharedNodeStore(): SharedCanvasNodeStore | null {
    if (this.sharedNodes) return this.sharedNodes
    const config = resolveSharedNodeConfig(this.env)
    if (!config) return null
    this.sharedNodes = new SharedCanvasNodeStore({ storage: this.state.storage, config })
    return this.sharedNodes
  }
  private resolveTravelMutationOutbox(): TravelMutationOutbox | null {
    if (this.travelMutationOutbox) return this.travelMutationOutbox
    if (!supportsTravelMutationOutbox(this.state.storage)) return null
    this.travelMutationOutbox = new TravelMutationOutbox({ storage: this.state.storage, env: this.env })
    return this.travelMutationOutbox
  }
  private writeAttachment(socket: AgenticGraphCanvasRoomSocketLike, attachment: CanvasRoomConnectionAttachment): void {
    if (typeof socket.serializeAttachment === 'function') {
      socket.serializeAttachment(attachment)
    }
  }
  private listSockets(): AgenticGraphCanvasRoomSocketLike[] {
    if (typeof this.state.getWebSockets !== 'function') return []
    return this.state.getWebSockets() as AgenticGraphCanvasRoomSocketLike[]
  }
  private listPeers(): AgenticGraphCanvasRoomPeerRecord[] {
    return this.listSockets()
      .map(socket => this.readAttachment(socket))
      .filter((value): value is CanvasRoomConnectionAttachment => value !== null)
      .map(peer => this.toPeerRecord(peer))
      .sort((left, right) => left.displayName.localeCompare(right.displayName))
  }
  private toPeerRecord(attachment: CanvasRoomConnectionAttachment): AgenticGraphCanvasRoomPeerRecord {
    return {
      userId: attachment.userId,
      displayName: attachment.displayName,
      role: attachment.role,
      joinedAt: attachment.joinedAt,
      caretLine: attachment.caretLine,
    }
  }
  private async readLatestAssetKey(workspaceId: string, roomId: string): Promise<string | null> {
    if (typeof this.state.storage.get !== 'function') return null
    const value = await this.state.storage.get(`asset-latest:${workspaceId}:${roomId}`)
    const normalized = String(value || '').trim()
    return normalized || null
  }
  private async readLatestAsset(workspaceId: string, roomId: string): Promise<CanvasRoomAssetRecord | null> {
    if (typeof this.state.storage.get !== 'function') return null
    const latestAssetKey = await this.readLatestAssetKey(workspaceId, roomId)
    if (!latestAssetKey) return null
    const value = await this.state.storage.get(latestAssetKey)
    return isRecord(value) ? value as CanvasRoomAssetRecord : null
  }
  private sendJson(socket: AgenticGraphCanvasRoomSocketLike, body: unknown): void {
    try {
      socket.send(JSON.stringify(body))
    } catch {
      // Socket may have closed between roster enumeration and send; ignore.
    }
  }
  private broadcastJson(body: unknown, excludeSocket?: WebSocket): void {
    for (const socket of this.listSockets()) {
      if (excludeSocket && socket === excludeSocket) continue
      this.sendJson(socket, body)
    }
  }
}
