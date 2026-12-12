import { expect, test } from 'bun:test'
import { ARC_TESTNET, USDB_CONTRACT, evmAddress, formatWeiUsdb, units } from '../../shared/payout.js'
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

test('contract metadata is captured and classified for the authenticated admin panel', () => {
  const other = '0x' + '9'.repeat(40)
  // validated: quote spender matches the configured spender
  const ok = parseQuote(quote, 5000, now, spender)
  expect(ok.spender).toBe(spender)
  expect(ok.contract).toEqual({
    token: USDB_CONTRACT, spender, amount: '50000000000000000000', chainId: ARC_TESTNET,
    functionName: 'approve', status: 'validated',
  })
  // pending: structurally correct but spender not configured
  const pending = parseQuote(quote, 5000, now, '')
  expect(pending.spender).toBeNull()
  expect(pending.contract).toMatchObject({ status: 'pending', spender })
  // divergent: configured spender does not match the quote
  const divergent = parseQuote(quote, 5000, now, other)
  expect(divergent.spender).toBeNull()
  expect(divergent.contract).toMatchObject({ status: 'divergent', spender })
  // wrong token
  const wrongToken = parseQuote({ ...quote, contract: { ...quote.contract, address: other } }, 5000, now, spender)
  expect(wrongToken.spender).toBeNull()
  expect(wrongToken.contract).toMatchObject({ status: 'divergent', token: other })
  // wrong network
  const wrongNetwork = parseQuote({ ...quote, contract: { ...quote.contract, network: { chainId: 1 } } }, 5000, now, spender)
  expect(wrongNetwork.spender).toBeNull()
  expect(wrongNetwork.contract).toMatchObject({ status: 'divergent', chainId: 1 })
  // wrong amount
  const wrongAmount = parseQuote({ ...quote, contract: { ...quote.contract, amount: '1' } }, 5000, now, spender)
  expect(wrongAmount.spender).toBeNull()
  expect(wrongAmount.contract).toMatchObject({ status: 'divergent', amount: '1' })
})

test('missing or malformed contract metadata never yields a validated spender', () => {
  expect(parseQuote({ ...quote, contract: undefined }, 5000, now, spender)).toMatchObject({ spender: null, contract: null })
  expect(parseQuote({ ...quote, contract: null }, 5000, now, spender)).toMatchObject({ spender: null, contract: null })
  const malformed = parseQuote({ ...quote, contract: { ...quote.contract, blindpayContractAddress: 'not-an-address' } }, 5000, now, spender)
  expect(malformed.spender).toBeNull()
  expect(malformed.contract).toMatchObject({ status: 'divergent' })
})

test('payout actions reject requests without admin authentication', async () => {
  const original = { ...config }
  try {
    Object.assign(config, { adminToken: 'local', provider: 'blindpay', settlement: { token: 'USDB' },
      blindpay: { ...config.blindpay, instanceId: 'in_local', customerId: 're_local', walletId: 'bw_local' } })
    for (const action of ['quote', 'confirm', 'sync']) {
      const req = new Request('https://example.com', { method: 'POST' })
      await expect(payout(req, 'cs_test', action)).rejects.toMatchObject({ status: 401 })
    }
  } finally { Object.assign(config, original) }
})

test('formatWeiUsdb converts wei to USDB with BigInt and 18 decimals', () => {
  expect(formatWeiUsdb(units(5000).toString())).toBe('50,00')
  expect(formatWeiUsdb(units(1).toString())).toBe('0,01')
  expect(formatWeiUsdb('0')).toBe('0,00')
  expect(formatWeiUsdb('1000000000000000000')).toBe('1,00')
  expect(formatWeiUsdb('123456789012345678901')).toBe('123,45')
  expect(formatWeiUsdb('')).toBeNull()
  expect(formatWeiUsdb('abc')).toBeNull()
  expect(formatWeiUsdb('-1')).toBeNull()
  expect(formatWeiUsdb('1.5')).toBeNull()
})

test('evmAddress rejects malformed addresses so they cannot be copied', () => {
  expect(evmAddress('0x' + '1'.repeat(40))).toBe(true)
  expect(evmAddress(USDB_CONTRACT)).toBe(true)
  expect(evmAddress('')).toBe(false)
  expect(evmAddress('not-an-address')).toBe(false)
  expect(evmAddress('0x123')).toBe(false)
  expect(evmAddress('0x' + '0'.repeat(40))).toBe(false)
})
