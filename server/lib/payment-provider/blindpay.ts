/**
 * BlindPay provider: fiat in (Pix, TED, SPEI, PSE, Argentine transfers, ACH/wire/RTP, card),
 * stablecoins out to the merchant's registered blockchain wallet.
 *
 * Flow (https://blindpay.com/docs/payin-quotes, https://blindpay.com/docs/payins):
 *   1. POST /v1/instances/{id}/payin-quotes   -> quote (5 minute validity)
 *   2. POST /v1/instances/{id}/payins/evm     -> payment + instructions (QR, CLABE, bank details, card URL)
 *   3. webhooks payin.new / payin.update / payin.complete (Svix-signed)
 *
 * Money rules that matter:
 *   - currency_type "receiver" + cover_fees true: the merchant receives EXACTLY the order amount
 *     and the payer's `sender_amount` already includes every fee.
 *   - Amounts are integer minor units. API keys never leave the server.
 */
import { config } from '../../config.js'
import type { Instructions, PaymentMethod } from '../../../shared/types.js'
import { normalizeBrTaxId, formatCuit, digitsOnly, normalizeCoPhone } from '../../../shared/validators.js'
import { readSvixHeaders, verifySvix } from './svix.js'
import {
  ProviderError,
  type ParsedWebhookEvent,
  type PaymentProvider,
  type ProviderPayment,
  type ProviderEstimate,
  type ProviderPaymentStatus,
  type ProviderQuote,
  type QuoteInput,
} from './types.js'

const SENDER_CURRENCY: Record<PaymentMethod, string> = {
  pix: 'BRL',
  ted: 'BRL',
  spei: 'MXN',
  transfers: 'ARS',
  pse: 'COP',
  ach: 'USD',
  wire: 'USD',
  rtp: 'USD',
  card: 'USD',
}

const STATUSES: ProviderPaymentStatus[] = ['processing', 'on_hold', 'completed', 'failed', 'refunded']
const asStatus = (v: unknown): ProviderPaymentStatus | null =>
  typeof v === 'string' && (STATUSES as string[]).includes(v) ? (v as ProviderPaymentStatus) : null

type Json = Record<string, unknown>
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export class BlindPayProvider implements PaymentProvider {
  readonly name = 'blindpay'
  readonly testMode = false

  private url(path: string): string {
    return `${config.blindpay.apiUrl}/v1/instances/${config.blindpay.instanceId}${path}`
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown, idempotencyKey?: string): Promise<Json> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.blindpay.apiKey}`,
      'Content-Type': 'application/json',
    }
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

    let res: Response
    try {
      res = await fetch(this.url(path), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      })
    } catch (err) {
      throw new ProviderError(`blindpay network error: ${String(err)}`, 'payments.unavailable', 503)
    }

    const text = await res.text()
    let json: Json = {}
    try {
      json = obj(JSON.parse(text)) ?? {}
    } catch {
      /* non-JSON error body: keep the text for the log below */
    }
    if (!res.ok) {
      const message = str(json.message) ?? str(json.error) ?? text.slice(0, 300)
      // Full detail stays in the server log; the payer only sees a safe, translated key.
      throw new ProviderError(`blindpay ${method} ${path} -> ${res.status}: ${message}`, res.status === 400 || res.status === 422 ? 'payments.rejected' : 'payments.unavailable', res.status >= 500 ? 502 : 400, str(json.code) ?? undefined)
    }
    return json
  }

  async createQuote(input: QuoteInput): Promise<ProviderQuote> {
    const body: Json = {
      blockchain_wallet_id: config.blindpay.walletId,
      currency_type: 'receiver',
      cover_fees: true,
      request_amount: input.amountCents,
      payment_method: input.method,
      token: input.token,
    }
    const rules = payerRules(input)
    if (rules) body.payer_rules = rules

    const q = await this.request('POST', '/payin-quotes', body, input.idempotencyKey)
    const id = str(q.id)
    const senderAmount = num(q.sender_amount)
    if (num(q.receiver_amount) !== input.amountCents) {
      throw new ProviderError('blindpay quote receiver amount mismatch', 'payments.unavailable')
    }
    if (!id || senderAmount === null || !Number.isSafeInteger(senderAmount) || senderAmount <= 0) throw new ProviderError('blindpay quote response missing id/sender_amount', 'payments.unavailable')
    const quotation = num(q.blindpay_quotation)
    return {
      id,
      expiresAt: num(q.expires_at) ?? Date.now() + 5 * 60_000,
      senderAmount,
      senderCurrency: SENDER_CURRENCY[input.method],
      // BlindPay reports "1 USD = 5.05 BRL" as 505.
      rate: quotation !== null && SENDER_CURRENCY[input.method] !== 'USD' ? quotation / 100 : null,
      receiverAmountCents: input.amountCents,
    }
  }

  /** POST /payin-quotes/fx: an indicative rate that creates nothing and reserves no price. */
  async estimate(input: { amountCents: number; token: string; method: PaymentMethod }): Promise<ProviderEstimate> {
    const currency = SENDER_CURRENCY[input.method]
    const r = await this.request('POST', '/payin-quotes/fx', {
      from: currency,
      to: input.token,
      request_amount: input.amountCents,
      currency_type: 'receiver',
    })
    const amount = num(r.result_amount)
    if (amount === null) throw new ProviderError('blindpay fx response missing result_amount', 'payments.unavailable')
    const quotation = num(r.blindpay_quotation)
    return { senderAmount: Math.ceil(amount), senderCurrency: currency, rate: quotation !== null && currency !== 'USD' ? quotation / 100 : null }
  }

  async createPayment(input: { quoteId: string; method: PaymentMethod; idempotencyKey: string }): Promise<ProviderPayment> {
    // One endpoint serves every payment method. The EVM endpoint matches the supported
    // merchant networks (Base, Polygon, ...). Idempotency-Key makes a double click safe.
    const p = await this.request('POST', '/payins/evm', { payin_quote_id: input.quoteId }, input.idempotencyKey)
    return mapPayment(p, input.method)
  }

  async getPayment(paymentId: string): Promise<ProviderPayment> {
    const p = await this.request('GET', `/payins/${encodeURIComponent(paymentId)}`)
    return mapPayment(p, null)
  }

  parseWebhook(rawBody: string, headers: Headers): ParsedWebhookEvent {
    const h = readSvixHeaders(headers)
    verifySvix(config.blindpay.webhookSecret, rawBody, h)

    let payload: Json
    try {
      payload = obj(JSON.parse(rawBody)) ?? {}
    } catch {
      payload = {}
    }
    const type = str(payload.webhook_event) ?? 'unknown'
    const kind = ['payout.new', 'payout.update', 'payout.complete'].includes(type) ? 'payout'
      : type === 'payin.new' ? 'created' : type === 'payin.update' ? 'updated' : type === 'payin.complete' ? 'completed' : 'ignored'
    return {
      id: h.id as string, // verifySvix guarantees presence
      type,
      kind,
      paymentId: kind === 'ignored' ? null : str(payload.id),
      status: asStatus(payload.status),
    }
  }
}

/** Country-specific payer data BlindPay needs to match the incoming transfer to this payin. */
function payerRules(input: QuoteInput): Json | null {
  const { payer, method } = input
  if (method === 'pix') {
    const taxId = normalizeBrTaxId(payer.taxId ?? '')
    if (!taxId) throw new ProviderError('invalid CPF/CNPJ', 'payer.taxIdInvalid', 400)
    return { pix_allowed_tax_ids: [taxId] }
  }
  if (method === 'transfers') {
    return { transfers_allowed_tax_id: formatCuit(payer.taxId ?? '') }
  }
  if (method === 'pse') {
    const phone = normalizeCoPhone(payer.phone ?? '')
    return {
      pse_full_name: (payer.fullName ?? '').slice(0, 50),
      pse_document_type: payer.docType ?? 'CC',
      pse_document_number: digitsOnly(payer.taxId ?? ''),
      pse_email: payer.email,
      pse_phone: phone,
    }
  }
  return null
}

function mapPayment(p: Json, requestedMethod: PaymentMethod | null): ProviderPayment {
  const id = str(p.id)
  if (!id) throw new ProviderError('blindpay payin response missing id', 'payments.unavailable')
  const method = (str(p.payment_method) as PaymentMethod | null) ?? requestedMethod
  const complete = obj(p.tracking_complete)
  return {
    id,
    receiverAmountCents: num(p.receiver_amount),
    status: asStatus(p.status) ?? 'processing',
    instructions: mapInstructions(p, method),
    txHash: complete ? str(complete.transaction_hash) : null,
  }
}

function mapInstructions(p: Json, method: PaymentMethod | null): Instructions | null {
  const tx = obj(p.tracking_transaction)

  const pix = str(p.pix_code)
  if (pix) return { kind: 'pix', code: pix }

  const clabe = str(p.clabe)
  if (clabe) return { kind: 'spei', clabe }

  const pse = obj(tx?.pse_instruction)
  if (pse && str(pse.payment_link)) return { kind: 'pse', paymentLink: str(pse.payment_link) as string, expiresAt: str(pse.expires_at) }

  const transfers = obj(tx?.transfers_instruction)
  if (transfers && str(transfers.account)) {
    return { kind: 'transfers', account: str(transfers.account) as string, accountType: str(transfers.type) ?? 'CVU', taxId: str(transfers.tax_id) }
  }

  const ted = obj(tx?.ted_instruction)
  if (ted) {
    return {
      kind: 'ted',
      beneficiary: str(ted.beneficiary_name) ?? '',
      taxId: str(ted.tax_id) ?? '',
      bankCode: str(ted.bank_code) ?? '',
      bankName: str(ted.bank_name) ?? '',
      branch: str(ted.branch_code) ?? '',
      account: str(ted.account_number) ?? '',
      accountType: str(ted.account_type) ?? 'checking',
    }
  }

  const card = obj(tx?.card_instruction)
  if (card && str(card.checkout_url)) return { kind: 'card', checkoutUrl: str(card.checkout_url) as string }

  const bank = obj(p.blindpay_bank_details)
  if (bank && (method === 'ach' || method === 'wire' || method === 'rtp')) {
    const rail = obj(bank[method])
    const beneficiary = obj(bank.beneficiary)
    const receiving = obj(bank.receiving_bank)
    return {
      kind: 'usBank',
      method,
      memo: str(p.memo_code),
      beneficiaryName: str(beneficiary?.name) ?? '',
      beneficiaryAddress: [str(beneficiary?.address_line_1), str(beneficiary?.address_line_2)].filter(Boolean).join(', '),
      bankName: str(receiving?.name) ?? '',
      routingNumber: str(rail?.routing_number) ?? str(bank.routing_number) ?? '',
      accountNumber: str(rail?.account_number) ?? str(bank.account_number) ?? '',
      accountType: str(bank.account_type) ?? 'Business checking',
    }
  }
  return null
}
