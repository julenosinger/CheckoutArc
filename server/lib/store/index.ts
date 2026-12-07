import { config } from '../../config.js'
import { D1Store, type D1Database } from './d1.js'
import { MemoryStore } from './memory.js'
import { PostgresStore } from './postgres.js'
import type { Store } from './types.js'

export type * from './types.js'

let store: Store | null = null
let d1: D1Database | null = null

/**
 * Called by the Cloudflare Worker entry before each request, with the D1 binding
 * from `env`. When set, D1 is always used; otherwise we fall back to PostgreSQL
 * (`DATABASE_URL`) or in-memory (development / demo).
 */
export function setD1Database(db: D1Database | null): void {
  d1 = db
  store = null
}

export function getStore(): Store {
  if (!store) {
    if (d1) {
      store = new D1Store(d1)
    } else if (config.databaseUrl) {
      store = new PostgresStore(config.databaseUrl)
    } else {
      // Real payments must survive restarts, so the memory store is refused when BlindPay is live.
      // Persistent storage is D1 (Cloudflare) or DATABASE_URL (Postgres on Vercel/self-hosted).
      if (config.isProd && config.provider === 'blindpay') {
        throw new Error('Invalid production config:\n- persistent storage is required (set DATABASE_URL or use the D1 binding): orders must survive restarts')
      }
      if (config.isProd) console.warn('[checkout] DATABASE_URL is not set: orders are kept in memory and can be lost between requests on serverless. Fine for a demo only.')
      store = new MemoryStore()
    }
  }
  return store as Store
}
