import { bridgeSettings, snapshot } from './bridge.js'
/**
 * Notifies the merchant's main app (estockmerge.com) when an order changes to a final status.
 *
 * The request is signed so the main app can trust it:
 *   X-Checkout-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
 * keyed with MERCHANT_WEBHOOK_SECRET. The main app must verify it (see examples/verify-checkout-webhook.ts).
 */
import { createHmac } from 'node:crypto'
import { config } from '../config.js'
import { log, logError } from './log.js'
import { getStore, type Order } from './store/index.js'

const EVENT_BY_STATUS: Record<string, string> = {
  paid: 'checkout.session.completed',
  failed: 'checkout.session.payment_failed',
  refunded: 'checkout.session.refunded',
  expired: 'checkout.session.expired',
}

const RETRY_DELAYS_MS = [0, 2_000, 10_000, 30_000]

export function signMerchantPayload(secret: string, body: string, ts: number = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')
  return `t=${ts},v1=${v1}`
}

/**
 * Atomically claims the notification for the order's current status (so each
 * transition is sent once even if a webhook and a poll race), then delivers with retries.
 */
export async function notifyMerchant(orderId: string): Promise<void> {
  const store = getStore()
  let claimed: Order | null = null
  await store.update(orderId, (o) => {
    // A failed D1 compare-and-swap may replay this callback on a newer row.
    claimed = null
    if (!EVENT_BY_STATUS[o.status] || o.merchantNotified === o.status) return
    o.merchantNotified = o.status
    claimed = structuredClone(o)
  })
  const order = claimed as Order | null
  if (!order) return
  if (!(order.sandboxBridge ? bridgeSettings() : config.merchantWebhookUrl)) {
    log('merchant.notify.skipped', { order: order.id, reason: 'MERCHANT_WEBHOOK_URL not set' })
    return
  }
  await deliver(order, EVENT_BY_STATUS[order.status] as string)
}

/** Re-sends the current status (admin "resend"). */
export async function resendMerchantNotification(orderId: string): Promise<boolean> {
  const order = await getStore().get(orderId)
  if (!order || !EVENT_BY_STATUS[order.status] || !(order.sandboxBridge ? bridgeSettings() : config.merchantWebhookUrl)) return false
  await deliver(order, EVENT_BY_STATUS[order.status] as string)
  return true
}

async function deliver(order: Order, event: string): Promise<void> {
  const settings = order.sandboxBridge ? bridgeSettings() : null
  if (order.sandboxBridge && (!settings || order.token !== 'USDB')) return
  const body = JSON.stringify(settings ? snapshot(order) : {
    type: event,
    data: {
      session_id: order.id,
      reference: order.reference,
      description: order.description,
      customer_name: order.customerName,
      customer_email: order.customerEmail,
      status: order.status,
      amount_cents: order.amountCents,
      currency: 'USD',
      settlement_token: order.token,
      payment_method: order.method,
      country: order.country,
      tx_hash: order.txHash,
      paid_at: order.paidAt ? new Date(order.paidAt).toISOString() : null,
      metadata: order.metadata,
    },
  })

  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await new Promise((r) => setTimeout(r, delay))
    let httpStatus: number | null = null
    try {
      const res = await fetch(settings?.url ?? config.merchantWebhookUrl, {
        ...(settings ? { redirect: 'error' as const } : {}),
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-checkout-signature': signMerchantPayload(settings?.signing ?? config.merchantWebhookSecret, body),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      })
      httpStatus = res.status
    } catch (err) {
      logError('merchant.notify.error', err, { order: order.id, type: event })
    }
    const ok = httpStatus !== null && httpStatus >= 200 && httpStatus < 300
    await getStore().update(order.id, (o) => {
      o.deliveries = [...o.deliveries, { at: Date.now(), event, httpStatus, ok }].slice(-20)
    })
    log('merchant.notify', { order: order.id, type: event, httpStatus, ok })
    if (ok) return
  }
}
