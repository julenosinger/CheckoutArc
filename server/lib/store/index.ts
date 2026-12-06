import { config } from '../../config'
import { MemoryStore } from './memory'
import { PostgresStore } from './postgres'
import type { Store } from './types'

export type * from './types'

let store: Store | null = null

/** PostgreSQL when DATABASE_URL is set, otherwise in-memory (development only). */
export function getStore(): Store {
  if (!store) store = config.databaseUrl ? new PostgresStore(config.databaseUrl) : new MemoryStore()
  return store
}
