import { useState, type ReactNode } from 'react'
import { IdCard, Mail, Phone, UserRound } from 'lucide-react'
import type { PayerInput, PaymentMethod } from '../../shared/types'
import { isValidCuit, isValidEmail, normalizeBrTaxId, normalizeCoPhone } from '../../shared/validators'
import type { Translate } from '@/lib/i18n'
import { card } from './Shell'

type DocKind = 'br' | 'ar' | 'co' | null

/** Which identity document to collect: the CPF for every Brazilian method, otherwise what the rail needs. */
export function docKind(country: string, method: PaymentMethod | null): DocKind {
  if (country === 'BR' || method === 'pix') return 'br'
  if (method === 'transfers') return 'ar'
  if (method === 'pse') return 'co'
  return null
}

const nameOk = (v?: string) => (v ?? '').trim().length >= 3

export function isCustomerValid(country: string, method: PaymentMethod | null, p: PayerInput): boolean {
  if (!method || !nameOk(p.fullName) || !isValidEmail(p.email ?? '')) return false
  const kind = docKind(country, method)
  if (kind === 'br') return normalizeBrTaxId(p.taxId ?? '') !== null
  if (kind === 'ar') return isValidCuit(p.taxId ?? '')
  if (kind === 'co') {
    return (p.docType === 'CC' || p.docType === 'NIT') && (p.taxId ?? '').replace(/\D/g, '').length >= 5 && normalizeCoPhone(p.phone ?? '') !== null
  }
  return true
}

const field =
  'h-12 w-full rounded-xl border bg-field pl-10 pr-3.5 text-base text-ink outline-none transition placeholder:text-ink/30 focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/15 disabled:opacity-60'

function Row({ id, label, icon, children, error, hint }: { id: string; label: string; icon: ReactNode; children: ReactNode; error?: string | null; hint?: string }) {
  return (
    <div className="sm:grid sm:grid-cols-[96px_1fr] sm:items-start sm:gap-3">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink sm:mb-0 sm:pt-3 sm:text-ink/70">
        {label}
      </label>
      <div>
        <div className="relative">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/40">{icon}</span>
          {children}
        </div>
        {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : hint ? <p className="mt-1 text-xs text-ink/50">{hint}</p> : null}
      </div>
    </div>
  )
}

interface Props {
  country: string
  /** Null for planned methods (boleto): the form still shows the fields the country needs. */
  method: PaymentMethod | null
  value: PayerInput
  onChange: (p: PayerInput) => void
  t: Translate
  disabled?: boolean
}

/** Name and email for every rail, plus the document the selected rail needs. Validated on blur. */
export function CustomerForm({ country, method, value, onChange, t, disabled = false }: Props) {
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const set = (patch: Partial<PayerInput>) => onChange({ ...value, ...patch })
  const touch = (k: string) => setTouched((s) => ({ ...s, [k]: true }))
  const kind = docKind(country, method)
  const bad = (k: string, invalid: boolean, msg: string) => (touched[k] && invalid ? msg : null)
  const border = (k: string, invalid: boolean) => (touched[k] && invalid ? 'border-red-400' : 'border-transparent')

  const nameBad = !nameOk(value.fullName)
  const emailBad = !isValidEmail(value.email ?? '')
  const docBad = kind === 'br' ? normalizeBrTaxId(value.taxId ?? '') === null : kind === 'ar' ? !isValidCuit(value.taxId ?? '') : (value.taxId ?? '').replace(/\D/g, '').length < 5
  const phoneBad = normalizeCoPhone(value.phone ?? '') === null

  return (
    <section className={`${card} space-y-4 p-5`}>
      <h2 className="flex items-center gap-2 font-display text-base font-semibold text-ink">
        <UserRound size={18} className="text-ink/60" aria-hidden />
        {t('customer.title')}
      </h2>

      <Row id="c-name" label={t('form.fullName')} icon={<UserRound size={16} aria-hidden />} error={bad('name', nameBad, t('err.payer.nameInvalid'))}>
        <input id="c-name" className={`${field} ${border('name', nameBad)}`} autoComplete="name" placeholder={t('form.fullName.ph')} disabled={disabled} value={value.fullName ?? ''} onBlur={() => touch('name')} onChange={(e) => set({ fullName: e.target.value })} />
      </Row>

      <Row id="c-email" label={t('form.email')} icon={<Mail size={16} aria-hidden />} error={bad('email', emailBad, t('err.payer.emailInvalid'))}>
        <input id="c-email" type="email" inputMode="email" className={`${field} ${border('email', emailBad)}`} autoComplete="email" placeholder={t('form.email.ph')} disabled={disabled} value={value.email ?? ''} onBlur={() => touch('email')} onChange={(e) => set({ email: e.target.value.trim() })} />
      </Row>

      {(kind === 'br' || kind === 'ar') && (
        <Row
          id="c-doc"
          label={kind === 'br' ? 'CPF' : 'CUIT'}
          icon={<IdCard size={16} aria-hidden />}
          error={bad('doc', docBad, t('err.payer.taxIdInvalid'))}
          hint={kind === 'br' ? t('form.cpf.hint') : t('form.cuit.hint')}
        >
          <input id="c-doc" inputMode="numeric" autoComplete="off" className={`${field} ${border('doc', docBad)}`} placeholder={kind === 'br' ? '000.000.000-00' : '20-12345678-6'} disabled={disabled} value={value.taxId ?? ''} onBlur={() => touch('doc')} onChange={(e) => set({ taxId: e.target.value })} />
        </Row>
      )}

      {kind === 'co' && (
        <>
          <Row id="c-doc" label={t('form.docNumber')} icon={<IdCard size={16} aria-hidden />} error={bad('doc', docBad, t('err.payer.docInvalid'))}>
            <div className="flex gap-2">
              <select
                aria-label={t('form.docType')}
                disabled={disabled}
                className="h-12 w-24 shrink-0 rounded-xl border border-transparent bg-field px-3 text-base text-ink outline-none focus:border-brand"
                value={value.docType ?? 'CC'}
                onChange={(e) => set({ docType: e.target.value as 'CC' | 'NIT' })}
              >
                <option value="CC">CC</option>
                <option value="NIT">NIT</option>
              </select>
              <input id="c-doc" inputMode="numeric" autoComplete="off" className={`${field} ${border('doc', docBad)} pl-3.5`} disabled={disabled} value={value.taxId ?? ''} onBlur={() => touch('doc')} onChange={(e) => set({ taxId: e.target.value, docType: value.docType ?? 'CC' })} />
            </div>
          </Row>
          <Row id="c-phone" label={t('form.phone')} icon={<Phone size={16} aria-hidden />} error={bad('phone', phoneBad, t('err.payer.phoneInvalid'))} hint={t('form.phone.hint')}>
            <input id="c-phone" type="tel" inputMode="tel" autoComplete="tel" className={`${field} ${border('phone', phoneBad)}`} placeholder="+57 300 123 4567" disabled={disabled} value={value.phone ?? ''} onBlur={() => touch('phone')} onChange={(e) => set({ phone: e.target.value })} />
          </Row>
        </>
      )}
    </section>
  )
}
