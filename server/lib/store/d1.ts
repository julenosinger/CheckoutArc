import type { TreasuryChoice } from '../../../shared/treasury.js'
import type { OrderStatus } from '../../../shared/types.js'
import type { Order, Store, WebhookLog } from './types.js'

/**
 * Cloudflare D1 (SQLite) store. Structural types only, so the server code does
 * not need @cloudflare/workers-types (which would leak Bun types into the browser build).
 */
interface D1Result {
  success: boolean
  meta: { changes: number }
}
interface D1PreparedStatement {
  bind(...params: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>
  run(): Promise<D1Result>
  all<T = Record<string, unknown>>(): Promise<D1Result & { results: T[] }>
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement
}

interface OrderRow {
  data: string
  updated_at: number
}
interface EventRow {
  id: string
  type: string
  payment_id: string | null
  outcome: string
  received_at: number
}

const parseOrder = (data: string): Order => JSON.parse(data) as Order

// Mirrors migrations/0001_init.sql and 0002_treasury.sql. Kept here too so the schema exists even if
// migrations were not applied yet (idempotent, runs on every cold start).
// Split into individual statements: D1's exec() does not split multi-statement strings.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS treasury_preferences (
      scope TEXT PRIMARY KEY,
      revision INTEGER NOT NULL,
      account_id TEXT
    )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id         TEXT PRIMARY KEY,
    reference  TEXT NOT NULL,
    status     TEXT NOT NULL,
    payment_id TEXT,
    data       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS orders_reference_idx ON orders (reference)`,
  `CREATE INDEX IF NOT EXISTS orders_payment_idx ON orders (payment_id)`,
  `CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS webhook_events (
    id          TEXT PRIMARY KEY,
    type        TEXT NOT NULL,
    payment_id  TEXT,
    outcome     TEXT NOT NULL,
    received_at INTEGER NOT NULL
  )`,
]

export class D1Store implements Store {
  readonly kind = 'd1'

  constructor(private readonly db: D1Database) {}

  async getPreference(scope: string) {
    const row = await this.db.prepare('SELECT revision, account_id FROM treasury_preferences WHERE scope = ?').bind(scope).first<{ revision: number; account_id: string | null }>()
    return row ? { revision: row.revision, accountId: row.account_id } : null
  }

  async savePreference(scope: string, choice: TreasuryChoice) {
    const result = choice.revision === 0
      ? await this.db.prepare('INSERT INTO treasury_preferences (scope, revision, account_id) VALUES (?, 1, ?) ON CONFLICT (scope) DO NOTHING').bind(scope, choice.accountId).run()
      : await this.db.prepare('UPDATE treasury_preferences SET account_id = ?, revision = revision + 1 WHERE scope = ? AND revision = ?').bind(choice.accountId, scope, choice.revision).run()
    return result.meta.changes === 1
  }

  async init(): Promise<void> {
    for (const statement of SCHEMA) {
      await this.db.prepare(statement).run()
    }
  }

  async create(o: Order): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT INTO orders (id, reference, status, payment_id, data, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
           SELECT 1 FROM orders WHERE reference = ? AND status IN ('open','processing','paid')
         )`,
      )
      .bind(o.id, o.reference, o.status, o.paymentId, JSON.stringify(o), o.createdAt, o.updatedAt, o.reference)
      .run()
    return result.meta.changes === 1
  }

  async get(id: string): Promise<Order | null> {
    const row = await this.db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first<OrderRow>()
    return row ? parseOrder(row.data) : null
  }

  async update(id: string, fn: (order: Order) => Order | void): Promise<Order | null> {
    // D1/SQLite has no SELECT ... FOR UPDATE, so we use optimistic concurrency:
    // updated_at changes on every write, a stale reader's UPDATE affects 0 rows and we retry.
    // This mirrors the row lock the Postgres store uses for the webhook/poll race.
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await this.db.prepare('SELECT data, updated_at FROM orders WHERE id = ?').bind(id).first<OrderRow>()
      if (!row) return null
      const draft = parseOrder(row.data)
      const next = fn(draft) ?? draft
      next.updatedAt = Math.max(Date.now(), row.updated_at + 1)
      const res = await this.db
        .prepare(
          'UPDATE orders SET status = ?, payment_id = ?, reference = ?, data = ?, updated_at = ? WHERE id = ? AND updated_at = ?',
        )
        .bind(next.status, next.paymentId, next.reference, JSON.stringify(next), next.updatedAt, id, row.updated_at)
        .run()
      if (res.meta.changes > 0) return next
    }
    throw new Error('store.update: too much contention on order ' + id)
  }

  async findByPayoutQuote(quoteId: string): Promise<Order | null> {
    const rows = await this.db.prepare("SELECT data FROM orders WHERE json_extract(data, '$.pixPayout.quoteId') = ? LIMIT 2")
      .bind(quoteId).all<OrderRow>()
    return rows.results.length === 1 ? parseOrder(rows.results[0].data) : null
  }

  async findByPayment(paymentId: string): Promise<Order | null> {
    const row = await this.db
      .prepare('SELECT data FROM orders WHERE payment_id = ? LIMIT 1')
      .bind(paymentId)
      .first<OrderRow>()
    return row ? parseOrder(row.data) : null
  }

  async findByReference(reference: string): Promise<Order | null> {
    const row = await this.db
      .prepare(`SELECT data FROM orders WHERE reference = ? AND status IN ('open','processing','paid')
        ORDER BY CASE status WHEN 'paid' THEN 0 WHEN 'processing' THEN 1 ELSE 2 END, created_at DESC LIMIT 1`)
      .bind(reference)
      .first<OrderRow>()
    return row ? parseOrder(row.data) : null
  }

  async list(opts: { limit: number; status?: OrderStatus }): Promise<Order[]> {
    const rows = opts.status
      ? await this.db
          .prepare('SELECT data FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT ?')
          .bind(opts.status, opts.limit)
          .all<OrderRow>()
      : await this.db.prepare('SELECT data FROM orders ORDER BY created_at DESC LIMIT ?').bind(opts.limit).all<OrderRow>()
    return rows.results.map((r) => parseOrder(r.data))
  }

  async hasEvent(id: string): Promise<boolean> {
    return Boolean(await this.db.prepare('SELECT 1 FROM webhook_events WHERE id = ?').bind(id).first())
  }

  async recordEvent(e: WebhookLog): Promise<boolean> {
    const res = await this.db
      .prepare(
        'INSERT INTO webhook_events (id, type, payment_id, outcome, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
      )
      .bind(e.id, e.type, e.paymentId, e.outcome, e.receivedAt)
      .run()
    return res.meta.changes > 0
  }

  async setEventOutcome(id: string, outcome: string): Promise<void> {
    await this.db.prepare('UPDATE webhook_events SET outcome = ? WHERE id = ?').bind(outcome, id).run()
  }

  async listEvents(limit: number): Promise<WebhookLog[]> {
    const rows = await this.db
      .prepare('SELECT id, type, payment_id, outcome, received_at FROM webhook_events ORDER BY received_at DESC LIMIT ?')
      .bind(limit)
      .all<EventRow>()
    return rows.results.map((r) => ({ id: r.id, type: r.type, paymentId: r.payment_id, outcome: r.outcome, receivedAt: r.received_at }))
  }
}
