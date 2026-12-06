import { waitUntil } from '@vercel/functions'
import { logError } from './log.js'

/**
 * Runs work that must finish after the HTTP response (merchant notifications with retries).
 * On Vercel a serverless function can be frozen once it answers, so the work is registered with
 * `waitUntil`, which keeps the instance alive until it settles. On a long-running server (Bun, local)
 * it simply continues in the background.
 */
export function background(label: string, work: Promise<unknown>): void {
  const guarded = work.catch((err: unknown) => logError(`${label}.failed`, err))
  try {
    waitUntil(guarded)
  } catch {
    /* not running on Vercel: the promise already runs on its own */
  }
}
