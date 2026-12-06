/**
 * EXAMPLE for the main app: receive the checkout's result and mark your order paid.
 * Point MERCHANT_WEBHOOK_URL on the checkout at the route that runs this, and share
 * MERCHANT_WEBHOOK_SECRET with the main app (as CHECKOUT_WEBHOOK_SECRET below).
 *
 * Header:  X-Checkout-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
 * Events:  checkout.session.completed | .payment_failed | .refunded | .expired
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyCheckoutSignature(rawBody: string, header: string | null, secret: string, toleranceSeconds = 300): boolean {
  if (!header) return false
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > toleranceSeconds) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest()
  const given = Buffer.from(parts.v1 ?? '', 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Framework-agnostic handler: pass the RAW body text, not parsed JSON. */
export async function handleCheckoutWebhook(req: Request): Promise<Response> {
  const raw = await req.text()
  if (!verifyCheckoutSignature(raw, req.headers.get('x-checkout-signature'), process.env.CHECKOUT_WEBHOOK_SECRET ?? '')) {
    return new Response('invalid signature', { status: 401 })
  }
  const event = JSON.parse(raw) as { type: string; data: { reference: string; status: string; tx_hash: string | null } }

  // Idempotent: the checkout retries until it gets a 2xx, so the same event can arrive twice.
  if (event.type === 'checkout.session.completed') {
    // markOrderPaid(event.data.reference, event.data.tx_hash)
  }
  return new Response('ok')
}
