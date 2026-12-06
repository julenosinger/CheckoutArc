import { ArrowLeftRight } from 'lucide-react'
import type { PublicOrder } from '../../shared/types'
import type { TKey, Translate } from '@/lib/i18n'
import { InstructionsView } from './InstructionsView'
import type { MethodChoice } from './PaymentMethods'
import { BoletoDetails } from './payment/BoletoDetails'
import { CardDetails, type CardData } from './payment/CardDetails'
import { PixDetails } from './payment/PixDetails'
import { card } from './Shell'

interface Props {
  order: PublicOrder
  choice: MethodChoice | null
  t: Translate
  testMode: boolean
  cardData: CardData
  onCardChange: (c: CardData) => void
  quoteRemainingMs: number | null
  generating: boolean
}

/** The area under the method grid: Pix, boleto, card or the generic rail, then the real instructions after paying. */
export function PaymentDetails({ order, choice, t, testMode, cardData, onCardChange, quoteRemainingMs, generating }: Props) {
  const paying = order.status === 'processing'
  const locked = paying || generating

  let body
  if (paying && order.instructions && order.instructions.kind !== 'pix') {
    body = <InstructionsView order={order} t={t} />
  } else if (choice === 'pix' || (paying && order.instructions?.kind === 'pix')) {
    body = <PixDetails order={order} t={t} quoteRemainingMs={quoteRemainingMs} generating={generating} />
  } else if (choice === 'boleto') {
    body = <BoletoDetails t={t} />
  } else if (choice === 'card') {
    body = <CardDetails t={t} testMode={testMode} value={cardData} onChange={onCardChange} disabled={locked} />
  } else if (choice) {
    body = (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-brandSoft text-brand">
            <ArrowLeftRight size={18} aria-hidden />
          </span>
          <h2 className="font-display text-lg font-semibold text-ink">{t(`method.${choice}` as TKey)}</h2>
        </div>
        <p className="rounded-xl bg-field px-4 py-3 text-sm text-ink/70 text-pretty">{t('details.generic.body')}</p>
      </div>
    )
  } else {
    body = null
  }

  return <section className={`${card} p-5`}>{body}</section>
}
