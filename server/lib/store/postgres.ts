import type { TreasuryChoice } from '../../../shared/treasury.js'
import type { OrderStatus } from '../../../shared/types.js'
import type { Order, Store, WebhookLog } from './types.js'

type Sql = import('postgres').Sql

interface OrderRow {
  data: Order | string
}
interface EventRow {
  id: string
  type: string
  payment_id: string | null
  outcome: string
  received_at: string | number
}

const parse = (row: OrderRow): Order => (typeof row.data === 'string' ? (JSON.parse(row.data) as Order) : row.data)

/**
 * PostgreSQL store, built on the `postgres` driver so it runs on Bun and on Vercel's Node runtime.
 * Works with Supabase and Neon: use the POOLED connection string as DATABASE_URL.
 * The full order lives in a JSONB column; hot lookups (status, payment id, reference) are indexed columns
 * kept in sync on every write.
 *
 * The `postgres` package is imported lazily (dynamic import) so the Cloudflare Worker bundle
 * never pulls in its Node TCP/TLS dependencies — on Workers, D1 is used instead.
 */
export class PostgresStore implements Store {
  readonly kind = 'postgres'
  private readonly sqlPromise: Promise<Sql>

  constructor(url: string) {
    this.sqlPromise = (async () => {
      const { default: postgres } = await import('postgres')
      return postgres(url, {
        // Serverless instances open their own connections: keep the pool small and let idle ones go.
        max: Number(process.env.DATABASE_POOL_MAX ?? 3),
        idle_timeout: 20,
        connect_timeout: 15,
        // Transaction-mode poolers (Supabase :6543, PgBouncer) do not support prepared statements.
        prepare: false,
        onnotice: () => undefined, // "relation already exists, skipping" from CREATE ... IF NOT EXISTS
      })
    })()
  }

  private async sql(): Promise<Sql> {
    return this.sqlPromise
  }

  async getPreference(scope: string) {
    const sql = await this.sql()
    const [row] = await sql<{ revision: number; account_id: string | null }[]>`SELECT revision, account_id FROM treasury_preferences WHERE scope = ${scope}`
    return row ? { revision: row.revision, accountId: row.account_id } : null
  }

  async savePreference(scope: string, choice: TreasuryChoice) {
    const sql = await this.sql()
    const rows = choice.revision === 0
      ? await sql`INSERT INTO treasury_preferences (scope, revision, account_id) VALUES (${scope}, 1, ${choice.accountId}) ON CONFLICT (scope) DO NOTHING RETURNING revision`
      : await sql`UPDATE treasury_preferences SET account_id = ${choice.accountId}, revision = revision + 1 WHERE scope = ${scope} AND revision = ${choice.revision} RETURNING revision`
    return rows.length === 1
  }

  async init(): Promise<void> {
    const sql = await this.sql()
    await sql`CREATE TABLE IF NOT EXISTS treasury_preferences (
        scope TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        account_id TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS orders (
        id          TEXT PRIMARY KEY,
        reference   TEXT NOT NULL,
        status      TEXT NOT NULL,
        payment_id  TEXT,
        data        JSONB NOT NULL,
        created_at  BIGINT NOT NULL,
        updated_at  BIGINT NOT NULL
      )`
    await sql`CREATE INDEX IF NOT EXISTS orders_reference_idx ON orders (reference)`
    await sql`CREATE INDEX IF NOT EXISTS orders_payment_idx ON orders (payment_id)`
    await sql`CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status, created_at DESC)`
    await sql`
      CREATE TABLE IF NOT EXISTS webhook_events (
        id          TEXT PRIMARY KEY,
        type        TEXT NOT NULL,
        payment_id  TEXT,
        outcome     TEXT NOT NULL,
        received_at BIGINT NOT NULL
      )`
  }

  async create(o: Order): Promise<boolean> {
    const sql = await this.sql()
    return sql.begin('isolation level read committed', async (tx) => {
      // Wait before taking the INSERT snapshot, even across different server instances.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${o.reference}, 0))`
      const inserted = await tx`
        INSERT INTO orders (id, reference, status, payment_id, data, created_at, updated_at)
        SELECT ${o.id}, ${o.reference}, ${o.status}, ${o.paymentId}, ${JSON.stringify(o)}::jsonb, ${o.createdAt}, ${o.updatedAt}
        WHERE NOT EXISTS (
          SELECT 1 FROM orders WHERE reference = ${o.reference} AND status IN ('open','processing','paid')
        ) RETURNING id`
      return inserted.length === 1
    })
  }

  async get(id: string): Promise<Order | null> {
    const sql = await this.sql()
    const rows = await sql<OrderRow[]>`SELECT data FROM orders WHERE id = ${id}`
    return rows[0] ? parse(rows[0]) : null
  }

  async update(id: string, fn: (order: Order) => Order | void): Promise<Order | null> {
    const sql = await this.sql()
    // Row lock: a webhook and a status poll can race on the same order, even across serverless instances.
    const result = await sql.begin(async (tx) => {
      const rows = await tx<OrderRow[]>`SELECT data FROM orders WHERE id = ${id} FOR UPDATE`
      if (!rows[0]) return null
      const draft = parse(rows[0])
      const next = fn(draft) ?? draft
      await tx`
        UPDATE orders
           SET status = ${next.status}, payment_id = ${next.paymentId}, reference = ${next.reference},
               data = ${JSON.stringify(next)}::jsonb, updated_at = ${next.updatedAt}
         WHERE id = ${id}`
      return next
    })
    return result as Order | null
  }

  async findByPayoutQuote(quoteId: string): Promise<Order | null> {
    const sql = await this.sql()
    const rows = await sql<OrderRow[]>`SELECT data FROM orders WHERE data->'pixPayout'->>'quoteId' = ${quoteId} LIMIT 2`
    return rows.length === 1 ? parse(rows[0]) : null
  }

  async findByPayment(paymentId: string): Promise<Order | null> {
    const sql = await this.sql()
    const rows = await sql<OrderRow[]>`SELECT data FROM orders WHERE payment_id = ${paymentId} LIMIT 1`
    return rows[0] ? parse(rows[0]) : null
  }

  async findByReference(reference: string): Promise<Order | null> {
    const sql = await this.sql()
    const rows = await sql<OrderRow[]>`SELECT data FROM orders WHERE reference = ${reference} AND status IN ('open','processing','paid')
      ORDER BY CASE status WHEN 'paid' THEN 0 WHEN 'processing' THEN 1 ELSE 2 END, created_at DESC LIMIT 1`
    return rows[0] ? parse(rows[0]) : null
  }

  async list(opts: { limit: number; status?: OrderStatus }): Promise<Order[]> {
    const sql = await this.sql()
    const rows = opts.status
      ? await sql<OrderRow[]>`SELECT data FROM orders WHERE status = ${opts.status} ORDER BY created_at DESC LIMIT ${opts.limit}`
      : await sql<OrderRow[]>`SELECT data FROM orders ORDER BY created_at DESC LIMIT ${opts.limit}`
    return rows.map(parse)
  }

  async hasEvent(id: string): Promise<boolean> {
    const sql = await this.sql()
    const rows = await sql`SELECT 1 FROM webhook_events WHERE id = ${id}`
    return rows.length > 0
  }

  async recordEvent(e: WebhookLog): Promise<boolean> {
    const sql = await this.sql()
    const rows = await sql<{ id: string }[]>`
      INSERT INTO webhook_events (id, type, payment_id, outcome, received_at)
      VALUES (${e.id}, ${e.type}, ${e.paymentId}, ${e.outcome}, ${e.receivedAt})
      ON CONFLICT (id) DO NOTHING
      RETURNING id`
    return rows.length > 0
  }

  async setEventOutcome(id: string, outcome: string): Promise<void> {
    const sql = await this.sql()
    await sql`UPDATE webhook_events SET outcome = ${outcome} WHERE id = ${id}`
  }

  async listEvents(limit: number): Promise<WebhookLog[]> {
    const sql = await this.sql()
    const rows = await sql<EventRow[]>`SELECT id, type, payment_id, outcome, received_at FROM webhook_events ORDER BY received_at DESC LIMIT ${limit}`
    return rows.map((r) => ({ id: r.id, type: r.type, paymentId: r.payment_id, outcome: r.outcome, receivedAt: Number(r.received_at) }))
  }
}
