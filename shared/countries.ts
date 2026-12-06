import type { PaymentMethod } from './types.js'

export type Lang = 'pt' | 'es' | 'en'

export interface Country {
  code: string
  name: string
  lang: Lang
  /** Local currency of the bank rails (card is always billed in USD). */
  currency: string
  /** Methods in display order; the first is the recommended one. */
  methods: PaymentMethod[]
  /** Methods planned for the country but not offered by the current provider (shown as "soon"). */
  upcoming?: string[]
}

/**
 * Country catalog. The methods are the BlindPay payin rails for that country
 * (see https://blindpay.com/docs/kb/payment-methods) plus card.
 * Countries without a local rail fall back to card only.
 */
export const COUNTRIES: Country[] = [
  { code: 'BR', name: 'Brasil', lang: 'pt', currency: 'BRL', methods: ['pix', 'ted', 'card'], upcoming: ['boleto'] },
  { code: 'MX', name: 'México', lang: 'es', currency: 'MXN', methods: ['spei', 'card'] },
  { code: 'AR', name: 'Argentina', lang: 'es', currency: 'ARS', methods: ['transfers', 'card'] },
  { code: 'CO', name: 'Colombia', lang: 'es', currency: 'COP', methods: ['pse', 'card'] },
  { code: 'US', name: 'United States', lang: 'en', currency: 'USD', methods: ['ach', 'rtp', 'wire', 'card'] },
  { code: 'CL', name: 'Chile', lang: 'es', currency: 'USD', methods: ['card'] },
  { code: 'PE', name: 'Perú', lang: 'es', currency: 'USD', methods: ['card'] },
  { code: 'UY', name: 'Uruguay', lang: 'es', currency: 'USD', methods: ['card'] },
  { code: 'PT', name: 'Portugal', lang: 'pt', currency: 'USD', methods: ['card'] },
  { code: 'ES', name: 'España', lang: 'es', currency: 'USD', methods: ['card'] },
  { code: 'GB', name: 'United Kingdom', lang: 'en', currency: 'USD', methods: ['card'] },
  { code: 'CA', name: 'Canada', lang: 'en', currency: 'USD', methods: ['card'] },
  { code: 'DE', name: 'Deutschland', lang: 'en', currency: 'USD', methods: ['card'] },
  { code: 'FR', name: 'France', lang: 'en', currency: 'USD', methods: ['card'] },
  { code: 'XX', name: 'Other / Outros / Otros', lang: 'en', currency: 'USD', methods: ['card'] },
]

export const DEFAULT_COUNTRY = 'XX'

export function getCountry(code: string | null | undefined): Country {
  const found = COUNTRIES.find((c) => c.code === (code ?? '').toUpperCase())
  return found ?? (COUNTRIES.find((c) => c.code === DEFAULT_COUNTRY) as Country)
}

export function isKnownCountry(code: string | null | undefined): boolean {
  return COUNTRIES.some((c) => c.code === (code ?? '').toUpperCase())
}

/** Methods a country may use, filtered by the methods the merchant enabled. */
export function methodsFor(code: string, enabled: PaymentMethod[]): PaymentMethod[] {
  return getCountry(code).methods.filter((m) => enabled.includes(m))
}

/** Currency the payer sends for each rail (card is billed in USD). */
export const RAIL_CURRENCY: Record<PaymentMethod, string> = {
  pix: 'BRL',
  ted: 'BRL',
  spei: 'MXN',
  transfers: 'ARS',
  pse: 'COP',
  ach: 'USD',
  wire: 'USD',
  rtp: 'USD',
  card: 'USD',
}
