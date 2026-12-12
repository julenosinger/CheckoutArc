import { createHash } from 'node:crypto'
import { bridgeSettings, snapshot } from '../lib/bridge.js'
import { hasBearer, json, readJson, rateLimit } from '../lib/http.js'
import { createSession, getOrderForClient } from '../lib/orders.js'

export async function bridge(req: Request) {
  const settings = bridgeSettings()
  if (!settings) return json({ error: 'disabled' }, 503)
  if (!hasBearer(req, settings.key)) return json({ error: 'unauthorized' }, 401)
  rateLimit(req, 'bridge', 120)
  const b = await readJson(req)
  if (typeof b.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(b.nonce) ||
    b.environment !== 'arc_testnet' || b.currency !== 'USD' || b.settlement_token !== 'USDB' ||
    typeof b.amount_cents !== 'number') return json({ error: 'invalid' }, 400)
  // Stable across credential rotation. Nonce is random and persisted by the ERP before sending.
  const digest = (scope: string) => createHash('sha256').update(scope + b.nonce).digest('hex')
  const id = 'cs_' + digest('session').slice(0, 32)
  const reference = 'arc4c_' + digest('reference')
  await createSession({ reference, amountCents: b.amount_cents }, id)
  const order = await getOrderForClient(id)
  if (order.token !== 'USDB' || order.provider !== 'blindpay') return json({ error: 'environment' }, 409)
  return json(snapshot(order))
}
