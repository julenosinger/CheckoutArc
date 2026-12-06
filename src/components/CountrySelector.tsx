import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Globe } from 'lucide-react'
import { COUNTRIES, getCountry } from '../../shared/countries'
import type { Translate } from '@/lib/i18n'
import { Flag } from './Flag'
import { card } from './Shell'

interface Props {
  value: string
  onChange: (code: string) => void
  detected: boolean
  disabled?: boolean
  t: Translate
}

/** Country dropdown with flags. Changing it updates the available payment methods. */
export function CountrySelector({ value, onChange, detected, disabled = false, t }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const current = getCountry(value)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <section className={`${card} p-5`} ref={root}>
      <h2 className="mb-3 flex items-center gap-2 font-display text-base font-semibold text-ink">
        <Globe size={18} className="text-ink/60" aria-hidden />
        {t('country.label')}
      </h2>
      <div className="relative">
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex h-12 w-full items-center gap-3 rounded-xl border border-ink/10 bg-white px-4 text-left text-ink outline-none transition hover:border-ink/25 focus-visible:ring-2 focus-visible:ring-brand/30 disabled:opacity-60"
        >
          <Flag code={current.code} />
          <span className="flex-1 truncate font-medium">{current.name}</span>
          <ChevronDown size={16} className={`text-ink/50 transition ${open ? 'rotate-180' : ''}`} aria-hidden />
        </button>
        {open && (
          <ul role="listbox" aria-label={t('country.label')} className={`${card} absolute left-0 right-0 z-30 mt-2 max-h-64 overflow-auto p-1.5`}>
            {COUNTRIES.map((c) => (
              <li key={c.code} role="option" aria-selected={c.code === current.code}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(c.code)
                    setOpen(false)
                  }}
                  className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-ink hover:bg-field"
                >
                  <Flag code={c.code} />
                  <span className="flex-1 truncate">{c.name}</span>
                  {c.code === current.code && <Check size={16} className="text-brand" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {detected && <p className="mt-2 text-xs text-ink/50">{t('country.detected')}</p>}
    </section>
  )
}
