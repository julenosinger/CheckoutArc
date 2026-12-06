/**
 * Cloudflare Worker entry point: serves the built Vite SPA (static assets) and the
 * /api/* routes (same handler as the local Bun server and the old Vercel function).
 *
 * - Static assets are served through the ASSETS binding (SPA fallback in wrangler.jsonc).
 * - /api/* routes run `handleRequest` from server/app.ts.
 * - The D1 binding is injected into the store; env vars/secrets reach the server code via
 *   `process.env` (nodejs_compat_populate_process_env copies text bindings).
 * - Background work (merchant notifications) is registered with `ctx.waitUntil`.
 */
import { ensureReady, handleRequest } from '../server/app.js'
import { runInBackgroundContext } from '../server/lib/background.js'
import { expireStaleOrders } from '../server/lib/orders.js'
import { setD1Database } from '../server/lib/store/index.js'

interface Env {
  DB: D1Database
  ASSETS: Fetcher
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    setD1Database(env.DB)

    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    // The app reads the visitor country from the `cf-ipcountry` header; inject it from
    // the Cloudflare `cf` object so geo detection works without a third-party service.
    const country = (request as Request & { cf?: { country?: string } }).cf?.country
    const headers = new Headers(request.headers)
    if (country) headers.set('cf-ipcountry', country)
    const apiRequest = new Request(request, { headers })

    return runInBackgroundContext((p) => ctx.waitUntil(p), () => handleRequest(apiRequest))
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    setD1Database(env.DB)
    await runInBackgroundContext((p) => ctx.waitUntil(p), async () => {
      await ensureReady()
      await expireStaleOrders()
    })
  },
}
