/**
 * Types shared by the checkout server (server/) and the checkout UI (src/).
 * Amounts are always integers in minor units (cents).
 */

export type PaymentMethod = 'pix' | 'ted' | 'card' | 'spei' | 'transfers' | 'pse' | 'ach' | 'wire' | 'rtp'

/**
 * Order lifecycle:
 *  open        session created, nothing paid yet
 *  processing  payment created at the provider, waiting for the payer / confirmation
 *  paid        provider confirmed, stablecoins delivered to the merchant wallet
 *  failed      provider reported failure
 *  refunded    provider refunded the payer
 *  expired     session TTL elapsed before a payment was created
 */
export type OrderStatus = 'open' | 'processing' | 'paid' | 'failed' | 'refunded' | 'expired'

export type Instructions =
  | { kind: 'pix'; code: string }
  | { kind: 'spei'; clabe: string }
  | { kind: 'transfers'; account: string; accountType: string; taxId: string | null }
  | { kind: 'pse'; paymentLink: string; expiresAt: string | null }
  | {
      kind: 'ted'
      beneficiary: string
      taxId: string
      bankCode: string
      bankName: string
      branch: string
      account: string
      accountType: string
    }
  | {
      kind: 'usBank'
      method: 'ach' | 'wire' | 'rtp'
      memo: string | null
      beneficiaryName: string
      beneficiaryAddress: string
      bankName: string
      routingNumber: string
      accountNumber: string
      accountType: string
    }
  | { kind: 'card'; checkoutUrl: string }

export interface PublicQuote {
  id: string
  method: PaymentMethod
  /** Epoch ms after which the quote can no longer be turned into a payment. */
  expiresAt: number
  /** What the payer sends, in minor units of `senderCurrency`. */
  senderAmount: number
  senderCurrency: string
  /** Local currency units per 1 USD (informational). */
  rate: number | null
}

export interface PayerInput {
  /** CPF/CNPJ (Pix) or CUIT/CUIL (Argentina) or document number (PSE). */
  taxId?: string
  fullName?: string
  docType?: 'CC' | 'NIT'
  email?: string
  /** E.164, Colombian mobile for PSE (+573XXXXXXXXX). */
  phone?: string
}

/** What the browser is allowed to see about an order. */
export interface PublicOrder {
  id: string
  reference: string
  /** What is being bought, shown in the order summary. */
  description: string | null
  merchantName: string
  /** USD cents the merchant receives, settled as `settlementToken`. */
  amountCents: number
  settlementToken: string
  status: OrderStatus
  country: string | null
  method: PaymentMethod | null
  quote: PublicQuote | null
  instructions: Instructions | null
  expiresAt: number
  paidAt: number | null
  /** Only present once the order is paid, so the payer can go back to the shop. */
  returnUrl: string | null
  cancelUrl: string | null
  /** True when the server is running against the local test provider. */
  testMode: boolean
}

export interface AppConfig {
  merchantName: string
  testMode: boolean
  provider: string
  settlementToken: string
  enabledMethods: PaymentMethod[]
  devSessions: boolean
}
