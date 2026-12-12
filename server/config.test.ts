import { expect, test } from 'bun:test'

// Read environment variables in a fresh process, without loading developer .env files.
function startup(env: Record<string, string>) {
  const result = Bun.spawnSync([process.execPath, '--no-env-file', '-e', `
    import { assertProductionConfig, config } from './server/config.ts'
    assertProductionConfig()
    console.log(config.provider)
  `], { cwd: import.meta.dir + '/..', env: { NODE_ENV: 'production', ...env } })
  return { code: result.exitCode, output: result.stdout.toString().trim(), error: result.stderr.toString() }
}
const configured = {
  BLINDPAY_API_KEY: 'test', BLINDPAY_INSTANCE_ID: 'test', BLINDPAY_BLOCKCHAIN_WALLET_ID: 'test',
  BLINDPAY_WEBHOOK_SECRET: 'test', MERCHANT_API_KEY: 'test',
}
test('production never silently switches to simulation', () => {
  expect(startup({}).code).not.toBe(0)
  expect(startup({ BLINDPAY_API_KEY: 'partial' }).code).not.toBe(0)
  expect(startup({ ...configured, PAYMENT_PROVIDER: 'typo' }).code).not.toBe(0)
  expect(startup({ ...configured, BLINDPAY_WEBHOOK_SECRET: ' ' }).code).not.toBe(0)
  expect(startup(configured).output).toBe('blindpay')
})
test('local and explicit demos remain available', () => {
  expect(startup({ NODE_ENV: 'development' }).output).toBe('mock')
  expect(startup({ PAYMENT_PROVIDER: 'mock' }).output).toBe('mock')
  expect(startup({ ...configured, ENABLE_DEV_SESSIONS: 'true', SETTLEMENT_TOKEN: 'USDB' }).output).toBe('blindpay')
  expect(startup({ ...configured, ENABLE_DEV_SESSIONS: 'true', SETTLEMENT_TOKEN: 'USDC' }).code).not.toBe(0)
})
test('merchant callbacks require a signing secret', () => {
  const env = { ...configured, MERCHANT_WEBHOOK_URL: 'https://example.com/callback' }
  expect(startup(env).error).toContain('MERCHANT_WEBHOOK_SECRET is required')
  expect(startup({ ...env, MERCHANT_WEBHOOK_SECRET: 'test' }).code).toBe(0)
})
