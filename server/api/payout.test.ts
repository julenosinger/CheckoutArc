import { expect, test } from 'bun:test'
import { ARC_TESTNET, USDB_CONTRACT, units } from '../../shared/payout.js'
import { config } from '../config.js'
import { parseQuote, payout } from './payout.js'

const spender = '0x' + '1'.repeat(40)
const now = 1780000000000
const quote = {
  id: 'qu_local', sender_amount: 5000, receiver_amount: 27451,
  commercial_quotation: 560, blindpay_quotation: 554.5, expires_at: now + 300000,
  flat_fee: 40, partner_fee_amount: 10, billing_fee_amount: 8,
  contract: { network: { chainId: ARC_TESTNET }, address: USDB_CONTRACT, functionName: 'approve',
    blindpayContractAddress: spender, amount: '50000000000000000000' },
}
test('net cents come from the quote, without double subtraction or invoice fees', () => {
  expect(parseQuote(quote, 5000, now, spender)).toMatchObject({
    sender: 5000, receiver: 27451, rate: 5.545, market: 5.6, flat: 40, partner: 10, billed: 8, spender,
  })
  expect(units(5000).toString()).toBe(quote.contract.amount)
})
test('malformed, expired, changed or fractional payouts cannot be quoted', () => {
  for (const invalid of [{ expires_at: now }, { sender_amount: 4999 }, { receiver_amount: 0 }, { receiver_amount: 0.1 },
    { id: 'other' }, { flat_fee: -1 }, { commercial_quotation: NaN }, { blindpay_quotation: null }]) {
    expect(() => parseQuote({ ...quote, ...invalid }, 5000, now, spender)).toThrow()
  }
})
test('an absent or untrusted contract allows only a preview', () => {
  for (const fields of [{ amount: '1' }, { address: spender }, { blindpayContractAddress: USDB_CONTRACT },
    { functionName: 'transfer' }, { network: { chainId: 1 } }]) {
    expect(parseQuote({ ...quote, contract: { ...quote.contract, ...fields } }, 5000, now, spender).spender).toBeNull()
  }
  expect(parseQuote(quote, 5000, now, '').spender).toBeNull()
})
test('live tokens cannot quote or submit even with admin authentication', async () => {
  const original = { ...config }
  try {
    Object.assign(config, { provider: 'blindpay', adminToken: 'local', settlement: { token: 'USDC' },
      blindpay: { ...config.blindpay, instanceId: 'in_local', customerId: 're_local', walletId: 'bw_local' } })
    for (const action of ['quote', 'confirm', 'sync']) {
      const req = new Request('https://example.com', { method: 'POST', headers: { authorization: 'Bearer local' } })
      await expect(payout(req, 'cs_test', action)).rejects.toMatchObject({ status: 403 })
    }
  } finally { Object.assign(config, original) }
})
