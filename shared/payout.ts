export const ARC_TESTNET = 5042002
export const USDB_CONTRACT = '0x83cd7e0a1e8ae37ec75842544d77e190f386b73a'
export type PayoutStatus = 'quoted' | 'submitting' | 'processing' | 'on_hold' | 'completed' | 'failed' | 'refunded'

/** Validation state of the approval contract returned by a BlindPay quote. */
export type ContractStatus = 'validated' | 'pending' | 'divergent'

/**
 * Public approval metadata from a BlindPay quote, shown only in the authenticated
 * admin panel. Purely informational: `PixPayout.spender` is the only value ever
 * used to authorize a transaction.
 */
export interface QuoteContract {
  token: string        // ERC-20 token address from the quote (lowercased)
  spender: string      // blindpayContractAddress from the quote (lowercased)
  amount: string       // approval amount in minimal units (wei)
  chainId: number      // network.chainId from the quote (0 when absent)
  functionName: string // function name from the quote ("approve")
  status: ContractStatus
}

export interface PixPayout {
  quoteId: string
  expiresAt: number
  sender: number
  receiver: number
  rate: number
  market: number
  flat: number | null
  partner: number | null
  billed: number | null
  accountId: string
  revision: number
  suffix: string
  wallet: string
  spender: string | null
  contract?: QuoteContract | null
  history?: { status: PayoutStatus; at: number }[]
  status: PayoutStatus
  id?: string
  updatedAt: number
}

export const evmAddress = (v: unknown): v is string =>
  typeof v === 'string' && /^0x[0-9a-f]{40}$/i.test(v) && !/^0x0{40}$/i.test(v)

// USDB on Arc Testnet has 18 decimals. API amounts use two.
export const units = (cents: number) => BigInt(cents) * 10n ** 16n

/** Formats a wei string (18 decimals) as a USDB amount using BigInt, avoiding floating-point loss.
 *  Returns null for invalid input. Callers should only format when token and network are the expected ones. */
export function formatWeiUsdb(amount: string): string | null {
  if (!/^\d+$/.test(amount)) return null
  const wei = BigInt(amount)
  const whole = wei / 10n ** 18n
  const frac = (wei % 10n ** 18n) / 10n ** 16n
  return `${whole},${frac.toString().padStart(2, '0')}`
}
