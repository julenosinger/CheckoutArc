export const ARC_TESTNET = 5042002
export const USDB_CONTRACT = '0x83cd7e0a1e8ae37ec75842544d77e190f386b73a'
export type PayoutStatus = 'quoted' | 'submitting' | 'processing' | 'on_hold' | 'completed' | 'failed' | 'refunded'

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
  status: PayoutStatus
  id?: string
  updatedAt: number
}

export const evmAddress = (v: unknown): v is string =>
  typeof v === 'string' && /^0x[0-9a-f]{40}$/i.test(v) && !/^0x0{40}$/i.test(v)

// USDB on Arc Testnet has 18 decimals. API amounts use two.
export const units = (cents: number) => BigInt(cents) * 10n ** 16n
