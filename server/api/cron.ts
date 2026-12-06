/**
 * GET /api/cron/expire : marks unpaid sessions past their expiry as expired and tells the merchant.
 * Called by Vercel Cron (see vercel.json), which sends `Authorization: Bearer $CRON_SECRET`.
 * Sessions also expire lazily when a payer opens them, so this only covers abandoned ones.
 */
import { config } from '../config.js'
import { AppError } from '../lib/errors.js'
import { hasBearer, json } from '../lib/http.js'
import { expireStaleOrders } from '../lib/orders.js'

export async function cronExpire(req: Request): Promise<Response> {
  if (!hasBearer(req, config.cronSecret)) throw new AppError(401, 'auth.invalidKey')
  await expireStaleOrders()
  return json({ ok: true })
}
