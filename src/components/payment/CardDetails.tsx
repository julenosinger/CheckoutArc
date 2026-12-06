import { useState } from 'react'
import { CreditCard, Lock } from 'lucide-react'
import type { Translate } from '@/lib/i18n'

export interface CardData {
  number: string
  expiry: string
  cvv: string
  holder: string
}

export const EMPTY_CARD: CardData = { number: '', expiry: '', cvv: '', holder: '' }

const digits = (v: string) => v.replace(/\D/g, '')

function luhn(num: string): boolean {
  let sum = 0
  let alt = false
  for (let i = num.length - 1; i >= 0; i--) {
    let n = Number(num[i])
    if (alt) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    alt = !alt
  }
  return sum % 10 === 0
}

function expiryValid(v: string, now = new Date()): boolean {
  const m = /^(\d{2})\/(\d{2})$/.exec(v)
  if (!m) return false
  const month = Number(m[1])
  const year = 2000 + Number(m[2])
  if (month < 1 || month > 12) return false
  return year > now.getFullYear() || (year === now.getFullYear() && month >= now.getMonth() + 1)
}

export function cardErrors(c: CardData): Partial<Record<keyof CardData, boolean>> {
  const n = digits(c.number)
  return {
    number: !(n.length >= 13 && n.length <= 19 && luhn(n)),
    expiry: !expiryValid(c.expiry),
    cvv: !/^\d{3,4}$/.test(c.cvv),
    holder: c.holder.trim().length < 3,
  }
}

export const isCardValid = (c: CardData): boolean => !Object.values(cardErrors(c)).some(Boolean)

const input =
  'h-12 w-full rounded-xl border bg-field px-3.5 text-base text-ink outline-none transition placeholder:text-ink/30 focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/15'

interface Props {
  t: Translate
  /** True on the local test provider: fields are shown but the data never leaves the browser. */
  testMode: boolean
  value: CardData
  onChange: (c: CardData) => void
  disabled?: boolean
}

/**
 * Card area. With a real provider the card is collected on the provider's hosted page, so raw card
 * data never reaches this site or its API. On the test provider the form is a local simulation.
 */
export function CardDetails({ t, testMode, value, onChange, disabled = false }: Props) {
  const [touched, setTouched] = useState<Partial<Record<keyof CardData, boolean>>>({})
  const errors = cardErrors(value)
  const set = (patch: Partial<CardData>) => onChange({ ...value, ...patch })
  const touch = (k: keyof CardData) => setTouched((s) => ({ ...s, [k]: true }))
  const border = (k: keyof CardData) => (touched[k] && errors[k] ? 'border-red-400' : 'border-transparent')
  const err = (k: keyof CardData, key: 'card.err.number' | 'card.err.expiry' | 'card.err.cvv' | 'card.err.holder') =>
    touched[k] && errors[k] ? <p className="mt-1 text-xs text-red-600">{t(key)}</p> : null

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-brandSoft text-brand">
          <CreditCard size={18} aria-hidden />
        </span>
        <h2 className="font-display text-lg font-semibold text-ink">{t('method.card')}</h2>
      </div>

      {testMode ? (
        <div className="space-y-3">
          <div>
            <label htmlFor="cc-number" className="mb-1.5 block text-sm font-medium text-ink">{t('card.number')}</label>
            <input
              id="cc-number"
              className={`${input} ${border('number')}`}
              inputMode="numeric"
              autoComplete="cc-number"
              placeholder="4242 4242 4242 4242"
              disabled={disabled}
              value={value.number}
              onBlur={() => touch('number')}
              onChange={(e) => set({ number: digits(e.target.value).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ') })}
            />
            {err('number', 'card.err.number')}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="cc-exp" className="mb-1.5 block text-sm font-medium text-ink">{t('card.expiry')}</label>
              <input
                id="cc-exp"
                className={`${input} ${border('expiry')}`}
                inputMode="numeric"
                autoComplete="cc-exp"
                placeholder="MM/AA"
                disabled={disabled}
                value={value.expiry}
                onBlur={() => touch('expiry')}
                onChange={(e) => {
                  const d = digits(e.target.value).slice(0, 4)
                  set({ expiry: d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d })
                }}
              />
              {err('expiry', 'card.err.expiry')}
            </div>
            <div>
              <label htmlFor="cc-csc" className="mb-1.5 block text-sm font-medium text-ink">{t('card.cvv')}</label>
              <input
                id="cc-csc"
                className={`${input} ${border('cvv')}`}
                inputMode="numeric"
                autoComplete="cc-csc"
                placeholder="123"
                disabled={disabled}
                value={value.cvv}
                onBlur={() => touch('cvv')}
                onChange={(e) => set({ cvv: digits(e.target.value).slice(0, 4) })}
              />
              {err('cvv', 'card.err.cvv')}
            </div>
          </div>
          <div>
            <label htmlFor="cc-name" className="mb-1.5 block text-sm font-medium text-ink">{t('card.holder')}</label>
            <input
              id="cc-name"
              className={`${input} ${border('holder')}`}
              autoComplete="cc-name"
              placeholder="JOHN DOE"
              disabled={disabled}
              value={value.holder}
              onBlur={() => touch('holder')}
              onChange={(e) => set({ holder: e.target.value.toUpperCase().slice(0, 40) })}
            />
            {err('holder', 'card.err.holder')}
          </div>
          <p className="rounded-xl bg-field px-4 py-3 text-xs text-ink/60 text-pretty">{t('card.test')}</p>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-xl bg-field px-4 py-4 text-sm text-ink/70">
          <Lock size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden />
          <div>
            <p className="font-semibold text-ink">{t('card.hosted.title')}</p>
            <p className="mt-1 text-pretty">{t('card.hosted.body')}</p>
          </div>
        </div>
      )}
    </div>
  )
}
