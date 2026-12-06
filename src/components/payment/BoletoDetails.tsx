import { Barcode } from 'lucide-react'
import type { Translate } from '@/lib/i18n'

/**
 * Boleto is not offered by the current provider (BlindPay payins have no boleto rail).
 * The panel and button are in place so a provider that supports it can be wired in later.
 */
export function BoletoDetails({ t }: { t: Translate }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-brandSoft text-brand">
          <Barcode size={18} aria-hidden />
        </span>
        <h2 className="font-display text-lg font-semibold text-ink">{t('details.boleto.title')}</h2>
      </div>
      <p className="rounded-xl bg-field px-4 py-3 text-sm text-ink/70 text-pretty">{t('details.boleto.body')}</p>
      <button type="button" disabled className="h-12 w-full rounded-xl border border-ink/10 bg-white font-semibold text-ink/40">
        {t('btn.generateBoleto')}
      </button>
    </div>
  )
}
