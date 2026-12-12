import { handleWebhook } from '../api/webhook.js'
import { getProvider, ProviderError } from './payment-provider/index.js'
import { MemoryStore } from './store/memory.js'
import { afterEach, beforeEach, expect, test, spyOn, mock } from 'bun:test'
import { Database } from 'bun:sqlite'
import { config } from '../config.js'
import { applyPayment, createSession, createQuote, createPayment, expireOrder } from './orders.js'
import { getStore, setD1Database } from './store/index.js'
import type { D1Database } from './store/d1.js'

// Run actual D1 statements against an isolated SQLite database, including CAS retries.
let db: Database
const original = { ...config }
beforeEach(async () => {
  Object.assign(config, { merchantWebhookUrl: '', provider: 'mock', minAmountCents: 1000, maxAmountCents: 1000000 })
  db = new Database(':memory:')
  setD1Database({
    prepare(query: string) {
      const stmt = db.query(query)
      let args: (string | number | null)[] = []
      return {
        bind(...params: typeof args) { args = params; return this },
        async first() { return stmt.get(...args) },
        async run() { return { success: true, meta: stmt.run(...args) } },
      }
    },
  } as unknown as D1Database)
  await getStore().init()
})
afterEach(() => {
  setD1Database(null)
  mock.restore()
  db.close()
  Object.assign(config, original)
})
const input = { reference: 'sale-1', amountCents: 5000 }
const completed = { status: 'completed', instructions: null, txHash: 'hash' } as const

test('parallel checkouts share one active session and reject conflicting prices', async () => {
  const orders = await Promise.all(Array.from({ length: 8 }, () => createSession(input)))
  expect(new Set(orders.map(o => o.id)).size).toBe(1)
  await expect(createSession({ ...input, amountCents: 5001 })).rejects.toMatchObject({ status: 409 })
})

test('processing survives link expiry, including a delayed confirmation', async () => {
  const order = await createSession(input)
  await getStore().update(order.id, o => { o.status = 'processing'; o.paymentId = 'pi_1'; o.expiresAt = 1 })
  expect((await createSession(input)).id).toBe(order.id)
  expect((await applyPayment(order.id, completed))?.status).toBe('paid')
  await expect(createSession(input)).rejects.toMatchObject({ code: 'session.alreadyPaid' })
})

test('refund after payment preserves paidAt and resists stale events', async () => {
  const { id } = await createSession(input)
  await getStore().update(id, o => { o.status = 'processing'; o.paymentId = 'pi_1' })
  const paid = await applyPayment(id, completed)
  expect((await applyPayment(id, { ...completed, status: 'failed' }))?.status).toBe('paid')
  const refund = await applyPayment(id, { ...completed, status: 'refunded' })
  expect(refund?.status).toBe('refunded')
  expect(refund?.paidAt).toBe(paid?.paidAt)
  expect((await applyPayment(id, completed))?.status).toBe('refunded')
})

test('an unpaid expired session can be replaced once', async () => {
  const { id } = await createSession(input)
  await getStore().update(id, o => { o.expiresAt = 1 })
  const replacement = await createSession(input)
  expect(replacement.id).not.toBe(id)
  expect((await getStore().get(id))?.status).toBe('expired')
  expect((await createSession(input)).id).toBe(replacement.id)
})

const pix = { method: 'pix', country: 'BR', payer: { fullName: 'Test Buyer', email: 'buyer@example.com', taxId: '12345678909' } } as const
async function quotedOrder() {
  const { id } = await createSession(input)
  const order = await createQuote(id, pix)
  return { id, quoteId: order.quote!.id }
}
test('double submit calls the provider once and prevents replacement quotes', async () => {
  const { id, quoteId } = await quotedOrder()
  const pay = spyOn(getProvider(), 'createPayment').mockResolvedValue({ id: 'pi_1', ...completed })
  await Promise.allSettled([createPayment(id, quoteId), createPayment(id, quoteId)])
  expect(pay).toHaveBeenCalledTimes(1)
  expect((await createPayment(id, quoteId)).status).toBe('paid')
  await expect(createQuote(id, pix)).rejects.toMatchObject({ status: 409 })
  expect(pay).toHaveBeenCalledTimes(1)
})

test('ambiguous timeout pins the quote, even across expiration, and reuses the provider key', async () => {
  const { id, quoteId } = await quotedOrder()
  const pay = spyOn(getProvider(), 'createPayment')
    .mockRejectedValueOnce(new ProviderError('timeout', 'payments.unavailable', 503))
    .mockResolvedValueOnce({ id: 'pi_1', ...completed })
  await expect(createPayment(id, quoteId)).rejects.toMatchObject({ status: 503 })
  await expect(createQuote(id, pix)).rejects.toMatchObject({ status: 409 })
  await getStore().update(id, o => { o.paymentAttemptAt = Date.now() - 31000; o.expiresAt = 1 })
  expect((await expireOrder(id))?.status).toBe('open')
  expect((await createSession(input)).id).toBe(id)
  expect((await createPayment(id, quoteId)).status).toBe('paid')
  expect(pay.mock.calls[0]?.[0].idempotencyKey).toBe(pay.mock.calls[1]?.[0].idempotencyKey)
})

test('definitive rejection releases the quote, expired quotes never submit', async () => {
  const { id, quoteId } = await quotedOrder()
  const pay = spyOn(getProvider(), 'createPayment').mockRejectedValue(new ProviderError('rejected', 'payments.rejected', 400))
  await expect(createPayment(id, quoteId)).rejects.toMatchObject({ status: 400 })
  await createQuote(id, pix)
  await getStore().update(id, o => { o.quote!.expiresAt = 1 })
  const order = await getStore().get(id)
  await expect(createPayment(id, order!.quote!.id)).rejects.toMatchObject({ code: 'quote.expired' })
  expect(pay).toHaveBeenCalledTimes(1)
})

test('unavailable or mismatched provider payment cannot confirm a webhook', async () => {
  const { id } = await createSession(input)
  await getStore().update(id, o => { o.status = 'processing'; o.paymentId = 'pi_1' })
  const provider = getProvider()
  spyOn(provider, 'parseWebhook').mockReturnValue({ id: 'evt', type: 'payin.complete', kind: 'completed', paymentId: 'pi_1', status: 'completed' })
  spyOn(provider, 'getPayment').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ id: 'pi_wrong', ...completed }).mockResolvedValue({ id: 'pi_1', ...completed })
  const send = () => handleWebhook(new Request('https://example.com/api/webhook', { method: 'POST', body: '{}' }))
  expect((await send()).status).toBe(503)
  expect((await send()).status).toBe(503)
  expect((await getStore().get(id))?.status).toBe('processing')
  expect((await send()).status).toBe(200)
  expect((await send()).status).toBe(200)
  expect((await getStore().get(id))?.status).toBe('paid')
  expect((await getStore().get(id))?.merchantNotified).toBe('paid')
})

test('memory store protects the same reference while permitting failed payment retries', async () => {
  const memory = new MemoryStore()
  const o = await createSession(input)
  expect(await memory.create(o)).toBe(true)
  expect(await memory.create({ ...o, id: 'duplicate' })).toBe(false)
  await memory.update(o.id, current => { current.status = 'failed' })
  expect(await memory.create({ ...o, id: 'retry' })).toBe(true)
})

test('a rejected retry cannot clear a previously ambiguous payment', async () => {
  const { id, quoteId } = await quotedOrder()
  spyOn(getProvider(), 'createPayment')
    .mockRejectedValueOnce(new ProviderError('timeout', 'payments.unavailable', 503))
    .mockRejectedValueOnce(new ProviderError('rejected', 'payments.rejected', 400))
  await expect(createPayment(id, quoteId)).rejects.toMatchObject({ status: 503 })
  await getStore().update(id, o => { o.paymentAttemptAt = Date.now() - 31000 })
  await expect(createPayment(id, quoteId)).rejects.toMatchObject({ status: 400 })
  await expect(createQuote(id, pix)).rejects.toMatchObject({ status: 409 })
})

test('concurrent writes on D1 preserve both changes even with a frozen clock', async () => {
  const { id } = await createSession(input)
  spyOn(Date, 'now').mockReturnValue(Date.now())
  await Promise.all([1, 2, 3].map(() => getStore().update(id, o => { o.quoteAttempt++ })))
  expect((await getStore().get(id))?.quoteAttempt).toBe(3)
})

test('BlindPay completion requires an exact receiver amount including on immediate confirmation', async () => {
  const { id } = await createSession(input)
  await getStore().update(id, o => { o.provider = 'blindpay'; o.status = 'processing'; o.paymentId = 'pi_1' })
  for (const receiverAmountCents of [undefined, null, 4999, 5001, 5000.01]) {
    await expect(applyPayment(id, { ...completed, receiverAmountCents })).rejects.toMatchObject({ status: 503 })
    const pending = await getStore().get(id)
    expect(pending?.status).toBe('processing')
    expect(pending?.paidAt).toBeNull()
    expect(pending?.merchantNotified).toBeNull()
  }
  expect((await applyPayment(id, { ...completed, receiverAmountCents: 5000 }))?.status).toBe('paid')
})
