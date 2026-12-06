/**
 * POST /api/sessions : called by the MERCHANT'S BACKEND (estockmerge.com), never by a browser.
 *
 * Why a server-created session instead of ?amount=10 in the URL:
 * the amount is fixed server-side, so a payer cannot edit the query string and pay less.
 *
 * Authorization: Bearer <MERCHANT_API_KEY>
 * Body: { amount_cents, reference, description?, success_url?, cancel_url?, customer_email?, metadata? }
 * Reply: { id, checkout_url, status, expires_at }
 */
import { config } from '../config.js'
import { AppError } from '../lib/errors.js'
import { asString, hasBearer, json, rateLimit, readJson } from '../lib/http.js'
import { createSession } from '../lib/orders.js'
import type { Order } from '../lib/store/index.js'

function checkoutUrl(req: Request, order: Order): string {
  const base = (process.env.CHECKOUT_PUBLIC_URL ?? new URL(req.url).origin).replace(/\/$/, '')
  return `${base}/checkout?session=${encodeURIComponent(order.id)}`
}

function parse(body: Record<string, unknown>) {
  const metadata: Record<string, string> = {}
  if (body.metadata && typeof body.metadata === 'object') {
    for (const [k, v] of Object.entries(body.metadata)) metadata[k] = String(v)
  }
  return {
    amountCents: typeof body.amount_cents === 'number' ? body.amount_cents : Number.NaN,
    reference: asString(body.reference) ?? '',
    description: asString(body.description),
    successUrl: asString(body.success_url),
    cancelUrl: asString(body.cancel_url),
    customerEmail: asString(body.customer_email),
    metadata,
  }
}

export async function postSession(req: Request): Promise<Response> {
  if (!hasBearer(req, config.merchantApiKey)) throw new AppError(401, 'auth.invalidKey')
  rateLimit(req, 'sessions', 120)
  const order = await createSession(parse(await readJson(req)))
  return json({ id: order.id, checkout_url: checkoutUrl(req, order), status: order.status, expires_at: new Date(order.expiresAt).toISOString() }, 201)
}

/**
 * POST /api/dev/session : test helper used by the home page. Only exists outside production
 * and only for local/test redirects (success/cancel URLs are not accepted here).
 */
export async function postDevSession(req: Request): Promise<Response> {
  if (!config.devSessions) throw new AppError(404, 'not.found')
  rateLimit(req, 'dev-session', 30)
  const body = parse(await readJson(req))
  const order = await createSession({ amountCents: body.amountCents, reference: body.reference, description: body.description, metadata: { source: 'dev' } })
  return json({ id: order.id, checkout_url: checkoutUrl(req, order) }, 201)
}
