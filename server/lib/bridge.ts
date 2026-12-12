import { config } from '../config.js'
import type { Order } from './store/index.js'

export function bridgeSettings() {
  const { ARC_BRIDGE_MODE: mode, ARC_BRIDGE_KEY: key, ARC_BRIDGE_SIGNING: signing,
    ARC_BRIDGE_CALLBACK: url } = process.env
  if (!config.blindpay.instanceId || process.env.ARC_BRIDGE_TEST_INSTANCE !== config.blindpay.instanceId) return null
  if (mode !== 'arc_testnet' || config.provider !== 'blindpay' || config.settlement.token !== 'USDB' ||
    !key || !signing || key === signing || ![key, signing].every(v => /^[a-f0-9]{64}$/.test(v)) ||
    !url || !/^https:\/\/[a-z0-9.-]+\/api\/checkoutarc\/webhook$/.test(url)) return null
  return { key, signing, url }
}

export function snapshot(o: Order) {
  return { session_id: o.id, reference: o.reference, amount_cents: o.amountCents,
    currency: 'USD', settlement_token: o.token, environment: 'arc_testnet', status: o.status }
}
