import { AsyncLocalStorage } from 'node:async_hooks'
import { logError } from './log.js'

type WaitUntil = (promise: Promise<unknown>) => void

const als = new AsyncLocalStorage<WaitUntil>()

/**
 * Runs `fn` inside a per-request context that `background()` can register work against.
 * On Cloudflare Workers the entry calls this with `ctx.waitUntil`, so work survives the response;
 * on a long-running server (Bun) no context is needed and the promise just runs on its own.
 */
export function runInBackgroundContext<T>(waitUntil: WaitUntil, fn: () => Promise<T>): Promise<T> {
  return als.run(waitUntil, fn)
}

/**
 * Runs work that must finish after the HTTP response (merchant notifications with retries).
 * The context flows through the async chain via AsyncLocalStorage, so it stays correct even
 * when several requests interleave on the same isolate.
 */
export function background(label: string, work: Promise<unknown>): void {
  const guarded = work.catch((err: unknown) => logError(`${label}.failed`, err))
  const waitUntil = als.getStore()
  if (waitUntil) waitUntil(guarded)
  else void guarded // long-running process: the promise already runs on its own
}
