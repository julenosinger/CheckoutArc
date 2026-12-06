import { config } from '../../config.js'
import { BlindPayProvider } from './blindpay.js'
import { MockProvider } from './mock.js'
import type { PaymentProvider } from './types.js'

export * from './types.js'

let instance: PaymentProvider | null = null

/** Single place that decides which provider runs. Add dLocal here when it exists. */
export function getProvider(): PaymentProvider {
  if (instance) return instance
  if (config.provider === 'blindpay') {
    instance = new BlindPayProvider()
  } else {
    if (config.isProd) console.warn('[checkout] DEMO MODE: BlindPay is not configured, using the test provider. No money moves.')
    instance = new MockProvider()
  }
  return instance
}
