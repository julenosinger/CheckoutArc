import { useState } from 'react'
import { Check, Copy, ExternalLink, Loader2 } from 'lucide-react'
import type { Instructions, PublicOrder } from '../../shared/types'
import type { TKey, Translate } from '@/lib/i18n'

export function CopyField({ label, value, t, mono = true }: { label: string; value: string; t: Translate; mono?: boolean }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard blocked: the value stays selectable on screen */
    }
  }
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-ink/60">{label}</p>
      <div className="flex items-stretch gap-2">
        <p className={`min-w-0 flex-1 break-all rounded-xl bg-field px-3.5 py-3 text-sm text-ink ${mono ? 'font-mono text-xs' : ''}`}>{value}</p>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-brand hover:bg-brandSoft"
        >
          {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
          {copied ? t('btn.copied') : t('btn.copy')}
        </button>
      </div>
    </div>
  )
}

function LinkButton({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand font-semibold text-white transition hover:bg-brand/90"
    >
      {children}
      <ExternalLink size={14} aria-hidden />
    </a>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <dt className="text-ink/60">{label}</dt>
      <dd className="break-all text-right font-medium text-ink">{value}</dd>
    </div>
  )
}

function Body({ i, t }: { i: Instructions; t: Translate }) {
  switch (i.kind) {
    case 'pix':
      return <CopyField label={t('pix.copyPaste')} value={i.code} t={t} />
    case 'spei':
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink/70">{t('spei.steps')}</p>
          <CopyField label={t('spei.clabe')} value={i.clabe} t={t} />
        </div>
      )
    case 'transfers':
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink/70">{t('transfers.steps')}</p>
          <CopyField label={`${t('transfers.account')} (${i.accountType})`} value={i.account} t={t} />
        </div>
      )
    case 'pse':
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink/70">{t('pse.steps')}</p>
          <LinkButton href={i.paymentLink}>{t('btn.pse')}</LinkButton>
        </div>
      )
    case 'ted':
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink/70">{t('ted.steps')}</p>
          <dl className="divide-y divide-ink/10 rounded-xl bg-field px-4 py-1">
            <Row label={t('bank.beneficiary')} value={i.beneficiary} />
            <Row label={t('bank.taxId')} value={i.taxId} />
            <Row label={t('bank.bank')} value={`${i.bankCode} ${i.bankName}`.trim()} />
            <Row label={t('bank.branch')} value={i.branch} />
          </dl>
          <CopyField label={t('bank.account')} value={i.account} t={t} />
        </div>
      )
    case 'usBank':
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink/70">{t('bank.steps')}</p>
          {i.memo && <CopyField label={t('bank.memo')} value={i.memo} t={t} />}
          <dl className="divide-y divide-ink/10 rounded-xl bg-field px-4 py-1">
            <Row label={t('bank.beneficiary')} value={i.beneficiaryName} />
            <Row label={t('bank.bank')} value={i.bankName} />
            <Row label={t('bank.routing')} value={i.routingNumber} />
            <Row label={t('bank.account')} value={i.accountNumber} />
            <Row label={t('bank.accountType')} value={i.accountType} />
          </dl>
        </div>
      )
    case 'card':
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink/70">{t('card.hosted.body')}</p>
          <LinkButton href={i.checkoutUrl}>{t('btn.card')}</LinkButton>
        </div>
      )
  }
}

/** Instructions for any non-Pix rail once the payment exists, plus the waiting notice. */
export function InstructionsView({ order, t }: { order: PublicOrder; t: Translate }) {
  const i = order.instructions
  return (
    <div className="space-y-5">
      {i && (
        <div>
          <h2 className="mb-3 font-display text-lg font-semibold text-ink">{order.method ? t(`method.${order.method}` as TKey) : ''}</h2>
          <Body i={i} t={t} />
        </div>
      )}
      <WaitingNote t={t} />
    </div>
  )
}

export function WaitingNote({ t }: { t: Translate }) {
  return (
    <div className="flex items-start gap-3 rounded-xl bg-field px-4 py-3 text-sm text-ink/70" role="status">
      <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-brand" aria-hidden />
      <div>
        <p className="font-semibold text-ink">{t('pay.waiting')}</p>
        <p>{t('pay.autoUpdate')}</p>
        <p className="mt-1 text-xs text-ink/50">{t('pay.lockedNote')}</p>
      </div>
    </div>
  )
}
