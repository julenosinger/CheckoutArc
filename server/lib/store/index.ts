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
      if (config.isProd) console.warn('[checkout] DATABASE_URL is not set: orders are kept in memory and can be lost between requests on serverless. Fine for a demo only.')
      store = new MemoryStore()
    }
  }
  return store as Store
}
