/**
 * Provider abstraction. The rest of the server only talks to this interface,
 * so swapping BlindPay for dLocal (or adding a second provider) means writing
 * one new file that implements `PaymentProvider`.
 */
import type { Instructions, PayerInput, PaymentMethod } from '../../../shared/types.js'
import type { SettlementToken } from '../../config.js'

export type ProviderPaymentStatus = 'processing' | 'on_hold' | 'completed' | 'failed' | 'refunded'

export interface QuoteInput {
  /** USD cents the merchant must receive (fees are added on top for the payer). */
  amountCents: number
  token: SettlementToken
  method: PaymentMethod
  country: string
  payer: PayerInput
  idempotencyKey: string
}

export interface ProviderQuote {
  id: string
  expiresAt: number
  /** Minor units of senderCurrency the payer sends, fees included. */
  senderAmount: number
  senderCurrency: string
  /** Units of local currency per 1 USD, if the provider reports it. */
  rate: number | null
  /** Stablecoin cents the merchant receives. */
  receiverAmountCents: number
}

/** Indicative price shown before the payer commits. Not reserved, may differ slightly from the final quote. */
export interface ProviderEstimate {
  senderAmount: number
  senderCurrency: string
  rate: number | null
}

export interface ProviderPayment {
  /** Amount reported by the provider, in receiver minor units. */
  receiverAmountCents?: number | null
  id: string
  status: ProviderPaymentStatus
  instructions: Instructions | null
  /** Hash of the onchain transaction that delivered the stablecoins, when known. */
  txHash: string | null
}

export type WebhookEventKind = 'created' | 'updated' | 'completed' | 'payout' | 'ignored'

export interface ParsedWebhookEvent {
  /** Provider event id, stable across retries. Used for de-duplication. */
  id: string
  type: string
  kind: WebhookEventKind
  paymentId: string | null
  /** Status carried by the payload. Treated as a hint: we re-read the payment when possible. */
  status: ProviderPaymentStatus | null
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** Safe to show the payer. */
    readonly userMessage: string,
    readonly status = 502,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebhookSignatureError'
  }
}

export interface PaymentProvider {
  readonly name: string
  /** True for the local test provider: shown in the UI and refused in production. */
  readonly testMode: boolean
  createQuote(input: QuoteInput): Promise<ProviderQuote>
  /** Indicative local-currency price for an amount, without creating a quote. */
  estimate(input: { amountCents: number; token: SettlementToken; method: PaymentMethod }): Promise<ProviderEstimate>
  /** Turns a quote into a payment. Must be idempotent for the same key. */
  createPayment(input: { quoteId: string; method: PaymentMethod; idempotencyKey: string }): Promise<ProviderPayment>
  getPayment(paymentId: string): Promise<ProviderPayment>
  /** Verifies the signature on the RAW body and returns the parsed event. Throws WebhookSignatureError. */
  parseWebhook(rawBody: string, headers: Headers): ParsedWebhookEvent
}
