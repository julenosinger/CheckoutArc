/**
 * Checkout API server (Bun). In development Vite proxies /api to this process;
 * in production it also serves the built frontend from dist/ so one process is enough.
 */
import { existsSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { assertProductionConfig, config } from './config'
import { adminEvents, adminOrders, adminResend, adminSync } from './api/admin'
import { getEstimate, getOrder, postQuote } from './api/checkout'
import { postCreatePayment } from './api/create-payment'
import { getConfig, getGeo, mockCardPage } from './api/misc'
import { postDevSession, postSession } from './api/sessions'
import { handleWebhook } from './api/webhook'
import { errorResponse, json } from './lib/http'
import { log, logError } from './lib/log'
import { expireStaleOrders } from './lib/orders'
import { getProvider } from './lib/payment-provider'
import { getStore } from './lib/store'

assertProductionConfig()
await getStore().init()
const provider = getProvider()

const DIST = join(process.cwd(), 'dist')

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname
  const m = req.method

  if (m === 'GET' && path === '/api/health') return json({ ok: true, provider: provider.name, store: getStore().kind })
  if (m === 'GET' && path === '/api/config') return getConfig()
  if (m === 'GET' && path === '/api/geo') return getGeo(req)
  if (m === 'POST' && path === '/api/sessions') return postSession(req)
  if (m === 'POST' && path === '/api/dev/session') return postDevSession(req)
  if (m === 'POST' && path === '/api/quote') return postQuote(req)
  if (m === 'POST' && path === '/api/create-payment') return postCreatePayment(req)
  if (m === 'POST' && path === '/api/webhook') return handleWebhook(req)
  if (m === 'GET' && path === '/api/admin/orders') return adminOrders(req)
  if (m === 'GET' && path === '/api/admin/events') return adminEvents(req)

  const estimate = /^\/api\/orders\/([\w-]+)\/estimate$/.exec(path)
  if (m === 'GET' && estimate) return getEstimate(req, estimate[1] as string)
  const order = /^\/api\/orders\/([\w-]+)$/.exec(path)
  if (m === 'GET' && order) return getOrder(req, order[1] as string)
  const adminAction = /^\/api\/admin\/orders\/([\w-]+)\/(sync|resend)$/.exec(path)
  if (m === 'POST' && adminAction) {
    const id = adminAction[1] as string
    return adminAction[2] === 'sync' ? adminSync(req, id) : adminResend(req, id)
  }
  const mockCard = /^\/api\/mock\/card\/([\w-]+)$/.exec(path)
  if (m === 'GET' && mockCard && provider.testMode) return mockCardPage(mockCard[1] as string)

  if (path.startsWith('/api/')) return json({ error: { code: 'not.found' } }, 404)
  return serveStatic(path)
}

/** Serves the built SPA (production). Unknown paths fall back to index.html for client-side routing. */
async function serveStatic(path: string): Promise<Response> {
  if (!existsSync(DIST)) return new Response('Frontend not built. Run `bun run build` or use the Vite dev server.', { status: 404 })
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, '')
  const file = Bun.file(join(DIST, safe))
  if (safe !== '/' && (await file.exists())) return new Response(file)
  return new Response(Bun.file(join(DIST, 'index.html')), { headers: { 'content-type': 'text/html; charset=utf-8' } })
}

Bun.serve({
  port: config.port,
  async fetch(req) {
    const started = Date.now()
    try {
      const res = await route(req)
      if (new URL(req.url).pathname.startsWith('/api/')) {
        log('http', { method: req.method, path: new URL(req.url).pathname, status: res.status, ms: Date.now() - started })
      }
      return res
    } catch (err) {
      return errorResponse(err)
    }
  },
})

setInterval(() => {
  expireStaleOrders().catch((e: unknown) => logError('expire.failed', e))
}, 60_000)

log('server.started', { port: config.port, provider: provider.name, testMode: provider.testMode, store: getStore().kind, token: config.settlement.token })
