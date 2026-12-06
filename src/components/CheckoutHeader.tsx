import type { Lang } from '../../shared/countries'
import type { Translate } from '@/lib/i18n'
import { card } from './Shell'

const LANGS: Lang[] = ['pt', 'es', 'en']

function LogoMark() {
  return (
    <svg width="52" height="52" viewBox="0 0 44 44" fill="none" aria-hidden className="shrink-0">
      <path d="M22 3 38.5 12.5v19L22 41 5.5 31.5v-19L22 3Z" fill="#1d6bf0" />
      <path d="M22 11.5 31 16.8v10.4L22 32.5l-9-5.3V16.8l9-5.3Z" fill="#fff" fillOpacity=".92" />
      <path d="M22 17.5 26.2 20v4.9L22 27.4l-4.2-2.5V20l4.2-2.5Z" fill="#1d6bf0" />
    </svg>
  )
}

interface Props {
  merchantName: string
  settlementToken: string
  t: Translate
  lang: Lang
  onLang: (l: Lang) => void
}

/** Top card: brand mark, title and one line about local payment + stablecoin settlement. */
export function CheckoutHeader({ merchantName, settlementToken, t, lang, onLang }: Props) {
  return (
    <header className={`${card} flex items-start justify-between gap-4 p-5 sm:px-7 sm:py-6`}>
      <div className="flex min-w-0 items-center gap-4">
        <LogoMark />
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-ink sm:text-[2rem] sm:leading-tight">{merchantName} Checkout</h1>
          <p className="mt-1 text-sm text-ink/60 text-pretty">{t('header.subtitle', { token: settlementToken })}</p>
        </div>
      </div>
      <div className="flex shrink-0 gap-1" role="group" aria-label="Language">
        {LANGS.map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => onLang(l)}
            aria-pressed={l === lang}
            className={`h-9 min-w-10 rounded-full px-2.5 text-xs font-semibold uppercase tracking-widest transition ${
              l === lang ? 'bg-ink text-white' : 'text-ink/60 hover:bg-ink/5'
            }`}
          >
            {l}
          </button>
        ))}
      </div>
    </header>
  )
}
