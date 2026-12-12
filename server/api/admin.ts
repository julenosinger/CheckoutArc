/**
 * Read-mostly admin API for reconciliation. Protected by ADMIN_TOKEN (Bearer).
 *   GET  /api/admin/orders?status=paid&limit=100
 *   GET  /api/admin/events
 *   POST /api/admin/orders/:id/sync     re-read the payment from the provider
 *   POST /api/admin/orders/:id/resend   re-send the merchant notification
 */
import { config } from '../config.js'
import type { OrderStatus } from '../../shared/types.js'
import { AppError } from '../lib/errors.js'
import { hasBearer, json, rateLimit } from '../lib/http.js'
import { resendMerchantNotification } from '../lib/notify.js'
import { syncOrder } from '../lib/orders.js'
import { getStore, type Order } from '../lib/store/index.js'

export function guard(req: Request): void {
  rateLimit(req, 'admin', 120)
  if (!hasBearer(req, config.adminToken)) throw new AppError(401, 'auth.invalidKey')
}

const view = (o: Order) => ({
  id: o.id,
  reference: o.reference,
  status: o.status,
  amountCents: o.amountCents,
  token: o.token,
  country: o.country,
  method: o.method,
  provider: o.provider,
  paymentId: o.paymentId,
  txHash: o.txHash,
  quote: o.quote ? { senderAmount: o.quote.senderAmount, senderCurrency: o.quote.senderCurrency, rate: o.quote.rate } : null,
  createdAt: o.createdAt,
  paidAt: o.paidAt,
  pixPayout: o.pixPayout,
  lastSyncAt: o.lastSyncAt,
  deliveries: o.deliveries,
})

export async function adminOrders(req: Request): Promise<Response> {
  guard(req)
  const url = new URL(req.url)
  const status = (url.searchParams.get('status') || undefined) as OrderStatus | undefined
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 100) || 100, 500)
  const orders = await getStore().list({ limit, status })
  return json({ orders: orders.map(view) })
}

export async function adminEvents(req: Request): Promise<Response> {
  guard(req)
  return json({ events: await getStore().listEvents(200) })
}

export async function adminSync(req: Request, id: string): Promise<Response> {
  guard(req)
  const order = await syncOrder(id)
  if (!order) throw new AppError(404, 'order.notFound')
  return json({ order: view(order) })
}

export async function adminResend(req: Request, id: string): Promise<Response> {
  guard(req)
  const ok = await resendMerchantNotification(id)
  return json({ sent: ok })
}
