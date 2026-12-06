import { timingSafeEqual } from 'node:crypto'
import { AppError } from './errors.js'
import { logError } from './log.js'
import { ProviderError } from './payment-provider/index.js'

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export function errorResponse(err: unknown): Response {
  if (err instanceof AppError) return json({ error: { code: err.code, message: err.message } }, err.status)
  if (err instanceof ProviderError) return json({ error: { code: err.userMessage } }, err.status)
  logError('unhandled', err)
  return json({ error: { code: 'server.error' } }, 500)
}

/** Parses a JSON body into a plain object, with a size cap. */
export async function readJson(req: Request, maxBytes = 32_768): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > maxBytes) throw new AppError(413, 'request.tooLarge')
  try {
    const v: unknown = JSON.parse(text || '{}')
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {
    /* fall through */
  }
  throw new AppError(400, 'request.invalidJson')
}

export const asString = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Constant-time bearer token check. An empty expected secret always fails. */
export function hasBearer(req: Request, expected: string): boolean {
  if (!expected) return false
  const header = req.headers.get('authorization') ?? ''
  const given = header.startsWith('Bearer ') ? header.slice(7) : ''
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Behind Vercel / Cloudflare / a proxy the first x-forwarded-for entry is the client. */
export function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'local'
}

const buckets = new Map<string, { count: number; resetAt: number }>()

/** Tiny fixed-window rate limiter (per process). Use a shared store if you run several instances. */
export function rateLimit(req: Request, name: string, limit: number, windowMs = 60_000): void {
  const key = `${name}:${clientIp(req)}`
  const now = Date.now()
  const b = buckets.get(key)
  if (!b || b.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return
  }
  b.count += 1
  if (b.count > limit) throw new AppError(429, 'rate.limited')
  if (buckets.size > 5000) for (const [k, v] of buckets) if (v.resetAt < now) buckets.delete(k)
}
