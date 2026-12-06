import type { ReactNode } from 'react'
import type { Translate } from '@/lib/i18n'

/** White rounded surface with a soft shadow, used by every section of the checkout. */
export const card =
  'rounded-2xl border border-ink/5 bg-white shadow-[0_1px_2px_rgba(19,33,60,0.04),0_8px_28px_-12px_rgba(19,33,60,0.14)]'

/** Page frame: optional test-mode notice and a centered container. */
export function Shell({ children, t, testMode }: { children: ReactNode; t: Translate; testMode: boolean }) {
  return (
    <div className="min-h-dvh bg-canvas">
      {testMode && (
        <div className="bg-ink px-4 py-2 text-center text-xs font-medium tracking-wide text-white/90">{t('test.banner')}</div>
      )}
      <main className="mx-auto w-full max-w-5xl space-y-4 px-4 pb-10 pt-6 sm:pt-8">{children}</main>
    </div>
  )
}
