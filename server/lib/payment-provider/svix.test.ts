import { describe, expect, test } from 'bun:test'
import { signSvix, verifySvix } from './svix.js'

const secret = `whsec_${Buffer.from('super-secret-test-key-0123456789').toString('base64')}`
const body = JSON.stringify({ webhook_event: 'payin.complete', id: 'pi_000000000000', status: 'completed' })
const now = 1_800_000_000

function headers(over: Partial<{ id: string; timestamp: string; signature: string }> = {}) {
  const id = over.id ?? 'msg_1'
  const timestamp = over.timestamp ?? String(now)
  return { id, timestamp, signature: over.signature ?? signSvix(secret, id, timestamp, body) }
}

describe('verifySvix', () => {
  test('accepts a valid signature', () => {
    expect(() => verifySvix(secret, body, headers(), now)).not.toThrow()
  })

  test('accepts when one of several candidates matches (secret rotation)', () => {
    const h = headers()
    h.signature = `v1,AAAA ${h.signature}`
    expect(() => verifySvix(secret, body, h, now)).not.toThrow()
  })

  test('rejects a tampered body', () => {
    expect(() => verifySvix(secret, body.replace('completed', 'refunded'), headers(), now)).toThrow('signature mismatch')
  })

  test('rejects a wrong secret', () => {
    const other = `whsec_${Buffer.from('another-secret-another-secret-00').toString('base64')}`
    expect(() => verifySvix(other, body, headers(), now)).toThrow('signature mismatch')
  })

  test('rejects an expired timestamp (replay)', () => {
    const ts = String(now - 6 * 60)
    expect(() => verifySvix(secret, body, headers({ timestamp: ts }), now)).toThrow('tolerance')
  })

  test('rejects missing headers and empty secret', () => {
    expect(() => verifySvix(secret, body, { id: null, timestamp: null, signature: null }, now)).toThrow('missing')
    expect(() => verifySvix('', body, headers(), now)).toThrow('not configured')
  })
})
