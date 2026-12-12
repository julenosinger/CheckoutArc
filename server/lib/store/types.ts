import type { PixPayout } from '../../../shared/payout.js'
import type { TreasuryChoice } from '../../../shared/treasury.js'
import type { SettlementToken } from '../../config.js'
import type { Instructions, OrderStatus, PaymentMethod, PublicQuote } from '../../../shared/types.js'

export interface MerchantDelivery {
  at: number
  event: string
  /** HTTP status of the merchant endpoint, null on network failure. */
  httpStatus: number | null
  ok: boolean
}

export interface Order {
  sandboxBridge?: boolean
  pixPayout?: PixPayout
  id: string
  reference: string
  description: string | null
  provider: string
  amountCents: number
  token: SettlementToken
  status: OrderStatus
  country: string | null
  method: PaymentMethod | null
  quote: PublicQuote | null
  /** Bumped every time the payer asks for a fresh quote; part of the provider idempotency key. */
  quoteAttempt: number
  /** A payin may exist remotely before its response reaches us. Pin the quote until resolved. */
  paymentAttemptAt?: number
  paymentId: string | null
  instructions: Instructions | null
  txHash: string | null
  successUrl: string | null
  cancelUrl: string | null
  customerEmail: string | null
  customerName: string | null
  metadata: Record<string, string>
  expiresAt: number
  createdAt: number
  updatedAt: number
  paidAt: number | null
  lastSyncAt: number
  /** Last status the merchant was told about, so each transition is notified once. */
  merchantNotified: OrderStatus | null
  deliveries: MerchantDelivery[]
}

export interface WebhookLog {
  /** Provider event id (svix-id). Primary key = idempotency. */
  id: string
  type: string
  paymentId: string | null
  /** What we did: applied, unmatched, duplicate-ignored, ignored, error. */
  outcome: string
  receivedAt: number
}

export interface Store {
  readonly kind: string
  init(): Promise<void>
  getPreference(scope: string): Promise<TreasuryChoice | null>
  savePreference(scope: string, choice: TreasuryChoice): Promise<boolean>
  /** Atomically insert only when no open, processing or paid order owns this reference. */
  create(order: Order): Promise<boolean>
  get(id: string): Promise<Order | null>
  /** Atomic read-modify-write. Return the mutated order (or mutate in place). */
  update(id: string, fn: (order: Order) => Order | void): Promise<Order | null>
  findByPayoutQuote(quoteId: string): Promise<Order | null>

  findByPayment(paymentId: string): Promise<Order | null>
  findByReference(reference: string): Promise<Order | null>
  list(opts: { limit: number; status?: OrderStatus }): Promise<Order[]>
  hasEvent(id: string): Promise<boolean>
  /** Returns false when the event id was already recorded (duplicate delivery). */
  recordEvent(event: WebhookLog): Promise<boolean>
  setEventOutcome(id: string, outcome: string): Promise<void>
  listEvents(limit: number): Promise<WebhookLog[]>
}
