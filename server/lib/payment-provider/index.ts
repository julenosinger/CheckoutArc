import { config } from '../../config'
import { BlindPayProvider } from './blindpay'
import { MockProvider } from './mock'
import type { PaymentProvider } from './types'

export * from './types'

let instance: PaymentProvider | null = null

/** Single place that decides which provider runs. Add dLocal here when it exists. */
export function getProvider(): PaymentProvider {
  if (instance) return instance
  if (config.provider === 'blindpay') {
    instance = new BlindPayProvider()
  } else {
    if (config.isProd) throw new Error('The mock payment provider cannot run in production')
    instance = new MockProvider()
  }
  return instance
}
