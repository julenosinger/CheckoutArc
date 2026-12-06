import { ArrowLeftRight, Banknote, Barcode, Building2, CreditCard, Landmark, QrCode, Wallet, Zap, type LucideIcon } from 'lucide-react'
import type { PaymentMethod } from '../../shared/types'
import type { TKey, Translate } from '@/lib/i18n'
import { card } from './Shell'

/** A method the payer can pick. `boleto` is planned but not offered by the current provider. */
export type MethodChoice = PaymentMethod | 'boleto'

const ICONS: Record<MethodChoice, LucideIcon> = {
  pix: QrCode,
  boleto: Barcode,
  ted: Landmark,
  card: CreditCard,
  spei: ArrowLeftRight,
  transfers: ArrowLeftRight,
  pse: Building2,
  ach: Landmark,
  rtp: Zap,
  wire: Banknote,
}

interface Props {
  methods: PaymentMethod[]
  /** Planned methods shown with an "soon" badge (e.g. boleto). */
  upcoming: string[]
  value: MethodChoice | null
  onChange: (m: MethodChoice) => void
  disabled?: boolean
  t: Translate
}

/** Grid of the payment methods for the selected country, with the chosen one highlighted. */
export function PaymentMethods({ methods, upcoming, value, onChange, disabled = false, t }: Props) {
  const soon = upcoming.filter((u): u is 'boleto' => u === 'boleto')
  // Recommended method first, planned ones right after it, the rest follow.
  const items: MethodChoice[] = [...methods.slice(0, 1), ...soon, ...methods.slice(1)]

  return (
    <section className={`${card} p-5`}>
      <h2 className="mb-3 flex items-center gap-2 font-display text-base font-semibold text-ink">
        <Wallet size={18} className="text-ink/60" aria-hidden />
        {t('method.title')}
      </h2>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label={t('method.title')}>
        {items.map((m) => {
          const Icon = ICONS[m]
          const selected = m === value
          const isSoon = m === 'boleto'
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(m)}
              className={`relative flex min-h-[76px] flex-col items-start justify-center gap-1 rounded-xl border px-3.5 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 disabled:opacity-60 ${
                selected ? 'border-brand bg-brandSoft' : 'border-ink/10 bg-white hover:border-ink/25'
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                <Icon size={18} className={selected ? 'text-brand' : 'text-ink/70'} aria-hidden />
                {t(`method.${m}` as TKey)}
              </span>
              <span className="text-xs text-ink/55">{t(`method.${m}.desc` as TKey)}</span>
              {isSoon && (
                <span className="absolute right-2 top-2 rounded-full bg-ink/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink/60">
                  {t('method.soon')}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </section>
  )
}
