/**
 * POST /api/create-payment : turns a valid quote into a payment at the provider and returns
 * the instructions (Pix QR, CLABE, bank details, PSE link, hosted card page).
 *
 * Body: { session_id, quote_id }
 * Safe to retry/double-click: the provider call carries an idempotency key bound to
 * (order, quote), and once a payment exists the order's payment method is locked
 * (a payin cannot be cancelled).
 */
import { AppError } from '../lib/errors.js'
import { asString, json, rateLimit, readJson } from '../lib/http.js'
import { createPayment, toPublic } from '../lib/orders.js'

export async function postCreatePayment(req: Request): Promise<Response> {
  rateLimit(req, 'payment', 12)
  const body = await readJson(req)
  const sessionId = asString(body.session_id)
  const quoteId = asString(body.quote_id)
  if (!sessionId || !quoteId) throw new AppError(400, 'request.invalid')
  return json(toPublic(await createPayment(sessionId, quoteId)))
}
