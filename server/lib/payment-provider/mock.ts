/**
 * TEST PROVIDER (demo mode). Moves no money and talks to nobody.
 *
 * It runs whenever BlindPay is not configured, so the whole checkout (quote, instructions, status page,
 * merchant notification) works with zero credentials, locally and on Vercel. The UI shows a test-mode banner.
 *
 * It is STATELESS on purpose: quote and payment ids carry their own data and a payment's status is computed
 * from how long ago it was created. That makes it safe on serverless, where consecutive requests can land on
 * different instances.
 *
 * Behaviour mirrors the BlindPay development instance:
 *   - a payment completes by itself a few seconds after it is created
 *   - US$666.00 ends "failed", US$777.00 ends "refunded"
 * Exchange rates below are fixed placeholders. On a long-running server a real signed webhook is also delivered
 * to /api/webhook so signature verification is exercised; on Vercel the payer's status polling does the job.
 */
import { createHash, randomBytes } from 'node:crypto'
import { config } from '../../config.js'
import type { PaymentMethod } from '../../../shared/types.js'
import { readSvixHeaders, signSvix, verifySvix } from './svix.js'
import type {
  ParsedWebhookEvent,
  PaymentProvider,
  ProviderEstimate,
  ProviderPayment,
  ProviderPaymentStatus,
  ProviderQuote,
  QuoteInput,
} from './types.js'
import { ProviderError } from './types.js'

const DEV_RATES: Record<string, number> = { BRL: 5.334, MXN: 18, ARS: 1000, COP: 4000, USD: 1 }
const CURRENCY: Record<PaymentMethod, string> = {
  pix: 'BRL', ted: 'BRL', spei: 'MXN', transfers: 'ARS', pse: 'COP', ach: 'USD', wire: 'USD', rtp: 'USD', card: 'USD',
}
const AUTO_COMPLETE_MS = 8_000

const encode = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url')
function decode<T>(s: string): T | null {
  try {
    return JSON.parse(Buffer.from(s, 'base64url').toString()) as T
  } catch {
    return null
  }
}

interface QuoteData {
  a: number // amount in USD cents the merchant receives
  m: PaymentMethod
  e: number // expires at (ms)
}
interface PaymentData {
  a: number
  m: PaymentMethod
  t: number // created at (ms)
}

export class MockProvider implements PaymentProvider {
  readonly name = 'mock'
  readonly testMode = true
  private readonly secret = `whsec_${randomBytes(24).toString('base64')}`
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
    const { senderAmount, senderCurrency, rate } = this.price(input.amountCents, input.method)
    const expiresAt = Date.now() + 5 * 60_000
    const data: QuoteData = { a: input.amountCents, m: input.method, e: expiresAt }
    return Promise.resolve({
      id: `qu_${encode(data)}`,
      expiresAt,
      senderAmount,
      senderCurrency,
      rate,
      receiverAmountCents: input.amountCents,
    })
  }

  createPayment(input: { quoteId: string; method: PaymentMethod; idempotencyKey: string }): Promise<ProviderPayment> {
    const existing = this.idem.get(input.idempotencyKey)
    if (existing) return this.getPayment(existing)

    const quote = input.quoteId.startsWith('qu_') ? decode<QuoteData>(input.quoteId.slice(3)) : null
    if (!quote) return Promise.reject(new ProviderError('unknown quote', 'payments.rejected', 400))
    if (quote.e < Date.now()) return Promise.reject(new ProviderError('quote expired', 'quote.expired', 409))

    const id = `pi_${encode({ a: quote.a, m: quote.m, t: Date.now() } satisfies PaymentData)}`
    this.idem.set(input.idempotencyKey, id)
    // Long-running server only: also deliver real signed webhooks (local Bun dev).
    // On serverless (Vercel, Cloudflare Workers) the payer's status polling does the job.
    const onServerless = Boolean(process.env.VERCEL) || typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair !== 'undefined'
    if (!onServerless) {
      void this.deliver('payin.new', id)
      setTimeout(() => void this.deliver('payin.complete', id), AUTO_COMPLETE_MS + 200)
    }
    return this.getPayment(id)
  }

  getPayment(paymentId: string): Promise<ProviderPayment> {
    const p = paymentId.startsWith('pi_') ? decode<PaymentData>(paymentId.slice(3)) : null
    if (!p) return Promise.reject(new ProviderError('unknown payment', 'payments.rejected', 404))
    const status = this.statusOf(p)
    return Promise.resolve({
      id: paymentId,
      status,
      instructions: instructionsFor(paymentId, p.m),
      txHash: status === 'completed' ? `0x${createHash('sha256').update(paymentId).digest('hex')}` : null,
    })
  }

  /** True when the id was issued by this provider (used by the test card page). */
  knows(paymentId: string): boolean {
    return paymentId.startsWith('pi_') && decode<PaymentData>(paymentId.slice(3)) !== null
  }

  parseWebhook(rawBody: string, headers: Headers): ParsedWebhookEvent {
    const h = readSvixHeaders(headers)
    verifySvix(this.secret, rawBody, h)
    const payload = JSON.parse(rawBody) as { webhook_event?: string; id?: string; status?: ProviderPaymentStatus }
    const type = payload.webhook_event ?? 'unknown'
    const kind = type === 'payin.new' ? 'created' : type === 'payin.update' ? 'updated' : type === 'payin.complete' ? 'completed' : 'ignored'
    return { id: h.id as string, type, kind, paymentId: payload.id ?? null, status: payload.status ?? null }
  }

  private statusOf(p: PaymentData): ProviderPaymentStatus {
    if (Date.now() - p.t < AUTO_COMPLETE_MS) return 'processing'
    return p.a === 66600 ? 'failed' : p.a === 77700 ? 'refunded' : 'completed'
  }

  /** Sends a genuinely signed webhook to our own endpoint (local server only). */
  private async deliver(event: string, id: string): Promise<void> {
    const p = decode<PaymentData>(id.slice(3))
    if (!p) return
    const body = JSON.stringify({ webhook_event: event, id, status: this.statusOf(p) })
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
      // A clearly fake code: scannable as a QR for the demo, but not payable at any bank.
      return { kind: 'pix', code: `TESTE-NAO-PAGAVEL-ESTOCKMERGE-${id.slice(3, 15)}` }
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
