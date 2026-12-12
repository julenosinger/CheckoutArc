import { bridge } from './api/bridge.js'
import { payout } from './api/payout.js'
import { treasury } from './api/treasury.js'
/**
 * Runtime-neutral request handler: `(Request) => Response`.
 * Used by the local Bun server (server/index.ts) and by the Vercel function (api/[...path].ts).
 * Nothing in here may depend on Bun-only APIs or on a long-lived process.
 */
import { assertProductionConfig } from './config.js'
import { adminEvents, adminOrders, adminResend, adminSync } from './api/admin.js'
import { getEstimate, getOrder, postQuote } from './api/checkout.js'
import { cronExpire } from './api/cron.js'
import { postCreatePayment } from './api/create-payment.js'
import { getConfig, getGeo, mockCardPage } from './api/misc.js'
import { postDevSession, postSession } from './api/sessions.js'
import { handleWebhook } from './api/webhook.js'
import { errorResponse, json } from './lib/http.js'
import { getProvider } from './lib/payment-provider/index.js'
import { getStore } from './lib/store/index.js'

let ready: Promise<void> | null = null

/** Validates configuration and creates tables once per process (once per cold start on Vercel). */
export function ensureReady(): Promise<void> {
  ready ??= (async () => {
    assertProductionConfig()
    await getStore().init()
  })().catch((err: unknown) => {
    ready = null // try again on the next request instead of caching a failed start
    throw err
  })
  return ready
}

async function route(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/'
  const m = req.method
  const provider = getProvider()

  if (m === 'GET' && path === '/api/health') return json({ ok: true, provider: provider.name, store: getStore().kind })
  if (m === 'GET' && path === '/api/config') return getConfig()
  if (m === 'GET' && path === '/api/geo') return getGeo(req)
  if (m === 'POST' && path === '/api/sessions') return postSession(req)
  if (m === 'POST' && path === '/api/bridge/session') return bridge(req)
  if (m === 'POST' && path === '/api/dev/session') return postDevSession(req)
  if (m === 'POST' && path === '/api/quote') return postQuote(req)
  if (m === 'POST' && path === '/api/create-payment') return postCreatePayment(req)
  if (m === 'POST' && path === '/api/webhook') return handleWebhook(req)
  if (m === 'GET' && path === '/api/cron/expire') return cronExpire(req)
  if ((m === 'GET' || m === 'POST') && path === '/api/admin/treasury') return treasury(req)
  if (m === 'POST' && path === '/api/admin/treasury/accounts') return treasury(req, true)
  if (m === 'GET' && path === '/api/admin/orders') return adminOrders(req)
  if (m === 'GET' && path === '/api/admin/events') return adminEvents(req)

  const estimate = /^\/api\/orders\/([\w-]+)\/estimate$/.exec(path)
  if (m === 'GET' && estimate) return getEstimate(req, estimate[1] as string)
  const order = /^\/api\/orders\/([\w-]+)$/.exec(path)
  if (m === 'GET' && order) return getOrder(req, order[1] as string)
  const pixAction = /^\/api\/admin\/orders\/([\w-]+)\/pix\/(quote|confirm|sync)$/.exec(path)
  if (m === 'POST' && pixAction) return payout(req, pixAction[1]!, pixAction[2]!)
  const adminAction = /^\/api\/admin\/orders\/([\w-]+)\/(sync|resend)$/.exec(path)
  if (m === 'POST' && adminAction) {
    const id = adminAction[1] as string
    return adminAction[2] === 'sync' ? adminSync(req, id) : adminResend(req, id)
  }
  const mockCard = /^\/api\/mock\/card\/([\w-]+)$/.exec(path)
  if (m === 'GET' && mockCard && provider.testMode) return mockCardPage(mockCard[1] as string)

  return json({ error: { code: 'not.found' } }, 404)
}

export async function handleRequest(req: Request): Promise<Response> {
  try {
    await ensureReady()
    return await route(req)
  } catch (err) {
    return errorResponse(err)
  }
}
