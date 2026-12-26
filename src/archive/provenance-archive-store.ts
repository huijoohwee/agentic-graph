import { DurableObject } from 'cloudflare:workers'

// One object per bundle. Rows are insert-only, so an archived outcome never changes.
export class ProvenanceArchiveStore extends DurableObject<TravelCommerceEnv> {
  constructor(ctx: DurableObjectState, env: TravelCommerceEnv) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS provenance_archive (
        cascade_id TEXT PRIMARY KEY,
        digest TEXT NOT NULL,
        body TEXT NOT NULL
      )`)
    })
  }

  put(cascadeId: string, digest: string, body: string): 'written' | 'idempotent' | 'conflict' {
    const existing = this.digestOf(cascadeId)
    if (existing !== null) return existing === digest ? 'idempotent' : 'conflict'
    this.ctx.storage.sql.exec('INSERT INTO provenance_archive (cascade_id, digest, body) VALUES (?, ?, ?)',
      cascadeId, digest, body)
    return 'written'
  }

  digestOf(cascadeId: string): string | null {
    return this.ctx.storage.sql.exec<{ digest: string }>(
      'SELECT digest FROM provenance_archive WHERE cascade_id = ?', cascadeId).toArray()[0]?.digest ?? null
  }

  read(cascadeId: string): string | null {
    return this.ctx.storage.sql.exec<{ body: string }>(
      'SELECT body FROM provenance_archive WHERE cascade_id = ?', cascadeId).toArray()[0]?.body ?? null
  }
}
