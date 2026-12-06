import type { Lang } from '../../shared/countries'

const LOCALE: Record<Lang, string> = { pt: 'pt-BR', es: 'es-419', en: 'en-US' }
/** Currencies whose symbol is unambiguous (R$, US$). Others show the ISO code (MXN, ARS, COP). */
const SYMBOL_OK = new Set(['BRL', 'USD'])

/** Formats integer minor units (cents) in a currency. */
export function formatMinor(minor: number, currency: string, lang: Lang): string {
  return new Intl.NumberFormat(LOCALE[lang], {
    style: 'currency',
    currency,
    currencyDisplay: SYMBOL_OK.has(currency) ? 'symbol' : 'code',
  }).format(minor / 100)
}

/** Stablecoin amount from USD cents, e.g. 4550 -> "45.50". Stablecoins are 1:1 with USD. */
export function formatToken(cents: number, lang: Lang): string {
  return new Intl.NumberFormat(LOCALE[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
