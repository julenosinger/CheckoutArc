/**
 * One-time BlindPay setup helpers (run from your machine or CI, never from the browser).
 *
 *   bun run setup:blindpay -- wallet  --customer re_xxx --network arc --address 0xYourMerchantWallet --yes
 *   bun run setup:blindpay -- webhook --url https://checkout.estockmerge.com/api/webhook
 *
 * Prerequisites (done once in the BlindPay dashboard, https://app.blindpay.com):
 *   1. Create an instance (use a development instance first) and an API key.
 *   2. Onboard the merchant as a business customer (terms of service + KYB). You get a customer id (re_...).
 *   3. Put BLINDPAY_API_KEY and BLINDPAY_INSTANCE_ID in .env.
 *
 * `wallet` registers the merchant's USDC destination and prints BLINDPAY_BLOCKCHAIN_WALLET_ID.
 * `--network` is the settlement network, whatever BlindPay accepts for your instance. For USDC on Arc use
 * `arc` (mainnet) or `arc_testnet` (development); Base, Polygon, Ethereum and Arbitrum work the same way.
 * `webhook` registers the checkout's webhook endpoint and appends the signing secret to .env
 * (the secret is never printed).
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const apiUrl = process.env.BLINDPAY_API_URL ?? 'https://api.blindpay.com'
const apiKey = process.env.BLINDPAY_API_KEY
const instanceId = process.env.BLINDPAY_INSTANCE_ID

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${apiUrl}/v1/instances/${instanceId}${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`)
  return JSON.parse(text) as Record<string, unknown>
}

function appendEnv(key: string, value: string): void {
  const current = existsSync('.env') ? readFileSync('.env', 'utf8') : ''
  if (new RegExp(`^${key}=`, 'm').test(current)) {
    console.log(`.env already defines ${key}; update it manually if you rotated the secret.`)
    return
  }
  appendFileSync('.env', `${current.endsWith('\n') || current === '' ? '' : '\n'}${key}=${value}\n`)
  console.log(`${key} saved to .env`)
}

async function main(): Promise<void> {
  if (!apiKey || !instanceId) throw new Error('Set BLINDPAY_API_KEY and BLINDPAY_INSTANCE_ID in .env first.')
  const cmd = process.argv[2]

  if (cmd === 'wallet') {
    const customer = arg('customer')
    const network = arg('network')
    const address = arg('address')
    if (!customer || !network || !address) throw new Error('Usage: wallet --customer re_xxx --network base|polygon|arc|arc_testnet|... --address 0x... --yes')
    if (!process.argv.includes('--yes')) {
      throw new Error(`Funds will be sent to ${address} on ${network} and cannot be recovered if the address is wrong. Re-run with --yes after double-checking it.`)
    }
    const w = await call('POST', `/customers/${customer}/blockchain-wallets`, {
      name: 'Estock Merge settlement wallet',
      network,
      address,
      is_account_abstraction: true, // direct-address registration (the only option for Solana/Stellar)
      is_self_custody: true,
    })
    console.log(`Registered wallet ${String(w.id)} on ${network}.`)
    console.log(`Set BLINDPAY_BLOCKCHAIN_WALLET_ID=${String(w.id)} in .env`)
    return
  }

  if (cmd === 'webhook') {
    const url = arg('url')
    if (!url?.startsWith('https://')) throw new Error('Usage: webhook --url https://<public-host>/api/webhook (must be https)')
    const ep = await call('POST', '/webhook-endpoints', { url, events: ['payin.new', 'payin.update', 'payin.complete', 'payout.new', 'payout.update', 'payout.complete'] })
    const id = String(ep.id)
    console.log(`Registered webhook endpoint ${id} -> ${url}`)
    const secretRes = await call('GET', `/webhook-endpoints/${id}/secret`)
    const secret = Object.values(secretRes).find((v): v is string => typeof v === 'string' && v.startsWith('whsec_'))
    if (!secret) throw new Error('Could not find the signing secret in the response. Copy it from the BlindPay dashboard (Webhooks tab).')
    appendEnv('BLINDPAY_WEBHOOK_SECRET', secret)
    return
  }

  console.log('Commands: wallet | webhook (see the header of scripts/blindpay-setup.ts)')
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
