import { CheckCircle2, Clock, RotateCcw, SearchX, XCircle, type LucideIcon } from 'lucide-react'
import type { OrderStatus, PublicOrder } from '../../shared/types'
import type { TKey, Translate } from '@/lib/i18n'
import { card } from './Shell'

type Kind = Extract<OrderStatus, 'paid' | 'failed' | 'refunded' | 'expired'> | 'missing'

const VIEW: Record<Kind, { icon: LucideIcon; tone: string }> = {
  paid: { icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-700' },
  failed: { icon: XCircle, tone: 'bg-red-50 text-red-700' },
  refunded: { icon: RotateCcw, tone: 'bg-mist text-ink' },
  expired: { icon: Clock, tone: 'bg-mist text-ink' },
  missing: { icon: SearchX, tone: 'bg-mist text-ink' },
}

interface Props {
  kind: Kind
  order: PublicOrder | null
  t: Translate
}

/** Final screens: paid, failed, refunded, expired, or unknown session. */
export function StatusScreen({ kind, order, t }: Props) {
  const { icon: Icon, tone } = VIEW[kind]
  const back = kind === 'paid' ? order?.returnUrl : order?.cancelUrl
  return (
    <section className={`${card} p-8 text-center`} role="status" aria-live="polite">
      <span className={`mx-auto grid h-16 w-16 place-items-center rounded-full ${tone}`}>
        <Icon size={30} aria-hidden />
      </span>
      <h1 className="mt-5 font-display text-2xl font-semibold tracking-[-0.02em] text-ink text-balance">{t(`status.${kind}.title` as TKey)}</h1>
      <p className="mx-auto mt-2 max-w-[34ch] text-pretty text-sm text-ink/70">{t(`status.${kind}.body` as TKey)}</p>
      {kind === 'paid' && order?.paidAt && (
        <p className="mt-3 text-xs text-ink/50">{new Date(order.paidAt).toLocaleString()}</p>
      )}
      {back && (
        <a
          href={back}
          className="mt-6 flex h-12 w-full items-center justify-center rounded-2xl bg-ink font-semibold text-white transition hover:bg-ink/90"
        >
          {kind === 'paid' ? t('btn.return') : t('btn.cancel')}
        </a>
      )}
    </section>
  )
}
