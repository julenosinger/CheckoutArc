import { SQL } from 'bun'
import type { OrderStatus } from '../../../shared/types'
import type { Order, Store, WebhookLog } from './types'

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
 * PostgreSQL store (works with Supabase too: use its connection string as DATABASE_URL).
 * The full order lives in a JSONB column; hot lookups (status, payment id, reference)
 * are indexed columns kept in sync on every write.
 */
export class PostgresStore implements Store {
  readonly kind = 'postgres'
  private readonly sql: SQL

  constructor(url: string) {
    this.sql = new SQL(url)
  }

  async init(): Promise<void> {
    const sql = this.sql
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

  async create(o: Order): Promise<void> {
    await this.sql`
      INSERT INTO orders (id, reference, status, payment_id, data, created_at, updated_at)
      VALUES (${o.id}, ${o.reference}, ${o.status}, ${o.paymentId}, ${JSON.stringify(o)}::jsonb, ${o.createdAt}, ${o.updatedAt})`
  }

  async get(id: string): Promise<Order | null> {
    const rows = (await this.sql`SELECT data FROM orders WHERE id = ${id}`) as OrderRow[]
    return rows[0] ? parse(rows[0]) : null
  }

  async update(id: string, fn: (order: Order) => Order | void): Promise<Order | null> {
    // Row lock: a webhook and a status poll can race on the same order.
    return (await this.sql.begin(async (tx) => {
      const rows = (await tx`SELECT data FROM orders WHERE id = ${id} FOR UPDATE`) as OrderRow[]
      if (!rows[0]) return null
      const draft = parse(rows[0])
      const next = fn(draft) ?? draft
      await tx`
        UPDATE orders
           SET status = ${next.status}, payment_id = ${next.paymentId}, reference = ${next.reference},
               data = ${JSON.stringify(next)}::jsonb, updated_at = ${next.updatedAt}
         WHERE id = ${id}`
      return next
    })) as Order | null
  }

  async findByPayment(paymentId: string): Promise<Order | null> {
    const rows = (await this.sql`SELECT data FROM orders WHERE payment_id = ${paymentId} LIMIT 1`) as OrderRow[]
    return rows[0] ? parse(rows[0]) : null
  }

  async findByReference(reference: string): Promise<Order | null> {
    const rows = (await this.sql`SELECT data FROM orders WHERE reference = ${reference} ORDER BY created_at DESC LIMIT 1`) as OrderRow[]
    return rows[0] ? parse(rows[0]) : null
  }

  async list(opts: { limit: number; status?: OrderStatus }): Promise<Order[]> {
    const rows = (opts.status
      ? await this.sql`SELECT data FROM orders WHERE status = ${opts.status} ORDER BY created_at DESC LIMIT ${opts.limit}`
      : await this.sql`SELECT data FROM orders ORDER BY created_at DESC LIMIT ${opts.limit}`) as OrderRow[]
    return rows.map(parse)
  }

  async recordEvent(e: WebhookLog): Promise<boolean> {
    const rows = (await this.sql`
      INSERT INTO webhook_events (id, type, payment_id, outcome, received_at)
      VALUES (${e.id}, ${e.type}, ${e.paymentId}, ${e.outcome}, ${e.receivedAt})
      ON CONFLICT (id) DO NOTHING
      RETURNING id`) as { id: string }[]
    return rows.length > 0
  }

  async setEventOutcome(id: string, outcome: string): Promise<void> {
    await this.sql`UPDATE webhook_events SET outcome = ${outcome} WHERE id = ${id}`
  }

  async listEvents(limit: number): Promise<WebhookLog[]> {
    const rows = (await this.sql`SELECT id, type, payment_id, outcome, received_at FROM webhook_events ORDER BY received_at DESC LIMIT ${limit}`) as EventRow[]
    return rows.map((r) => ({ id: r.id, type: r.type, paymentId: r.payment_id, outcome: r.outcome, receivedAt: Number(r.received_at) }))
  }
}
