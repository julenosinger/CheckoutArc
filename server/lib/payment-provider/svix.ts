/**
 * Svix-style webhook signature verification (used by BlindPay).
 * Spec: https://blindpay.com/docs/learn/webhooks-verification
 *
 * Critical points:
 *  - sign the RAW body bytes, never re-serialized JSON
 *  - HMAC key = base64-decoded part of the `whsec_<base64>` secret
 *  - compare in constant time against every `v1,<sig>` candidate
 *  - reject timestamps more than 5 minutes away (replay protection)
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { WebhookSignatureError } from './types.js'

const TOLERANCE_SECONDS = 5 * 60

export interface SvixHeaders {
  id: string | null
  timestamp: string | null
  signature: string | null
}

export function readSvixHeaders(headers: Headers): SvixHeaders {
  return {
    id: headers.get('svix-id'),
    timestamp: headers.get('svix-timestamp'),
    signature: headers.get('svix-signature'),
  }
}

export function verifySvix(
  secret: string,
  rawBody: string,
  h: SvixHeaders,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): void {
  if (!secret) throw new WebhookSignatureError('webhook secret is not configured')
  if (!h.id || !h.timestamp || !h.signature) throw new WebhookSignatureError('missing svix headers')

  const ts = Number(h.timestamp)
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > TOLERANCE_SECONDS) {
    throw new WebhookSignatureError('timestamp outside tolerance window')
  }

  const keyPart = secret.includes('_') ? secret.slice(secret.indexOf('_') + 1) : secret
  const key = Buffer.from(keyPart, 'base64')
  const expected = createHmac('sha256', key).update(`${h.id}.${h.timestamp}.${rawBody}`).digest()

  const ok = h.signature.split(' ').some((candidate) => {
    const [version, sig] = candidate.split(',')
    if (version !== 'v1' || !sig) return false
    const given = Buffer.from(sig, 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
  if (!ok) throw new WebhookSignatureError('signature mismatch')
}

/** Used by tests and by the mock provider to produce a valid signature. */
export function signSvix(secret: string, id: string, timestamp: string, rawBody: string): string {
  const keyPart = secret.includes('_') ? secret.slice(secret.indexOf('_') + 1) : secret
  const sig = createHmac('sha256', Buffer.from(keyPart, 'base64')).update(`${id}.${timestamp}.${rawBody}`).digest('base64')
  return `v1,${sig}`
}
