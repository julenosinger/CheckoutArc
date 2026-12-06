/**
 * Payer-facing endpoints (payment creation lives in create-payment.ts):
 *   GET  /api/orders/:id   status of an order (also lazily reconciles with the provider)
 *   POST /api/quote        price a payment method (quote valid ~5 min)
 */
import type { PayerInput, PaymentMethod } from '../../shared/types.js'
import { AppError } from '../lib/errors.js'
import { asString, json, rateLimit, readJson } from '../lib/http.js'
import { createQuote, estimateOrder, getOrderForClient, toPublic } from '../lib/orders.js'

export async function getOrder(req: Request, id: string): Promise<Response> {
  rateLimit(req, 'order', 240)
  return json(toPublic(await getOrderForClient(id)))
}

/** GET /api/orders/:id/estimate?method=pix : indicative local price shown before the payer enters data. */
export async function getEstimate(req: Request, id: string): Promise<Response> {
  rateLimit(req, 'estimate', 60)
  const method = new URL(req.url).searchParams.get('method') as PaymentMethod | null
  if (!method) throw new AppError(400, 'request.invalid')
  return json(await estimateOrder(id, method))
}

export async function postQuote(req: Request): Promise<Response> {
  rateLimit(req, 'quote', 30)
  const body = await readJson(req)
  const sessionId = asString(body.session_id)
  const method = asString(body.method) as PaymentMethod | undefined
  const country = asString(body.country)
  if (!sessionId || !method || !country) throw new AppError(400, 'request.invalid')
  const payer = (body.payer && typeof body.payer === 'object' ? body.payer : {}) as PayerInput
  const order = await createQuote(sessionId, { country, method, payer })
  return json(toPublic(order))
}
