import { randomUUID } from 'node:crypto'
import { ARC_TESTNET, USDB_CONTRACT, evmAddress, units, type PixPayout, type QuoteContract } from '../../shared/payout.js'
import { config } from '../config.js'
import { AppError } from '../lib/errors.js'
import { json, readJson } from '../lib/http.js'
import { getStore, type Order } from '../lib/store/index.js'
import { guard } from './admin.js'
import { listPixAccounts, treasuryScope } from './treasury.js'

type Row = Record<string, unknown>
function requireValue(condition: unknown, code = 'payout.invalidResponse', status = 502): asserts condition {
  if (!condition) throw new AppError(status, code)
}
function cents(n: unknown, minimum = 0) {
  requireValue(typeof n === 'number' && Number.isSafeInteger(n) && n >= minimum)
  return n
}
const fee = (n: unknown) => n == null ? null : cents(n)
function rate(n: unknown) {
  requireValue(typeof n === 'number' && Number.isFinite(n) && n > 0)
  return n / 100
}

export function parseQuote(q: Row, amount: number, now: number, allowed: string) {
  requireValue(typeof q.id === 'string' && /^qu_[\w-]+$/.test(q.id))
  requireValue(q.sender_amount === amount && cents(amount, 1) === amount)
  const expiresAt = cents(q.expires_at)
  requireValue(expiresAt > now && expiresAt <= now + 330000)
  const c = q.contract as Row | undefined
  const network = c?.network as Row | undefined
  const functionName = typeof c?.functionName === 'string' ? c.functionName : ''
  const tokenAddress = typeof c?.address === 'string' ? c.address.toLowerCase() : ''
  const spenderAddress = typeof c?.blindpayContractAddress === 'string' ? c.blindpayContractAddress.toLowerCase() : ''
  const rawAmount = typeof c?.amount === 'string' ? c.amount : ''
  const chainId = typeof network?.chainId === 'number' ? network.chainId : 0
  // Structural compatibility: every check except the configured spender.
  const compatible = functionName === 'approve' && chainId === ARC_TESTNET &&
    evmAddress(tokenAddress) && tokenAddress === USDB_CONTRACT &&
    rawAmount === units(amount).toString() && evmAddress(spenderAddress)
  // The only address ever used to authorize a transaction. Null unless the quote's
  // spender matches the independently configured BLINDPAY_ARC_TESTNET_SPENDER.
  // Never forward provider-supplied ABI or arbitrary transaction data to the wallet.
  const spender = compatible && allowed && spenderAddress === allowed ? allowed : null
  // Informational, public metadata for the authenticated admin panel only. This is
  // never used to authorize anything: `spender` above is the single source of truth.
  const contract: QuoteContract | null = c
    ? { token: tokenAddress, spender: spenderAddress, amount: rawAmount, chainId, functionName,
        status: spender ? 'validated' : !compatible ? 'divergent' : allowed ? 'divergent' : 'pending' }
    : null
  return {
    quoteId: q.id, expiresAt, sender: amount, receiver: cents(q.receiver_amount, 1),
    rate: rate(q.blindpay_quotation), market: rate(q.commercial_quotation),
    flat: fee(q.flat_fee), partner: fee(q.partner_fee_amount), billed: fee(q.billing_fee_amount),
    spender, contract,
  }
}

async function call(path: string, body?: Row, key?: string): Promise<Row> {
  const bp = config.blindpay
  try {
    const res = await fetch(bp.apiUrl + '/v1/instances/' + encodeURIComponent(bp.instanceId) + path, {
      method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + bp.apiKey, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body && JSON.stringify(body),
    })
    if (!res.ok) throw new Error()
    const data = await res.json()
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
    return data as Row
  } catch { throw new AppError(503, 'payout.unavailable') }
}

async function verifySource(o: Order) {
  const bp = config.blindpay
  const payment = await call('/payins/' + encodeURIComponent(o.paymentId!))
  requireValue(payment.id === o.paymentId && payment.status === 'completed' && payment.token === 'USDB' &&
    payment.network === 'arc_testnet' && payment.receiver_amount === o.amountCents &&
    payment.customer_id === bp.customerId && payment.instance_id === bp.instanceId && evmAddress(payment.address),
    'payout.source', 409)
  const wallet = await call('/customers/' + bp.customerId + '/blockchain-wallets/' + encodeURIComponent(bp.walletId))
  requireValue(wallet.id === bp.walletId && wallet.customer_id === bp.customerId && wallet.network === 'arc_testnet' &&
    evmAddress(wallet.address) && payment.address.toLowerCase() === wallet.address.toLowerCase(), 'payout.source', 409)
  return wallet.address.toLowerCase()
}

async function verifyAllowance(p: PixPayout) {
  requireValue(p.spender && p.spender === config.blindpay.arcSpender && evmAddress(p.spender), 'payout.disabled', 403)
  const arg = (a: string) => a.slice(2).padStart(64, '0')
  const data = '0xdd62ed3e' + arg(p.wallet) + arg(p.spender)
  // Read the exact allowance independently of the browser before reserving an exit.
  try {
    const res = await fetch('https://rpc.testnet.arc.io', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: USDB_CONTRACT, data }, 'latest'] }),
    })
    const { result } = await res.json() as { result?: string }
    if (!res.ok || !result || !/^0x[0-9a-f]{64}$/i.test(result)) throw new Error()
    requireValue(BigInt(result) === units(p.sender), 'payout.allowance', 409)
  } catch (err) {
    if (err instanceof AppError) throw err
    throw new AppError(503, 'payout.unavailable')
  }
}

function eligible(o: Order) {
  requireValue(o.provider === 'blindpay' && o.token === 'USDB' && o.status === 'paid' && o.paymentId, 'payout.ineligible', 409)
}

function transition(p: PixPayout, status: PixPayout['status']): PixPayout {
  if (p.status === status) return p
  const at = Date.now()
  const history = p.history ?? [{ status: p.status, at: p.updatedAt }]
  return { ...p, status, updatedAt: at, history: [...history, { status, at }] }
}

// Recover a lost POST response via the provider's quote, even outside the admin page.
export async function reconcileWebhook(id: string, complete: boolean, refund: boolean) {
  requireValue(/^po_[\w-]+$/.test(id))
  const data = await call('/payouts/' + id)
  requireValue(data.id === id && typeof data.quote_id === 'string' && /^qu_[\w-]+$/.test(data.quote_id))
  const order = await getStore().findByPayoutQuote(data.quote_id)
  const p = order?.pixPayout
  if (!order || !p || p.status === 'quoted') return 'unmatched'
  requireValue(order.provider === 'blindpay' && order.token === 'USDB' && order.amountCents === p.sender)
  requireValue(!refund || data.status === 'refunded')
  requireValue(!complete || !['processing', 'on_hold'].includes(String(data.status)))
  return (await applyPayout(order.id, p, id, data)).status
}

async function reconcile(orderId: string, p: PixPayout, id: string) {
  requireValue(/^po_[\w-]+$/.test(id))
  const data = await call('/payouts/' + id)
  return json(await applyPayout(orderId, p, id, data))
}

async function applyPayout(orderId: string, p: PixPayout, id: string, data: Row) {
  const status = data.status
  requireValue(data.id === id && data.quote_id === p.quoteId && data.instance_id === config.blindpay.instanceId &&
    data.customer_id === config.blindpay.customerId && data.network === 'arc_testnet' && data.token === 'USDB' &&
    data.sender_amount === p.sender && data.receiver_amount === p.receiver && data.currency === 'BRL' &&
    evmAddress(data.sender_wallet_address) && data.sender_wallet_address.toLowerCase() === p.wallet &&
    (!data.bank_account_id || data.bank_account_id === p.accountId) && (!data.type || data.type === 'pix'))
  requireValue(status === 'processing' || status === 'on_hold' || status === 'completed' || status === 'failed' || status === 'refunded')
  const updated = await getStore().update(orderId, current => {
    const saved = current.pixPayout
    requireValue(saved?.quoteId === p.quoteId && (!saved.id || saved.id === id) && saved.status !== 'quoted', 'payout.conflict', 409)
    if (saved.status === 'refunded' || (['completed', 'failed'].includes(saved.status) && status !== 'refunded')) return
    current.pixPayout = transition({ ...saved, id }, status)
  })
  requireValue(updated?.pixPayout)
  return updated.pixPayout
}

export async function payout(req: Request, orderId: string, action: string) {
  guard(req)
  const bp = config.blindpay
  requireValue(config.provider === 'blindpay' && config.settlement.token === 'USDB' &&
    /^re_[\w-]+$/.test(bp.customerId) && bp.instanceId && bp.walletId, 'payout.disabled', 403)
  const store = getStore()
  const o = await store.get(orderId)
  requireValue(o, 'order.notFound', 404)
  const previous = o.pixPayout
  const body = await readJson(req, 1024)
  if (action === 'sync') {
    const id = previous?.id ?? body.id
    requireValue(previous && previous.status !== 'quoted' && typeof id === 'string' && /^po_[\w-]+$/.test(id), 'payout.conflict', 409)
    return reconcile(orderId, previous, id)
  }
  requireValue(action === 'quote' || action === 'confirm', 'payout.invalid', 400)
  eligible(o)
  const choice = await store.getPreference(treasuryScope())
  requireValue(choice && choice.accountId && choice.revision === body.revision, 'payout.preference', 409)
  const account = (await listPixAccounts(bp.customerId)).find(a => a.id === choice.accountId)
  requireValue(account && account.id === body.accountId, 'payout.preference', 409)
  const wallet = await verifySource(o)
  if (action === 'quote') {
    requireValue(!previous || previous.status === 'quoted', 'payout.conflict', 409)
    const q = await call('/quotes', {
      bank_account_id: account.id, network: 'arc_testnet', token: 'USDB',
      currency_type: 'sender', request_amount: o.amountCents, cover_fees: false,
    }, randomUUID())
    const next: PixPayout = { ...parseQuote(q, o.amountCents, Date.now(), bp.arcSpender),
      wallet, revision: choice.revision, accountId: account.id, suffix: account.suffix, status: 'quoted', updatedAt: Date.now() }
    await store.update(orderId, current => {
      eligible(current)
      requireValue(!current.pixPayout || (current.pixPayout.status === 'quoted' && current.pixPayout.quoteId === previous?.quoteId), 'payout.conflict', 409)
      current.pixPayout = next
    })
    return json(next)
  }
  requireValue(previous?.status === 'quoted' && previous.quoteId === body.quoteId && previous.wallet === wallet &&
    previous.accountId === account.id && previous.revision === choice.revision && previous.suffix === account.suffix &&
    previous.sender === o.amountCents && body.confirm === true, 'payout.conflict', 409)
  requireValue(previous.expiresAt > Date.now(), 'payout.expired', 409)
  await verifyAllowance(previous)
  const latest = await store.getPreference(treasuryScope())
  requireValue(latest?.revision === previous.revision && latest.accountId === account.id, 'payout.preference', 409)
  // Persist before sending. A lost response must be reconciled, never silently reissued.
  await store.update(orderId, current => {
    eligible(current)
    requireValue(current.pixPayout?.status === 'quoted' && current.pixPayout.quoteId === previous.quoteId, 'payout.conflict', 409)
    requireValue(previous.expiresAt > Date.now(), 'payout.expired', 409)
    current.pixPayout = transition(previous, 'submitting')
  })
  const result = await call('/payouts/evm', { quote_id: previous.quoteId, sender_wallet_address: wallet }, 'pix-' + previous.quoteId)
  const id = result.id
  requireValue(typeof id === 'string' && /^po_[\w-]+$/.test(id) && (!result.bank_account_id || result.bank_account_id === account.id))
  // Retain the provider id even when its subsequent status lookup times out.
  await store.update(orderId, current => {
    const saved = current.pixPayout
    requireValue(saved?.quoteId === previous.quoteId && (!saved.id || saved.id === id), 'payout.conflict', 409)
    if (!saved.id) current.pixPayout = { ...saved, id, updatedAt: Date.now() }
  })
  return reconcile(orderId, previous, id)
}
