import { expect, test } from 'bun:test'
import { treasury, validPix } from './treasury.js'
import { MemoryStore } from '../lib/store/memory.js'
import { config } from '../config.js'

test('Pix accepts valid tax IDs, mobile, email and random key', () => {
  for (const value of ['12345678909', '11222333000181', '+5511999998888', 'test@example.com', '760e12dc-894d-4a6d-9cce-11d5596843f0']) {
    expect(validPix(value)).toBe(true)
  }
})
test('Pix rejects incomplete or invalid keys', () => {
  for (const value of ['', '12345678910', '11111111111', '11222333000182', 'x@', '11999998888', 'a'.repeat(78) + '@test.com']) {
    expect(validPix(value)).toBe(false)
  }
})
test('revision check prevents stale writes and isolates accounts', async () => {
  const store = new MemoryStore()
  const choice = { revision: 0, accountId: 'ba_1' }
  expect(await store.savePreference('one', choice)).toBe(true)
  expect(await store.savePreference('one', choice)).toBe(false)
  expect(await store.getPreference('two')).toBeNull()
  expect(await store.savePreference('one', { revision: 1, accountId: null })).toBe(true)
  expect(await store.getPreference('one')).toEqual({ revision: 2, accountId: null })
})
test('live tokens never permit registration in the sandbox form', async () => {
  const original = { ...config }
  try {
    Object.assign(config, { adminToken: 'local', provider: 'blindpay', settlement: { token: 'USDC' },
      blindpay: { ...config.blindpay, instanceId: 'in_local', customerId: 're_local', walletId: 'bw_local' } })
    const req = new Request('https://example.com/api/admin/treasury/accounts', {
      method: 'POST', headers: { authorization: 'Bearer local' }, body: '{}',
    })
    await expect(treasury(req, true)).rejects.toMatchObject({ status: 403 })
  } finally { Object.assign(config, original) }
})

test('missing customer configuration never activates banking or requires a provider call', async () => {
  const original = { ...config }
  try {
    Object.assign(config, { adminToken: 'local', provider: 'blindpay', blindpay: { ...config.blindpay, customerId: '' } })
    const headers = { authorization: 'Bearer local' }
    const url = 'https://example.com/api/admin/treasury'
    const response = await treasury(new Request(url, { headers }))
    expect(await response.json()).toMatchObject({ state: 'unconfigured', canRegister: false, accounts: [] })
    await expect(treasury(new Request(url, { method: 'POST', headers, body: '{}' }))).rejects.toMatchObject({ status: 409 })
  } finally { Object.assign(config, original) }
})
