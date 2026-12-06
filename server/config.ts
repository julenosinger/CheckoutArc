/**
 * Server configuration, read once from environment variables.
 * Bun loads .env automatically. Secrets stay on the server: nothing here is
 * ever sent to the browser except the public subset returned by /api/config.
 */
import type { PaymentMethod } from '../shared/types'

const env = process.env
const list = (v: string | undefined, fallback: string[]): string[] =>
  v && v.trim() ? v.split(',').map((s) => s.trim()).filter(Boolean) : fallback

const ALL_METHODS: PaymentMethod[] = ['pix', 'ted', 'card', 'spei', 'transfers', 'pse', 'ach', 'wire', 'rtp']

/** Stablecoins the payment provider can settle in. Adding EURC later = extend this list + the provider mapping. */
export const SETTLEMENT_TOKENS = ['USDC', 'USDT', 'USDB'] as const
export type SettlementToken = (typeof SETTLEMENT_TOKENS)[number]

const isProd = env.NODE_ENV === 'production'

const blindpay = {
  apiUrl: env.BLINDPAY_API_URL ?? 'https://api.blindpay.com',
  apiKey: env.BLINDPAY_API_KEY ?? '',
  instanceId: env.BLINDPAY_INSTANCE_ID ?? '',
  webhookSecret: env.BLINDPAY_WEBHOOK_SECRET ?? '',
  /** bw_... id of the merchant's registered blockchain wallet (the USDC destination). */
  walletId: env.BLINDPAY_BLOCKCHAIN_WALLET_ID ?? '',
}

const blindpayReady = Boolean(blindpay.apiKey && blindpay.instanceId && blindpay.walletId)
const requested = (env.PAYMENT_PROVIDER ?? '').toLowerCase()
const provider: 'blindpay' | 'mock' = requested === 'mock' ? 'mock' : requested === 'blindpay' || blindpayReady ? 'blindpay' : 'mock'

const tokenRaw = (env.SETTLEMENT_TOKEN ?? 'USDC').toUpperCase()
if (!SETTLEMENT_TOKENS.includes(tokenRaw as SettlementToken)) {
  throw new Error(`SETTLEMENT_TOKEN must be one of ${SETTLEMENT_TOKENS.join(', ')} (got "${tokenRaw}")`)
}

export const config = {
  isProd,
  port: Number(env.PORT ?? 3001),
  merchantName: env.MERCHANT_NAME ?? 'Estock Merge',
  /** Bearer key the main app uses to create checkout sessions. */
  merchantApiKey: env.MERCHANT_API_KEY ?? '',
  /** Bearer token for /admin. Admin API is disabled when empty. */
  adminToken: env.ADMIN_TOKEN ?? '',
  /** Where we POST signed payment results (the main app). Optional. */
  merchantWebhookUrl: env.MERCHANT_WEBHOOK_URL ?? '',
  merchantWebhookSecret: env.MERCHANT_WEBHOOK_SECRET ?? '',
  /** success_url / cancel_url must be https on one of these hosts (or subdomains). */
  allowedRedirectHosts: list(env.ALLOWED_REDIRECT_HOSTS, ['estockmerge.com']),
  sessionTtlMs: Number(env.SESSION_TTL_MINUTES ?? 60) * 60_000,
  /** BlindPay payin quote minimum is US$10.00. */
  minAmountCents: Number(env.MIN_AMOUNT_CENTS ?? 1000),
  maxAmountCents: Number(env.MAX_AMOUNT_CENTS ?? 1_000_000),
  settlement: { token: tokenRaw as SettlementToken },
  enabledMethods: list(env.ENABLED_METHODS, ALL_METHODS.filter((m) => m !== 'ted')) as PaymentMethod[],
  databaseUrl: env.DATABASE_URL ?? '',
  provider,
  blindpay,
  /** Dev-only helper endpoint that creates sessions without the merchant key. Never on in production. */
  devSessions: !isProd && env.ENABLE_DEV_SESSIONS !== 'false',
}

export function assertProductionConfig(): void {
  if (!config.isProd) return
  const problems: string[] = []
  if (config.provider !== 'blindpay' || !blindpayReady) problems.push('BLINDPAY_API_KEY, BLINDPAY_INSTANCE_ID and BLINDPAY_BLOCKCHAIN_WALLET_ID are required')
  if (!blindpay.webhookSecret) problems.push('BLINDPAY_WEBHOOK_SECRET is required')
  if (!config.merchantApiKey) problems.push('MERCHANT_API_KEY is required')
  if (!config.databaseUrl) problems.push('DATABASE_URL is required (orders must survive restarts)')
  if (problems.length) throw new Error(`Invalid production config:\n- ${problems.join('\n- ')}`)
}
