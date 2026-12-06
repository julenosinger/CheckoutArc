import { ChevronRight, Loader2, Lock } from 'lucide-react'
import type { Lang } from '../../shared/countries'
import type { Translate } from '@/lib/i18n'
import { formatMinor, formatToken } from '@/lib/money'
import { card } from './Shell'

interface Props {
  t: Translate
  lang: Lang
  /** Local amount for the current selection, or null while it is not quoted yet. */
  local: { minor: number; currency: string } | null
  /** Currency of the selected rail, shown before a quote exists. */
  currency: string
  /** True when `local` is an indicative estimate rather than a confirmed quote. */
  estimated: boolean
  tokenCents: number
  token: string
  /** Display name of the selected method, e.g. "Pix". */
  methodLabel: string
  state: 'ready' | 'busy' | 'waiting' | 'unavailable' | 'incomplete'
  onPay: () => void
}

/** Totals in local currency and stablecoin, with the main call to action. */
export function CheckoutFooter({ t, lang, local, currency, estimated, tokenCents, token, methodLabel, state, onPay }: Props) {
  const label =
    state === 'busy'
      ? t('btn.processing')
      : state === 'waiting'
        ? t('btn.waiting')
        : state === 'unavailable'
          ? t('btn.unavailable', { method: methodLabel })
          : t('btn.pay', { method: methodLabel })

  return (
    <footer className={`${card} sticky bottom-3 z-20 p-4 sm:p-5`}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-5 sm:gap-8">
          <div>
            <p className="text-xs text-ink/55">{t('footer.totalLocal', { cur: local?.currency ?? currency })}</p>
            <p className="font-display text-2xl font-semibold tabular-nums tracking-[-0.02em] text-ink sm:text-3xl">
              {local ? formatMinor(local.minor, local.currency, lang) : <span className="text-lg text-ink/40">{t('footer.pending')}</span>}
            </p>
          </div>
          <span className="h-10 w-px bg-ink/10" aria-hidden />
          <div>
            <p className="text-xs text-ink/55">{t('footer.totalToken', { token })}</p>
            <p className="font-display text-2xl font-semibold tabular-nums tracking-[-0.02em] text-ink sm:text-3xl">
              ≈ {formatToken(tokenCents, lang)} <span className="text-base font-medium text-ink/60 sm:text-lg">{token}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onPay}
          disabled={state !== 'ready'}
          className="flex h-14 w-full items-center justify-center gap-3 rounded-xl bg-brand px-6 text-base font-semibold text-white shadow-[0_8px_20px_-8px_rgba(29,107,240,0.7)] transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none sm:w-auto sm:min-w-[280px]"
        >
          {state === 'busy' || state === 'waiting' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Lock size={18} aria-hidden />}
          {label}
          <ChevronRight size={18} className="ml-auto hidden sm:block" aria-hidden />
        </button>
      </div>
      {estimated && local && <p className="mt-2 text-xs text-ink/45 sm:text-right">{t('footer.estimate')}</p>}
      {state === 'incomplete' && <p className="mt-2 text-center text-xs text-ink/50 sm:text-right">{t('footer.fillData')}</p>}
    </footer>
  )
}
