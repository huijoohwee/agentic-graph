import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { IDBFactory, indexedDB } from 'fake-indexeddb'
import {
  DEFAULT_PERSISTENT_STRATEGY_WORLD_DEFINITION,
  GAME_OS_INDEXED_DB_STORE,
  GameOsError,
  advancePersistentStrategyWorld,
  canonicalGameOsBytes,
  commitGameOsWorldStep,
  commitPendingGameOsWorldOrders,
  createPersistentStrategyWorld,
  explicitlyResetGameOsWorldRecord,
  gameOsDigest,
  openGameOsIndexedDbContinuityStore,
  openGameOsWorld,
  readGameOsWorld,
  sealGameOsWorldEnvelope,
} from '../../dist/game-os/index.js'

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value))
const assertGameOsError = (error, code) => {
  assert.ok(error instanceof GameOsError)
  assert.equal(error.code, code)
  return true
}
const resealContinuity = continuity => {
  const { revision: _revision, ...unsigned } = continuity
  return { ...unsigned, revision: gameOsDigest(unsigned) }
}
const resealEnvelope = envelope => sealGameOsWorldEnvelope({
  worldId: envelope.worldId,
  lease: envelope.lease,
  continuity: resealContinuity(envelope.continuity),
})

class MemoryStore {
  records = new Map()
  async get(worldId) { return clone(this.records.get(worldId) ?? null) }
  async getVersioned(worldId) {
    const value = await this.get(worldId)
    return value ? { value, revision: value.revision } : null
  }
  async compareAndPut(worldId, value, expectedRevision) {
    const current = this.records.get(worldId)
    const matches = expectedRevision === null ? current === undefined : current?.revision === expectedRevision
    if (!matches) return false
    this.records.set(worldId, clone(value))
    return true
  }
  async compareAndDelete(worldId, expectedRevision) {
    if (this.records.get(worldId)?.revision !== expectedRevision) return false
    this.records.delete(worldId)
    return true
  }
  inspect(worldId) { return clone(this.records.get(worldId)) }
  inject(worldId, value) { this.records.set(worldId, clone(value)) }
}

const moveAndClaim = state => {
  const unit = state.units[0]
  const origin = state.territories.find(territory => territory.id === unit.territoryId)
  const territoryId = origin.neighborIds.find(id =>
    state.territories.find(territory => territory.id === id).ownerFactionId !== unit.factionId)
  return [
    { type: 'move-unit', sequence: state.lastOrderSequence + 1,
      factionId: unit.factionId, unitId: unit.id, targetTerritoryId: territoryId },
    { type: 'claim-territory', sequence: state.lastOrderSequence + 2,
      factionId: unit.factionId, unitId: unit.id, territoryId },
  ]
}

const openRawDatabase = databaseName => new Promise((resolve, reject) => {
  const request = indexedDB.open(databaseName, 1)
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(GAME_OS_INDEXED_DB_STORE)) {
      request.result.createObjectStore(GAME_OS_INDEXED_DB_STORE, { keyPath: 'worldId' })
    }
  }
  request.onerror = () => reject(request.error)
  request.onsuccess = () => resolve(request.result)
})

const putRawRecord = async (databaseName, value) => {
  const database = await openRawDatabase(databaseName)
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(GAME_OS_INDEXED_DB_STORE, 'readwrite')
    transaction.objectStore(GAME_OS_INDEXED_DB_STORE).put(value)
    transaction.onerror = () => reject(transaction.error)
    transaction.oncomplete = resolve
  })
  database.close()
}

const deleteRawDatabase = databaseName => new Promise((resolve, reject) => {
  const request = indexedDB.deleteDatabase(databaseName)
  request.onerror = () => reject(request.error)
  request.onblocked = () => reject(new Error(`delete blocked: ${databaseName}`))
  request.onsuccess = resolve
})

describe('Game OS continuity and world hardening contracts', () => {
  test('opaque IndexedDB values remain CAS-repairable while ordinary reads fail typed', async () => {
    const databaseName = `game-os-opaque-contract-${Date.now()}-${Math.random()}`
    const store = await openGameOsIndexedDbContinuityStore({ indexedDB, databaseName })
    const opaqueValues = [null, undefined, [], 7, 'truncated', false]
    try {
      for (const [index, opaqueValue] of opaqueValues.entries()) {
        const worldId = `opaque-${index}`
        const revision = `opaque-revision-${index}`
        await putRawRecord(databaseName, { worldId, revision, value: opaqueValue })
        await assert.rejects(() => store.get(worldId), error => assertGameOsError(error, 'record_malformed'))
        const versioned = await store.getVersioned(worldId, { opaque: true })
        assert.equal(versioned.revision, revision)
        assert.deepEqual(versioned.value, opaqueValue)
        const restored = await explicitlyResetGameOsWorldRecord(store, {
          worldId,
          seed: index,
          sessionId: `repair-${index}`,
          nowMs: index + 1,
          definition: DEFAULT_PERSISTENT_STRATEGY_WORLD_DEFINITION,
        })
        assert.equal(restored.restoredTick, 0)
        assert.equal((await store.get(worldId)).worldId, worldId)
      }
    } finally {
      store.close()
      await deleteRawDatabase(databaseName)
    }
  })

  test('snapshot fallback is candidate-local but tick-zero and sequence anchors remain authoritative', async () => {
    const store = new MemoryStore()
    const opened = await openGameOsWorld(store, {
      worldId: 'snapshot-contract', seed: 'snapshot-seed', sessionId: 'writer', nowMs: 1, leaseTtlMs: 100,
    })
    const first = await commitGameOsWorldStep(store, {
      lease: opened.lease, expectedRevision: opened.restore.continuity.revision,
      orders: moveAndClaim(opened.restore.state), nowMs: 2, snapshotInterval: 1,
    })
    await commitGameOsWorldStep(store, {
      lease: opened.lease, expectedRevision: first.continuity.revision,
      orders: [], nowMs: 3, snapshotInterval: 1,
    })
    const validEnvelope = store.inspect('snapshot-contract')
    const malformedLatest = clone(validEnvelope)
    malformedLatest.continuity.snapshots[2].legacy = true
    store.inject('snapshot-contract', resealEnvelope(malformedLatest))
    const fallback = await readGameOsWorld(store, 'snapshot-contract')
    assert.equal(fallback.restoredSnapshotTick, 1)
    assert.deepEqual(fallback.rejectedSnapshotTicks, [2])

    const damagedTickZero = clone(validEnvelope)
    damagedTickZero.continuity.snapshots[0].state.factions[0].supply += 1
    damagedTickZero.continuity.snapshots[0].stateDigest = gameOsDigest(
      damagedTickZero.continuity.snapshots[0].state,
    )
    store.inject('snapshot-contract', resealEnvelope(damagedTickZero))
    await assert.rejects(() => readGameOsWorld(store, 'snapshot-contract'), error =>
      assertGameOsError(error, 'digest_mismatch'))

    const forgedSequence = clone(validEnvelope)
    const latest = forgedSequence.continuity.snapshots[2]
    latest.state.lastOrderSequence = 0
    latest.stateDigest = gameOsDigest(latest.state)
    forgedSequence.continuity.journal[1].resultStateDigest = latest.stateDigest
    forgedSequence.continuity.committedStateDigest = latest.stateDigest
    store.inject('snapshot-contract', resealEnvelope(forgedSequence))
    await assert.rejects(() => readGameOsWorld(store, 'snapshot-contract'), error =>
      ['digest_mismatch', 'record_malformed'].includes(error.code))
  })

  test('world ordering, deep state validation, and safe-integer arithmetic are fail-closed', () => {
    const canonical = createPersistentStrategyWorld({ worldId: 'canonical-world', seed: 1 })
    const permutedDefinition = clone(DEFAULT_PERSISTENT_STRATEGY_WORLD_DEFINITION)
    permutedDefinition.factions.reverse()
    const fromPermutation = createPersistentStrategyWorld({
      worldId: 'canonical-world', seed: 1, definition: permutedDefinition,
    })
    assert.deepEqual(canonicalGameOsBytes(fromPermutation), canonicalGameOsBytes(canonical))
    const malformedStates = [
      state => state.factions.reverse(),
      state => state.territories.reverse(),
      state => state.territories[0].neighborIds.reverse(),
      state => state.units.reverse(),
      state => { state.units[0].strength = '1' },
    ]
    for (const mutate of malformedStates) {
      const malformed = clone(canonical)
      mutate(malformed)
      assert.throws(() => advancePersistentStrategyWorld(malformed, []), error =>
        assertGameOsError(error, 'input-invalid'))
    }
    const exhaustedTick = clone(canonical)
    exhaustedTick.tick = Number.MAX_SAFE_INTEGER
    assert.throws(() => advancePersistentStrategyWorld(exhaustedTick, []), error =>
      assertGameOsError(error, 'input-invalid'))
    const exhaustedSupply = clone(canonical)
    exhaustedSupply.factions[0].supply = Number.MAX_SAFE_INTEGER
    assert.throws(() => advancePersistentStrategyWorld(exhaustedSupply, []), error =>
      assertGameOsError(error, 'input-invalid'))
  })
})

// Emitted by the original 19f9da8 grph-shared writer after a move and a pending order.
const legacyEnvelope = {
  "continuity": {
    "acceptedOrderJournal": [
      {
        "order": {
          "factionId": "aurora",
          "sequence": 1,
          "targetTerritoryId": "territory-1",
          "type": "move-unit",
          "unitId": "unit-aurora-1"
        },
        "ordinal": 1,
        "schema": "agenticgraph.game-os-accepted-order/v1"
      },
      {
        "order": {
          "factionId": "aurora",
          "sequence": 2,
          "targetTerritoryId": "territory-0",
          "type": "move-unit",
          "unitId": "unit-aurora-1"
        },
        "ordinal": 2,
        "schema": "agenticgraph.game-os-accepted-order/v1"
      }
    ],
    "committedOrderCount": 1,
    "committedStateDigest": "fnv1a32:4f8cdd3e",
    "initialStateDigest": "fnv1a32:86ac42d9",
    "journal": [
      {
        "costRecords": [
          {
            "cache_hits": 0,
            "completion_tokens": 0,
            "estimated_cost_usd": 0,
            "incomplete": false,
            "model": null,
            "prompt_tokens": 0
          }
        ],
        "orders": [
          {
            "factionId": "aurora",
            "sequence": 1,
            "targetTerritoryId": "territory-1",
            "type": "move-unit",
            "unitId": "unit-aurora-1"
          }
        ],
        "priorStateDigest": "fnv1a32:86ac42d9",
        "resultStateDigest": "fnv1a32:4f8cdd3e",
        "schema": "agenticgraph.game-os-journal-entry/v1",
        "tick": 1
      }
    ],
    "revision": "fnv1a32:7da5c72c",
    "schema": "agenticgraph.game-os-continuity/v1",
    "seed": "old-save",
    "snapshots": [
      {
        "schema": "agenticgraph.game-os-snapshot/v1",
        "state": {
          "definition": {
            "economy": {"claimSupplyCost": 2, "supplyAccrualPerOwnedTerritory": 1},
            "factions": [
              {
                "identity": "aurora",
                "startingSupply": 3,
                "startingUnits": [{"identity": "unit-aurora-1", "strength": 1}]
              },
              {
                "identity": "ember",
                "startingSupply": 3,
                "startingUnits": [{"identity": "unit-ember-1", "strength": 1}]
              }
            ],
            "identity": "persistent-strategy-ring-six",
            "map": {"profile": "neutral-ring", "territoryCount": 4, "topology": "ring"},
            "objectives": [{"identity": "control-majority", "kind": "control-territories", "targetTerritoryCount": 4}],
            "schema": "agenticgraph.game-os-world-definition/v1"
          },
          "factions": [{"id": "aurora", "supply": 3}, {"id": "ember", "supply": 3}],
          "lastOrderSequence": 0,
          "schema": "agenticgraph.game-os-world/v1",
          "seed": "old-save",
          "territories": [
            {
              "id": "territory-0",
              "neighborIds": ["territory-1", "territory-3"],
              "ownerFactionId": "aurora"
            },
            {"id": "territory-1", "neighborIds": ["territory-0", "territory-2"], "ownerFactionId": null},
            {"id": "territory-2", "neighborIds": ["territory-1", "territory-3"], "ownerFactionId": "ember"},
            {"id": "territory-3", "neighborIds": ["territory-0", "territory-2"], "ownerFactionId": null}
          ],
          "tick": 0,
          "units": [
            {"factionId": "aurora", "id": "unit-aurora-1", "strength": 1, "territoryId": "territory-0"},
            {"factionId": "ember", "id": "unit-ember-1", "strength": 1, "territoryId": "territory-2"}
          ],
          "worldId": "agenticgraph.game-os-world/v1"
        },
        "stateDigest": "fnv1a32:86ac42d9",
        "tick": 0
      }
    ],
    "worldId": "agenticgraph.game-os-world/v1"
  },
  "lease": {
    "epoch": 1,
    "expiresAtMs": 61,
    "revision": "fnv1a32:6721bb25",
    "schema": "agenticgraph.game-os-lease/v1",
    "sessionId": "writer-v1",
    "worldId": "agenticgraph.game-os-world/v1"
  },
  "revision": "fnv1a32:7bddf6af",
  "schema": "agenticgraph.game-os-envelope/v1",
  "worldId": "agenticgraph.game-os-world/v1"
}

async function seedOriginalDatabase(factory, envelopes) {
  const request = factory.open('agenticgraph-game-os', 1)
  request.onupgradeneeded = () => request.result.createObjectStore(GAME_OS_INDEXED_DB_STORE, { keyPath: 'worldId' })
  const database = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await new Promise((resolve, reject) => {
    const tx = database.transaction(GAME_OS_INDEXED_DB_STORE, 'readwrite')
    for (const value of envelopes) {
      tx.objectStore(GAME_OS_INDEXED_DB_STORE).put({ worldId: value.worldId, revision: value.revision, value })
    }
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
  return database
}

test('the original store preserves its lease, pending order and rollback-readable wire format', async () => {
  const factory = new IDBFactory()
  const original = await seedOriginalDatabase(factory, [legacyEnvelope])
  original.close()
  const options = { indexedDB: factory, legacyStorage: true }
  const [store, reader] = await Promise.all([openGameOsIndexedDbContinuityStore(options), openGameOsIndexedDbContinuityStore(options)])
  try {
    assert.equal(store.databaseName, 'agenticgraph-game-os')
    assert.equal(store.version, 1)
    const id = legacyEnvelope.worldId
    const restored = await readGameOsWorld(reader, id)
    assert.equal(restored.restoredTick, 1)
    assert.equal(restored.state.worldId, id)
    assert.deepEqual(restored.continuity.acceptedOrderJournal.map(row => row.order),
      legacyEnvelope.continuity.acceptedOrderJournal.map(row => row.order))
    assert.equal(restored.continuity.committedOrderCount, 1)
    const args = { worldId: id, seed: restored.state.seed, sessionId: 'new-writer', nowMs: 3, leaseTtlMs: 60 }
    await assert.rejects(openGameOsWorld(store, args), error => assertGameOsError(error, 'lease_lost'))
    const stale = await store.get(id)
    const { lease, restore } = await openGameOsWorld(store, { ...args, nowMs: 62 })
    const next = await commitPendingGameOsWorldOrders(store, { lease, expectedRevision: restore.continuity.revision,
      nowMs: 63 })
    assert.equal(next.continuity.committedOrderCount, 2)
    assert.equal((await readGameOsWorld(reader, id)).restoredTick, 2)
    assert.equal(await reader.compareAndPut(id, stale, stale.revision), false)
    assert.equal(await reader.compareAndDelete(id, stale.revision), false)
    const prior = await seedOriginalDatabase(factory, [])
    try {
      const record = await readRawWorld(prior, id)
      assert.equal(record.value.schema, legacyEnvelope.schema)
      assert.equal(record.value.continuity.journal[0].resultStateDigest, legacyEnvelope.continuity.journal[0].resultStateDigest)
      assert.equal(record.value.continuity.committedOrderCount, 2)
      assert.equal(record.revision, record.value.revision)
    } finally { prior.close() }
  } finally { store.close(); reader.close() }
})

function readRawWorld(database, id) {
  const request = database.transaction(GAME_OS_INDEXED_DB_STORE).objectStore(GAME_OS_INDEXED_DB_STORE).get(id)
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

test('invalid legacy journals refuse reads and CAS mutations without rewriting the source', async () => {
  const factory = new IDBFactory()
  const bad = clone(legacyEnvelope)
  bad.continuity.journal[0].resultStateDigest = 'fnv1a32:00000000'
  bad.continuity = resealContinuity(bad.continuity)
  const damaged = resealContinuity(bad)
  const first = resealContinuity({ ...legacyEnvelope, worldId: 'aaa-first', continuity: null, lease: null })
  const original = await seedOriginalDatabase(factory, [first, damaged])
  const store = await openGameOsIndexedDbContinuityStore({ indexedDB: factory, legacyStorage: true })
  try {
    const ok = await store.get(first.worldId)
    assert.equal(ok.worldId, first.worldId)
    await assert.rejects(store.get(damaged.worldId), error => assertGameOsError(error, 'digest_mismatch'))
    assert.equal(await store.compareAndDelete(damaged.worldId, damaged.revision), false)
    assert.deepEqual((await readRawWorld(original, damaged.worldId)).value, damaged)
    assert.deepEqual((await readRawWorld(original, first.worldId)).value, first)
    const repair = { worldId: damaged.worldId, seed: 'reset', sessionId: 'operator', nowMs: 3,
      definition: DEFAULT_PERSISTENT_STRATEGY_WORLD_DEFINITION }
    await assert.rejects(explicitlyResetGameOsWorldRecord(store, repair), error => assertGameOsError(error, 'lease_lost'))
    assert.equal((await explicitlyResetGameOsWorldRecord(store, { ...repair, nowMs: 62 })).restoredTick, 0)
  } finally { original.close(); store.close() }
})
