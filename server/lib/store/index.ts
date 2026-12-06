import { config } from '../../config.js'
import { MemoryStore } from './memory.js'
import { PostgresStore } from './postgres.js'
import type { Store } from './types.js'

export type * from './types.js'

let store: Store | null = null

/** PostgreSQL when DATABASE_URL is set, otherwise in-memory (development only). */
export function getStore(): Store {
  if (!store) {
    if (!config.databaseUrl && config.isProd) console.warn('[checkout] DATABASE_URL is not set: orders are kept in memory and can be lost between requests on serverless. Fine for a demo only.')
    store = config.databaseUrl ? new PostgresStore(config.databaseUrl) : new MemoryStore()
  }
  return store as Store
}
