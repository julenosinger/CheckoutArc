import { bridgeSettings } from './bridge.js'
/**
 * Order service: the only place that changes order state.
 * Both the webhook and the status poll funnel through `applyPayment`, which is idempotent
 * and permits only a confirmed refund after payment.
 */
import { randomBytes } from 'node:crypto'
import { config } from '../config.js'
import { isKnownCountry, methodsFor } from '../../shared/countries.js'
import type { OrderStatus, PaymentMethod, PayerInput, PublicOrder } from '../../shared/types.js'
import { isValidCuit, isValidEmail, normalizeBrTaxId, normalizeCoPhone, digitsOnly } from '../../shared/validators.js'
import { background } from './background.js'
import { AppError } from './errors.js'
import { log, logError } from './log.js'
import { notifyMerchant } from './notify.js'
import { getProvider, ProviderError, type ProviderEstimate, type ProviderPayment, type ProviderPaymentStatus } from './payment-provider/index.js'
import { getStore, type Order } from './store/index.js'

const FINAL: OrderStatus[] = ['paid', 'failed', 'refunded']
const SYNC_MIN_INTERVAL_MS = 15_000

export interface CreateSessionInput {
  amountCents: number
  reference: string
  description?: string
  successUrl?: string
  cancelUrl?: string
  customerEmail?: string
  metadata?: Record<string, string>
}

/* ----------------------------- sessions ----------------------------- */

/** Redirect targets must be https on an allow-listed host: prevents open-redirect abuse. */
export function validateRedirect(url: string | undefined, field: string): string | null {
  if (!url) return null
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new AppError(400, 'session.invalidUrl', `${field} is not a valid URL`)
  }
  const localOk = !config.isProd && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
  const hostOk = config.allowedRedirectHosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))
  if (!localOk && !(u.protocol === 'https:' && hostOk)) {
    throw new AppError(400, 'session.urlNotAllowed', `${field} host is not in ALLOWED_REDIRECT_HOSTS`)
  }
  return u.toString()
}

export async function createSession(input: CreateSessionInput, bridgeId?: string): Promise<Order> {
  if (!Number.isInteger(input.amountCents) || input.amountCents < config.minAmountCents || input.amountCents > config.maxAmountCents) {
    throw new AppError(400, 'session.invalidAmount', `amount_cents must be an integer between ${config.minAmountCents} and ${config.maxAmountCents}`)
  }
  const reference = (input.reference ?? '').trim()
  if (!reference || reference.length > 120) throw new AppError(400, 'session.invalidReference', 'reference is required (max 120 chars)')
  if (input.customerEmail && !isValidEmail(input.customerEmail)) throw new AppError(400, 'session.invalidEmail')

  const store = getStore()
  if (!bridgeId && /^arc4c_[a-f0-9]{64}$/.test(reference)) throw new AppError(400, 'session.invalidReference')
  let existing = bridgeId ? await store.get(bridgeId) : await store.findByReference(reference)
  if (bridgeId && existing) {
    if (!existing.sandboxBridge || existing.reference !== reference || existing.amountCents !== input.amountCents)
      throw new AppError(409, 'session.referenceConflict')
    return existing
  }
  if (existing?.status === 'open' && existing.expiresAt <= Date.now()) existing = await expireOrder(existing.id)
  if (existing && (existing.status === 'open' || existing.status === 'processing')) {
    if (existing.amountCents !== input.amountCents) throw new AppError(409, 'session.referenceConflict', 'reference already has an open session with a different amount')
    return existing
  }
  if (existing && existing.status === 'paid') throw new AppError(409, 'session.alreadyPaid', 'this reference is already paid')

  const now = Date.now()
  const order: Order = {
    ...(bridgeId ? { sandboxBridge: true } : {}),
    id: bridgeId ?? `cs_${randomBytes(18).toString('base64url')}`,
    reference,
    description: input.description?.trim().slice(0, 120) || null,
    provider: getProvider().name,
    amountCents: input.amountCents,
    token: config.settlement.token,
    status: 'open',
    country: null,
    method: null,
    quote: null,
    quoteAttempt: 0,
    paymentId: null,
    instructions: null,
    txHash: null,
    successUrl: validateRedirect(input.successUrl, 'success_url'),
    cancelUrl: validateRedirect(input.cancelUrl, 'cancel_url'),
    customerEmail: input.customerEmail ?? null,
    customerName: null,
    metadata: sanitizeMetadata(input.metadata),
    expiresAt: now + config.sessionTtlMs,
    createdAt: now,
    updatedAt: now,
    paidAt: null,
    lastSyncAt: 0,
    merchantNotified: null,
    deliveries: [],
  }
  if (!(await store.create(order))) {
    if (bridgeId) {
      const saved = await store.get(bridgeId)
      if (saved?.sandboxBridge && saved.reference === reference && saved.amountCents === input.amountCents) return saved
      throw new AppError(409, 'session.referenceConflict')
    }
    const winner = await store.findByReference(reference)
    if (winner?.status === 'paid') throw new AppError(409, 'session.alreadyPaid')
    if (!winner || winner.amountCents !== input.amountCents) throw new AppError(409, 'session.referenceConflict')
    return winner
  }
  log('order.created', { order: order.id, reference, amountCents: order.amountCents })
  return order
}

function sanitizeMetadata(m: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(m ?? {}).slice(0, 20)) out[k.slice(0, 40)] = String(v).slice(0, 200)
  return out
}

export function toPublic(o: Order): PublicOrder {
  const provider = getProvider()
  const returnUrl =
    o.status === 'paid' && o.successUrl ? withParams(o.successUrl, { session: o.id, status: 'paid', reference: o.reference }) : null
  return {
    id: o.id,
    reference: o.reference,
    description: o.description ?? null,
    merchantName: config.merchantName,
    amountCents: o.amountCents,
    settlementToken: o.token,
    status: o.status,
    country: o.country,
    method: o.method,
    quote: o.quote,
    instructions: o.instructions,
    expiresAt: o.expiresAt,
    paidAt: o.paidAt,
    returnUrl,
    cancelUrl: o.cancelUrl,
    testMode: provider.testMode || o.token === 'USDB',
  }
}

function withParams(url: string, params: Record<string, string>): string {
  const u = new URL(url)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return u.toString()
}

/** Loads an order for the browser: expires stale open sessions and lazily reconciles with the provider. */
export async function getOrderForClient(id: string): Promise<Order> {
  let order = await getStore().get(id)
  if (order?.sandboxBridge && !bridgeSettings()) throw new AppError(503, 'bridge.disabled')
  if (!order) throw new AppError(404, 'order.notFound')
  if (order.status === 'open' && order.expiresAt <= Date.now()) order = (await expireOrder(order.id)) ?? order
  if (order.status === 'processing' && order.paymentId && Date.now() - order.lastSyncAt > (getProvider().testMode ? 0 : SYNC_MIN_INTERVAL_MS)) {
    order = (await syncOrder(order.id)) ?? order
  }
  return order
}

export async function expireOrder(id: string): Promise<Order | null> {
  const updated = await getStore().update(id, (o) => {
    if (o.status !== 'open' || o.paymentAttemptAt || o.expiresAt > Date.now()) return
    o.status = 'expired'
    o.updatedAt = Date.now()
  })
  if (updated?.status === 'expired') {
    log('order.expired', { order: id })
    background('notify', notifyMerchant(id))
  }
  return updated
}

/** Background sweep: only sessions with no payment attached ever expire. */
export async function expireStaleOrders(): Promise<void> {
  const open = await getStore().list({ limit: 200, status: 'open' })
  for (const o of open) if (o.expiresAt <= Date.now()) await expireOrder(o.id)
}

/* ----------------------------- estimate ----------------------------- */

const estimateCache = new Map<string, { at: number; value: ProviderEstimate }>()
const ESTIMATE_TTL_MS = 60_000

/** Indicative local price for the order amount. Cached for a minute so page loads do not hammer the provider. */
export async function estimateOrder(orderId: string, method: PaymentMethod): Promise<ProviderEstimate> {
  const order = await getOrderForClient(orderId)
  if (order.status !== 'open') throw new AppError(409, 'order.locked')
  if (!config.enabledMethods.includes(method)) throw new AppError(400, 'method.notAvailable')
  const cacheKey = `${method}:${order.token}:${order.amountCents}`
  const hit = estimateCache.get(cacheKey)
  if (hit && Date.now() - hit.at < ESTIMATE_TTL_MS) return hit.value
  try {
    const value = await getProvider().estimate({ amountCents: order.amountCents, token: order.token, method })
    estimateCache.set(cacheKey, { at: Date.now(), value })
    return value
  } catch (err) {
    if (err instanceof ProviderError) throw new AppError(err.status, err.userMessage)
    throw err
  }
}

/* ------------------------------ quote ------------------------------- */

export interface QuoteRequest {
  country: string
  method: PaymentMethod
  payer?: PayerInput
}

export async function createQuote(orderId: string, req: QuoteRequest): Promise<Order> {
  const order = await getOrderForClient(orderId)
  if (order.status === 'expired') throw new AppError(410, 'order.expired')
  if (order.status !== 'open') throw new AppError(409, 'order.locked') // a payin cannot be cancelled: the rail is locked once created
  if (order.paymentId) throw new AppError(409, 'order.locked')

  const country = (req.country ?? '').toUpperCase()
  if (!isKnownCountry(country)) throw new AppError(400, 'country.unknown')
  const allowed = methodsFor(country, config.enabledMethods)
  if (!allowed.includes(req.method)) throw new AppError(400, 'method.notAvailable')
  const payer = validatePayer(req.method, req.payer ?? {})

  const reserved = await getStore().update(orderId, (o) => {
    if (o.status !== 'open' || o.paymentAttemptAt || o.paymentId) throw new AppError(409, 'order.locked')
    if (o.expiresAt <= Date.now()) throw new AppError(410, 'order.expired')
    o.quoteAttempt++
  })
  if (!reserved) throw new AppError(404, 'order.notFound')
  const attempt = reserved.quoteAttempt

  try {
    const quote = await getProvider().createQuote({
      amountCents: order.amountCents,
      token: order.token,
      method: req.method,
      country,
      payer,
      idempotencyKey: `${order.id}:q${attempt}`,
    })
    const updated = await getStore().update(orderId, (o) => {
      if (o.paymentAttemptAt || o.paymentId || o.status !== 'open') throw new AppError(409, 'order.locked')
      if (o.quoteAttempt !== attempt) throw new AppError(409, 'quote.invalid')
      if (o.expiresAt <= Date.now()) throw new AppError(410, 'order.expired')
      o.country = country
      o.method = req.method
      o.customerName = payer.fullName ?? o.customerName
      o.customerEmail = payer.email ?? o.customerEmail
      o.quote = { id: quote.id, method: req.method, expiresAt: quote.expiresAt, senderAmount: quote.senderAmount, senderCurrency: quote.senderCurrency, rate: quote.rate }
      o.updatedAt = Date.now()
    })
    log('quote.created', { order: orderId, method: req.method, country, quote: quote.id, sender: `${quote.senderAmount} ${quote.senderCurrency}` })
    return updated as Order
  } catch (err) {
    if (err instanceof ProviderError) {
      logError('quote.failed', err, { order: orderId, method: req.method })
      throw new AppError(err.status, err.userMessage)
    }
    throw err
  }
}

/**
 * Server-side authority on customer data. Name and email are kept on the order (receipts and
 * reconciliation); tax ids and phones are used for the provider request only and never stored.
 */
function validatePayer(method: PaymentMethod, p: PayerInput): PayerInput {
  const fullName = (p.fullName ?? '').trim()
  if (fullName.length < 3 || fullName.length > 80) throw new AppError(400, 'payer.nameInvalid')
  if (!isValidEmail(p.email ?? '')) throw new AppError(400, 'payer.emailInvalid')
  const base: PayerInput = { fullName, email: p.email }

  if (method === 'pix') {
    const taxId = normalizeBrTaxId(p.taxId ?? '')
    if (!taxId) throw new AppError(400, 'payer.taxIdInvalid')
    return { ...base, taxId }
  }
  if (method === 'transfers') {
    if (!isValidCuit(p.taxId ?? '')) throw new AppError(400, 'payer.taxIdInvalid')
    return { ...base, taxId: digitsOnly(p.taxId ?? '') }
  }
  if (method === 'pse') {
    const phone = normalizeCoPhone(p.phone ?? '')
    const doc = digitsOnly(p.taxId ?? '')
    if (p.docType !== 'CC' && p.docType !== 'NIT') throw new AppError(400, 'payer.docInvalid')
    if (doc.length < 5 || doc.length > 12) throw new AppError(400, 'payer.docInvalid')
    if (!phone) throw new AppError(400, 'payer.phoneInvalid')
    return { ...base, docType: p.docType, taxId: doc, phone }
  }
  return base
}

/* ----------------------------- payment ------------------------------ */

export async function createPayment(orderId: string, quoteId: string): Promise<Order> {
  const order = await getOrderForClient(orderId)
  if (order.paymentId) return order // idempotent: a double click returns the same payment
  if (order.status === 'expired') throw new AppError(410, 'order.expired')
  if (order.status !== 'open') throw new AppError(409, 'order.locked')
  if (!order.quote || order.quote.id !== quoteId || !order.method) throw new AppError(409, 'quote.invalid')
  if (order.quote.expiresAt <= Date.now()) throw new AppError(409, 'quote.expired')

  // Reserve the quote before leaving the database. A lost response can only be
  // retried with the same provider key. Never expire a possibly funded order.
  let retrying = false
  const reserved = await getStore().update(orderId, (o) => {
    if (o.paymentId) return
    if (o.status !== 'open' || (o.paymentAttemptAt && Date.now() - o.paymentAttemptAt < 30_000)) {
      throw new AppError(409, 'order.locked')
    }
    if (!o.paymentAttemptAt && o.expiresAt <= Date.now()) throw new AppError(410, 'order.expired')
    if (o.quote?.id !== quoteId || o.method !== order.method) throw new AppError(409, 'quote.invalid')
    if (o.quote.expiresAt <= Date.now()) throw new AppError(409, 'quote.expired')
    retrying = Boolean(o.paymentAttemptAt)
    o.paymentAttemptAt = Date.now()
  })
  if (!reserved) throw new AppError(404, 'order.notFound')
  if (reserved.paymentId) return reserved

  try {
    const payment = await getProvider().createPayment({
      quoteId,
      method: order.method,
      // Bound to order + quote: two concurrent requests can never create two payins.
      idempotencyKey: `${order.id}:${quoteId}`,
    })
    const updated = await getStore().update(orderId, (o) => {
      if (!o.paymentId) {
        delete o.paymentAttemptAt
        o.paymentId = payment.id
        o.instructions = payment.instructions
        o.status = 'processing'
        o.updatedAt = Date.now()
      }
    })
    if (updated?.paymentId !== payment.id) throw new AppError(409, 'order.locked')
    log('payment.created', { order: orderId, payment: payment.id, method: order.method, providerStatus: payment.status })
    // The provider may already report a final status (rare); reconcile immediately.
    return (await applyPayment(orderId, payment)) ?? (updated as Order)
  } catch (err) {
    if (err instanceof ProviderError) {
      // A definitive rejection permits a fresh quote. A timeout or 5xx is ambiguous.
      if (!retrying && (err.userMessage === 'payments.rejected' || err.userMessage === 'quote.expired')) {
        await getStore().update(orderId, (o) => {
          if (!o.paymentId && o.paymentAttemptAt === reserved.paymentAttemptAt) delete o.paymentAttemptAt
        })
      }
      logError('payment.failed', err, { order: orderId })
      throw new AppError(err.status, err.userMessage)
    }
    throw err
  }
}

/* -------------------------- state transitions ------------------------ */

function toOrderStatus(s: ProviderPaymentStatus): OrderStatus {
  if (s === 'completed') return 'paid'
  if (s === 'failed') return 'failed'
  if (s === 'refunded') return 'refunded'
  return 'processing' // processing | on_hold (held for review)
}

/** Idempotent: re-applying the same provider state changes nothing. A confirmed refund may follow payment. */
export async function applyPayment(orderId: string, payment: Pick<ProviderPayment, 'status' | 'instructions' | 'txHash' | 'receiverAmountCents'>): Promise<Order | null> {
  const next = toOrderStatus(payment.status)
  const updated = await getStore().update(orderId, (o) => {
    // Shared by immediate payin completion, polling, admin sync and signed webhooks.
    // Leave the payment linked for reconciliation if the amount cannot be verified.
    if (next === 'paid' && o.provider === 'blindpay' && payment.receiverAmountCents !== o.amountCents) {
      log('payment.amountMismatch', { order: orderId })
      throw new AppError(503, 'payments.unavailable')
    }
    o.lastSyncAt = Date.now()
    if (payment.instructions && !o.instructions) o.instructions = payment.instructions
    if (payment.txHash && !o.txHash) o.txHash = payment.txHash
    if (FINAL.includes(o.status) && !(o.status === 'paid' && next === 'refunded')) return
    if (o.status === next) return
    o.status = next
    o.updatedAt = Date.now()
    if (next === 'paid') o.paidAt = Date.now()
  })
  if (updated && updated.status === next && FINAL.includes(next)) {
    log('order.status', { order: orderId, status: next })
    background('notify', notifyMerchant(orderId))
  }
  return updated
}

/** Re-reads the payment from the provider (authoritative) and applies it. */
export async function syncOrder(orderId: string): Promise<Order | null> {
  const order = await getStore().get(orderId)
  if (!order?.paymentId) return order
  try {
    const payment = await getProvider().getPayment(order.paymentId)
    if (payment.id !== order.paymentId) throw new Error('provider returned a different payment')
    return await applyPayment(orderId, payment)
  } catch (err) {
    logError('sync.failed', err, { order: orderId })
    await getStore().update(orderId, (o) => {
      o.lastSyncAt = Date.now() // back off instead of hammering the provider on every poll
    })
    return order
  }
}
