import { expect, test } from 'bun:test'
import { createSession, toPublic } from '../lib/orders.js'
import { getStore } from '../lib/store/index.js'

test('bridge references are reserved and retries survive expiry', async () => {
  const id = 'cs_' + 'c'.repeat(32)
  const input = { reference: 'arc4c_' + 'b'.repeat(64), amountCents: 5000 }
  await expect(createSession(input)).rejects.toMatchObject({ status: 400 })
  const [a, b] = await Promise.all([createSession(input, id), createSession(input, id)])
  expect(a.id).toBe(b.id)
  expect(toPublic(a)).not.toHaveProperty('sandboxBridge')
  await getStore().update(id, o => { o.status = 'expired' })
  expect((await createSession(input, id)).status).toBe('expired')
  await expect(createSession({ ...input, amountCents: 6000 }, id)).rejects.toMatchObject({ status: 409 })
})
