/**
 * POST /api/webhook : payment confirmations from the provider.
 *
 * Critical points:
 *  1. The signature is verified on the RAW body before anything is parsed or trusted.
 *  2. Handling is idempotent (provider retries are normal): a repeated event changes nothing.
 *  3. The payment is re-read from the provider API, so a state change is never accepted on the
 *     strength of the webhook payload alone.
 *  4. A non-2xx answer makes the provider retry, which covers the race where the "completed"
 *     webhook arrives before we stored the payment id.
 */
import { reconcileWebhook } from './payout.js'
import { log, logError } from '../lib/log.js'
import { json } from '../lib/http.js'
import { applyPayment } from '../lib/orders.js'
import { getProvider, WebhookSignatureError, type ProviderPayment } from '../lib/payment-provider/index.js'
import { getStore } from '../lib/store/index.js'

export async function handleWebhook(req: Request): Promise<Response> {
  const raw = await req.text()
  if (raw.length > 200_000) return json({ error: { code: 'request.tooLarge' } }, 413)

  const provider = getProvider()
  let event
  try {
    event = provider.parseWebhook(raw, req.headers)
  } catch (err) {
    if (err instanceof WebhookSignatureError) {
      log('webhook.rejected', { reason: err.message })
      return json({ error: { code: 'webhook.invalidSignature' } }, 401)
    }
    logError('webhook.unparseable', err)
    return json({ error: { code: 'webhook.invalid' } }, 400)
  }

  const store = getStore()
  // Only acknowledged events are recorded under the original Svix id.
  // A failed lookup or verification must remain eligible for redelivery.
  if (await store.hasEvent(event.id)) return json({ received: true })
  const now = Date.now()

  if (event.kind === 'payout') {
    if (!event.paymentId || !/^po_[\w-]+$/.test(event.paymentId)) return json({ error: { code: 'webhook.invalid' } }, 400)
    try {
      const status = await reconcileWebhook(event.paymentId, event.type === 'payout.complete', event.status === 'refunded')
      await store.recordEvent({ id: event.id, type: event.type, paymentId: event.paymentId,
        outcome: 'payout:' + status, receivedAt: now })
      return json({ received: true })
    } catch {
      log('webhook.payout.retry', { payment: event.paymentId })
      return json({ error: { code: 'webhook.retry' } }, 503)
    }
  }

  if (event.kind === 'ignored' || !event.paymentId) {
    await store.recordEvent({ id: event.id, type: event.type, paymentId: null, outcome: 'ignored', receivedAt: now })
    return json({ received: true })
  }

  const order = await store.findByPayment(event.paymentId)
  if (!order) {
    log('webhook.unmatched', { type: event.type, payment: event.paymentId })
    await store.recordEvent({ id: `unmatched:${event.id}:${now}`, type: event.type, paymentId: event.paymentId, outcome: 'unmatched', receivedAt: now })
    // payin.new can legitimately beat our own write; later events are retried by the provider.
    return event.kind === 'created' ? json({ received: true }) : json({ error: { code: 'webhook.unmatched' } }, 404)
  }

  let payment: ProviderPayment
  try {
    payment = await provider.getPayment(event.paymentId)
    if (payment.id !== event.paymentId) throw new Error('provider returned a different payment')
  } catch (err) {
    logError('webhook.refetch.failed', err, { payment: event.paymentId })
    return json({ error: { code: 'webhook.retry' } }, 503)
  }

  if (event.kind === 'completed' && (payment.status === 'processing' || payment.status === 'on_hold')) {
    return json({ error: { code: 'webhook.retry' } }, 503)
  }
  await applyPayment(order.id, payment)
  const first = await store.recordEvent({ id: event.id, type: event.type, paymentId: event.paymentId, outcome: `applied:${payment.status}`, receivedAt: now })
  log('webhook.applied', { type: event.type, order: order.id, status: payment.status, duplicate: !first })
  return json({ received: true })
}
