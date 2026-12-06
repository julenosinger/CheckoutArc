/**
 * LOCAL TEST PROVIDER. Moves no money and talks to nobody.
 *
 * It exists so the whole checkout (quote, instructions, signed webhook, status page,
 * merchant notification) can be exercised before BlindPay credentials exist.
 * It is selected only when BlindPay is not configured, is flagged `testMode` in the UI,
 * and the server refuses to start with it in production.
 *
 * Behaviour mirrors the BlindPay development instance:
 *   - payments complete by themselves after a few seconds, via a REAL signed webhook
 *     delivered to /api/webhook (so signature verification is exercised too)
 *   - US$666.00 ends "failed", US$777.00 ends "refunded"
 *   - card payments complete when the test card page is opened
 * Exchange rates below are fixed placeholders for development only.
 */
import { randomBytes } from 'node:crypto'
import { config } from '../../config'
import type { PaymentMethod } from '../../../shared/types'
import { readSvixHeaders, signSvix, verifySvix } from './svix'
import type {
  ParsedWebhookEvent,
  PaymentProvider,
  ProviderEstimate,
  ProviderPayment,
  ProviderPaymentStatus,
  ProviderQuote,
  QuoteInput,
} from './types'
import { ProviderError } from './types'

const DEV_RATES: Record<string, number> = { BRL: 5.334, MXN: 18, ARS: 1000, COP: 4000, USD: 1 }
const CURRENCY: Record<PaymentMethod, string> = {
  pix: 'BRL', ted: 'BRL', spei: 'MXN', transfers: 'ARS', pse: 'COP', ach: 'USD', wire: 'USD', rtp: 'USD', card: 'USD',
}
const AUTO_COMPLETE_MS = 8_000

interface MockQuote {
  id: string
  amountCents: number
  method: PaymentMethod
  expiresAt: number
}

export class MockProvider implements PaymentProvider {
  readonly name = 'mock'
  readonly testMode = true
  private readonly secret = `whsec_${randomBytes(24).toString('base64')}`
  private readonly quotes = new Map<string, MockQuote>()
  private readonly payments = new Map<string, { status: ProviderPaymentStatus; method: PaymentMethod; amountCents: number; txHash: string | null }>()
  private readonly idem = new Map<string, string>()

  /** Same illustrative pricing for the quote and the estimate. */
  private price(amountCents: number, method: PaymentMethod): ProviderEstimate {
    const currency = CURRENCY[method]
    const fee = Math.round(amountCents * 0.015) + 50 // illustrative fee, merchant still receives the full amount
    const rate = DEV_RATES[currency] ?? 1
    // MXN/ARS/COP payers send whole currency units.
    const raw = Math.ceil((amountCents + fee) * rate)
    const senderAmount = currency === 'USD' || currency === 'BRL' ? raw : Math.ceil(raw / 100) * 100
    return { senderAmount, senderCurrency: currency, rate: currency === 'USD' ? null : rate }
  }

  estimate(input: { amountCents: number; method: PaymentMethod }): Promise<ProviderEstimate> {
    return Promise.resolve(this.price(input.amountCents, input.method))
  }

  createQuote(input: QuoteInput): Promise<ProviderQuote> {
    const { senderAmount, senderCurrency: currency, rate } = this.price(input.amountCents, input.method)
    const id = `qu_${randomBytes(6).toString('hex').slice(0, 12)}`
    const expiresAt = Date.now() + 5 * 60_000
    this.quotes.set(id, { id, amountCents: input.amountCents, method: input.method, expiresAt })
    return Promise.resolve({
      id,
      expiresAt,
      senderAmount,
      senderCurrency: currency,
      rate,
      receiverAmountCents: input.amountCents,
    })
  }

  createPayment(input: { quoteId: string; method: PaymentMethod; idempotencyKey: string }): Promise<ProviderPayment> {
    const existing = this.idem.get(input.idempotencyKey)
    if (existing) return this.getPayment(existing)

    const quote = this.quotes.get(input.quoteId)
    if (!quote) return Promise.reject(new ProviderError('unknown quote', 'payments.rejected', 400))
    if (quote.expiresAt < Date.now()) return Promise.reject(new ProviderError('quote expired', 'quote.expired', 409))

    const id = `pi_${randomBytes(6).toString('hex').slice(0, 12)}`
    this.payments.set(id, { status: 'processing', method: quote.method, amountCents: quote.amountCents, txHash: null })
    this.idem.set(input.idempotencyKey, id)
    void this.deliver('payin.new', id)
    if (quote.method !== 'card') setTimeout(() => void this.finish(id), AUTO_COMPLETE_MS)
    return this.getPayment(id)
  }

  getPayment(paymentId: string): Promise<ProviderPayment> {
    const p = this.payments.get(paymentId)
    if (!p) return Promise.reject(new ProviderError('unknown payment', 'payments.rejected', 404))
    return Promise.resolve({
      id: paymentId,
      status: p.status,
      instructions: instructionsFor(paymentId, p.method),
      txHash: p.txHash,
    })
  }

  /** Test card page calls this (GET /api/mock/card/:id). */
  completeCard(paymentId: string): boolean {
    if (!this.payments.has(paymentId)) return false
    void this.finish(paymentId)
    return true
  }

  parseWebhook(rawBody: string, headers: Headers): ParsedWebhookEvent {
    const h = readSvixHeaders(headers)
    verifySvix(this.secret, rawBody, h)
    const payload = JSON.parse(rawBody) as { webhook_event?: string; id?: string; status?: ProviderPaymentStatus }
    const type = payload.webhook_event ?? 'unknown'
    const kind = type === 'payin.new' ? 'created' : type === 'payin.update' ? 'updated' : type === 'payin.complete' ? 'completed' : 'ignored'
    return { id: h.id as string, type, kind, paymentId: payload.id ?? null, status: payload.status ?? null }
  }

  private async finish(id: string): Promise<void> {
    const p = this.payments.get(id)
    if (!p || p.status !== 'processing') return
    p.status = p.amountCents === 66600 ? 'failed' : p.amountCents === 77700 ? 'refunded' : 'completed'
    if (p.status === 'completed') p.txHash = `0x${randomBytes(32).toString('hex')}`
    await this.deliver('payin.complete', id)
  }

  /** Sends a genuinely signed webhook to our own endpoint. */
  private async deliver(event: string, id: string): Promise<void> {
    const p = this.payments.get(id)
    if (!p) return
    const body = JSON.stringify({ webhook_event: event, id, status: p.status })
    const msgId = `msg_${randomBytes(8).toString('hex')}`
    const ts = String(Math.floor(Date.now() / 1000))
    try {
      await fetch(`http://127.0.0.1:${config.port}/api/webhook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'svix-id': msgId,
          'svix-timestamp': ts,
          'svix-signature': signSvix(this.secret, msgId, ts, body),
        },
        body,
      })
    } catch (err) {
      console.warn('[mock-provider] could not deliver webhook', String(err))
    }
  }
}

function instructionsFor(id: string, method: PaymentMethod): ProviderPayment['instructions'] {
  switch (method) {
    case 'pix':
      return { kind: 'pix', code: '<development>' }
    case 'spei':
      return { kind: 'spei', clabe: '014027000000000008' }
    case 'transfers':
      return { kind: 'transfers', account: '0000003100012389237485', accountType: 'CVU', taxId: null }
    case 'pse':
      return { kind: 'pse', paymentLink: `/api/mock/card/${id}`, expiresAt: null }
    case 'ted':
      return { kind: 'ted', beneficiary: 'Test Beneficiary', taxId: '00.000.000/0001-00', bankCode: '000', bankName: 'Test Bank', branch: '0001', account: '00000-0', accountType: 'checking' }
    case 'card':
      return { kind: 'card', checkoutUrl: `/api/mock/card/${id}` }
    default:
      return { kind: 'usBank', method, memo: 'TEST-MEMO', beneficiaryName: 'Test Beneficiary', beneficiaryAddress: 'Test address', bankName: 'Test Bank', routingNumber: '000000000', accountNumber: '000000000000', accountType: 'Business checking' }
  }
}
