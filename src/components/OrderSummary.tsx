import { useState } from 'react'
import { Box, ChevronUp, ShoppingBag } from 'lucide-react'
import type { Lang } from '../../shared/countries'
import type { PublicOrder } from '../../shared/types'
import type { Translate } from '@/lib/i18n'
import { formatMinor, formatToken } from '@/lib/money'
import { card } from './Shell'

interface Props {
  order: PublicOrder
  t: Translate
  lang: Lang
  /** Local amount the payer will send (estimate or quote). */
  local: { minor: number; currency: string } | null
}

/** Product, local amount and the exact stablecoin amount the merchant receives. */
export function OrderSummary({ order, t, lang, local }: Props) {
  const [open, setOpen] = useState(true)
  const title = order.description ?? t('summary.fallbackItem', { ref: order.reference })

  return (
    <section className={`${card} p-5 sm:p-6`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-9 w-full items-center justify-between gap-3 text-left">
        <span className="flex items-center gap-3 font-display text-lg font-semibold text-ink">
          <ShoppingBag size={20} className="text-ink/70" aria-hidden />
          {t('summary.title')}
        </span>
        <ChevronUp size={18} className={`text-ink/50 transition ${open ? '' : 'rotate-180'}`} aria-hidden />
      </button>

      {open && (
        <div className="mt-4 flex items-center gap-4">
          <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-brandSoft text-brand">
            <Box size={30} strokeWidth={1.6} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold leading-snug text-ink">{title}</p>
            <p className="mt-1 text-sm text-ink/55">{t('summary.amount')}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="font-display text-xl font-semibold tabular-nums text-ink">
              {local ? formatMinor(local.minor, local.currency, lang) : <span className="text-base text-ink/35">...</span>}
            </p>
            <p className="mt-0.5 text-sm tabular-nums text-ink/60">
              ≈ {formatToken(order.amountCents, lang)} {order.settlementToken}
            </p>
          </div>
        </div>
      )}
      {open && (
        <p className="mt-3 truncate text-xs text-ink/45">
          {t('summary.reference')} <span className="font-mono">{order.reference}</span>
        </p>
      )}
    </section>
  )
}
