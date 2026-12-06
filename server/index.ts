/**
 * Local / self-hosted server (Bun). In development Vite proxies /api to this process;
 * when `bun run start` runs it in production it also serves the built frontend from dist/.
 * On Vercel this file is not used: api/[...path].ts calls the same handler.
 */
import { existsSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { handleRequest, ensureReady } from './app.js'
import { config } from './config.js'
import { errorResponse } from './lib/http.js'
import { log, logError } from './lib/log.js'
import { expireStaleOrders } from './lib/orders.js'
import { getProvider } from './lib/payment-provider/index.js'
import { getStore } from './lib/store/index.js'

await ensureReady()
const provider = getProvider()

const DIST = join(process.cwd(), 'dist')

/** Serves the built SPA. Unknown paths fall back to index.html for client-side routing. */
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
    const path = new URL(req.url).pathname
    try {
      if (!path.startsWith('/api/')) return await serveStatic(path)
      const res = await handleRequest(req)
      log('http', { method: req.method, path, status: res.status, ms: Date.now() - started })
      return res
    } catch (err) {
      return errorResponse(err)
    }
  },
})

// A long-running process can sweep abandoned sessions itself. On Vercel, Cron calls /api/cron/expire instead.
setInterval(() => {
  expireStaleOrders().catch((e: unknown) => logError('expire.failed', e))
}, 60_000)

log('server.started', { port: config.port, provider: provider.name, testMode: provider.testMode, store: getStore().kind, token: config.settlement.token })
