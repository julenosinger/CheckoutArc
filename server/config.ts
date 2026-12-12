/**
 * Server configuration, read once from environment variables.
 * Bun loads .env automatically. Secrets stay on the server: nothing here is
 * ever sent to the browser except the public subset returned by /api/config.
 */
import type { PaymentMethod } from '../shared/types.js'

const env = process.env
const list = (v: string | undefined, fallback: string[]): string[] =>
  v && v.trim() ? v.split(',').map((s) => s.trim()).filter(Boolean) : fallback

const ALL_METHODS: PaymentMethod[] = ['pix', 'ted', 'card', 'spei', 'transfers', 'pse', 'ach', 'wire', 'rtp']

/** Stablecoins the payment provider can settle in. Adding EURC later = extend this list + the provider mapping. */
export const SETTLEMENT_TOKENS = ['USDC', 'USDT', 'USDB'] as const
export type SettlementToken = (typeof SETTLEMENT_TOKENS)[number]

const isProd = env.NODE_ENV === 'production'

const blindpay = {
  arcSpender: env.BLINDPAY_ARC_TESTNET_SPENDER?.trim().toLowerCase() ?? '',
  customerId: env.BLINDPAY_CUSTOMER_ID?.trim() ?? '',
  apiUrl: env.BLINDPAY_API_URL ?? 'https://api.blindpay.com',
  apiKey: env.BLINDPAY_API_KEY ?? '',
  instanceId: env.BLINDPAY_INSTANCE_ID ?? '',
  webhookSecret: env.BLINDPAY_WEBHOOK_SECRET ?? '',
  /** bw_... id of the merchant's registered blockchain wallet (the USDC destination). */
  walletId: env.BLINDPAY_BLOCKCHAIN_WALLET_ID ?? '',
}

const blindpayReady = Boolean(blindpay.apiKey.trim() && blindpay.instanceId.trim() && blindpay.walletId.trim())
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
  /** Vercel Cron sends this as a Bearer token to /api/cron/expire. Cron is refused when empty. */
  cronSecret: env.CRON_SECRET ?? '',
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
  /**
   * Demo orders: `/` opens a sample order when no session is given. Always on in demo mode (test provider, no
   * money can move). With real BlindPay credentials in production it needs ENABLE_DEV_SESSIONS=true, which is meant
   * for a deployment on a BlindPay DEVELOPMENT instance: never enable it with live credentials.
   */
  devSessions: provider === 'mock' ? env.ENABLE_DEV_SESSIONS !== 'false' : isProd ? env.ENABLE_DEV_SESSIONS === 'true' : env.ENABLE_DEV_SESSIONS !== 'false',
}

/**
 * A production deployment must explicitly select simulation or configure BlindPay.
 */
export function assertProductionConfig(): void {
  if (!config.isProd) return
  if (requested && !['mock', 'blindpay'].includes(requested)) throw new Error('Invalid PAYMENT_PROVIDER')
  if (config.merchantWebhookUrl && !config.merchantWebhookSecret.trim()) {
    throw new Error('MERCHANT_WEBHOOK_SECRET is required for merchant notifications')
  }
  if (config.provider === 'mock') {
    if (requested !== 'mock') throw new Error('Missing BlindPay configuration. Set PAYMENT_PROVIDER=mock only for an isolated demo.')
    return
  }
  const problems: string[] = []
  if (config.devSessions && tokenRaw !== 'USDB') problems.push('Demo sessions require USDB')
  if (!blindpayReady) problems.push('BLINDPAY_API_KEY, BLINDPAY_INSTANCE_ID and BLINDPAY_BLOCKCHAIN_WALLET_ID are required')
  if (!blindpay.webhookSecret.trim()) problems.push('BLINDPAY_WEBHOOK_SECRET is required')
  if (!config.merchantApiKey.trim()) problems.push('MERCHANT_API_KEY is required')
  if (problems.length) throw new Error(`Invalid production config:\n- ${problems.join('\n- ')}`)
}
