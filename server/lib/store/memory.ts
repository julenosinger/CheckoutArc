import type { TreasuryChoice } from '../../../shared/treasury.js'
import type { OrderStatus } from '../../../shared/types.js'
import type { Order, Store, WebhookLog } from './types.js'

/** In-memory store for local development and tests. Data is lost on restart. */
export class MemoryStore implements Store {
  readonly kind = 'memory'
  private orders = new Map<string, Order>()
  private events = new Map<string, WebhookLog>()
  /** Serializes updates per order so concurrent webhook + sync cannot interleave. */
  private locks = new Map<string, Promise<unknown>>()

  private preferences = new Map<string, TreasuryChoice>()

  async getPreference(scope: string) {
    const current = this.preferences.get(scope)
    return current ? { ...current } : null
  }

  async savePreference(scope: string, choice: TreasuryChoice) {
    if ((this.preferences.get(scope)?.revision ?? 0) !== choice.revision) return false
    this.preferences.set(scope, { ...choice, revision: choice.revision + 1 })
    return true
  }

  init(): Promise<void> {
    return Promise.resolve()
  }

  create(order: Order): Promise<boolean> {
    if (this.orders.has(order.id) || this.activeOrder(order.reference)) return Promise.resolve(false)
    this.orders.set(order.id, structuredClone(order))
    return Promise.resolve(true)
  }

  get(id: string): Promise<Order | null> {
    const o = this.orders.get(id)
    return Promise.resolve(o ? structuredClone(o) : null)
  }

  async update(id: string, fn: (order: Order) => Order | void): Promise<Order | null> {
    const prev = this.locks.get(id) ?? Promise.resolve()
    const run = prev.then(() => {
      const current = this.orders.get(id)
      if (!current) return null
      const draft = structuredClone(current)
      const next = fn(draft) ?? draft
      this.orders.set(id, structuredClone(next))
      return structuredClone(next)
    })
    this.locks.set(id, run.catch(() => undefined))
    return run
  }

  findByPayoutQuote(quoteId: string): Promise<Order | null> {
    const rows = [...this.orders.values()].filter(o => o.pixPayout?.quoteId === quoteId)
    return Promise.resolve(rows.length === 1 ? structuredClone(rows[0]) : null)
  }

  findByPayment(paymentId: string): Promise<Order | null> {
    for (const o of this.orders.values()) if (o.paymentId === paymentId) return Promise.resolve(structuredClone(o))
    return Promise.resolve(null)
  }

  private activeOrder(reference: string): Order | null {
    const priority = ['paid', 'processing', 'open']
    let found: Order | null = null
    for (const o of this.orders.values()) {
      if (o.reference !== reference || !priority.includes(o.status)) continue
      if (!found || priority.indexOf(o.status) < priority.indexOf(found.status)) found = o
    }
    return found
  }

  findByReference(reference: string): Promise<Order | null> {
    const found = this.activeOrder(reference)
    return Promise.resolve(found ? structuredClone(found) : null)
  }

  list(opts: { limit: number; status?: OrderStatus }): Promise<Order[]> {
    const all = [...this.orders.values()]
      .filter((o) => !opts.status || o.status === opts.status)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, opts.limit)
    return Promise.resolve(structuredClone(all))
  }

  async hasEvent(id: string): Promise<boolean> {
    return this.events.has(id)
  }

  recordEvent(event: WebhookLog): Promise<boolean> {
    if (this.events.has(event.id)) return Promise.resolve(false)
    this.events.set(event.id, { ...event })
    return Promise.resolve(true)
  }

  setEventOutcome(id: string, outcome: string): Promise<void> {
    const e = this.events.get(id)
    if (e) e.outcome = outcome
    return Promise.resolve()
  }

  listEvents(limit: number): Promise<WebhookLog[]> {
    return Promise.resolve([...this.events.values()].sort((a, b) => b.receivedAt - a.receivedAt).slice(0, limit))
  }
}
