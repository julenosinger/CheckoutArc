import { useState } from 'react'
import { Check, Clock, Copy, Loader2, QrCode } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { PublicOrder } from '../../../shared/types'
import type { Translate } from '@/lib/i18n'
import { formatCountdown } from '@/lib/money'
import { WaitingNote } from '../InstructionsView'

interface Props {
  order: PublicOrder
  t: Translate
  /** Time left on the current quote, or null when there is no valid quote yet. */
  quoteRemainingMs: number | null
  generating: boolean
}

/** Muted QR-shaped placeholder. It is a picture, not a code: nothing can be scanned from it. */
function QrSkeleton({ busy, label }: { busy: boolean; label: string }) {
  const size = 25
  const cells: [number, number][] = []
  let seed = 7
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const finder = (x < 8 && y < 8) || (x >= size - 8 && y < 8) || (x < 8 && y >= size - 8)
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      if (!finder && seed % 100 < 46) cells.push([x, y])
    }
  }
  const finders: [number, number][] = [[0, 0], [size - 7, 0], [0, size - 7]]
  return (
    <div className="relative mx-auto h-[200px] w-[200px] rounded-xl bg-white p-3 ring-1 ring-ink/10">
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full text-ink opacity-[0.14]" shapeRendering="crispEdges" aria-hidden>
        {cells.map(([x, y]) => (
          <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="currentColor" />
        ))}
        {finders.map(([fx, fy]) => (
          <g key={`${fx}-${fy}`} fill="currentColor">
            <rect x={fx} y={fy} width="7" height="7" />
            <rect x={fx + 1} y={fy + 1} width="5" height="5" fill="#fff" />
            <rect x={fx + 2} y={fy + 2} width="3" height="3" />
          </g>
        ))}
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <span className="flex items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-ink/70 shadow-sm ring-1 ring-ink/10">
          {busy ? <Loader2 size={14} className="animate-spin text-brand" aria-hidden /> : <QrCode size={14} aria-hidden />}
          {label}
        </span>
      </div>
    </div>
  )
}

/**
 * Before paying: the PIX area with a placeholder (a PIX cannot be generated, or cancelled, until the payer commits).
 * After paying: the real QR code and copy-and-paste key from the provider.
 */
export function PixDetails({ order, t, quoteRemainingMs, generating }: Props) {
  const [copied, setCopied] = useState(false)
  const code = order.instructions?.kind === 'pix' && !order.instructions.code.startsWith('<') ? order.instructions.code : null
  const testPlaceholder = order.instructions?.kind === 'pix' && order.instructions.code.startsWith('<')

  const copy = async () => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard blocked: the key stays selectable on screen */
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-2 font-display text-xl font-semibold text-ink">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-brandSoft text-brand">
            <QrCode size={18} aria-hidden />
          </span>
          {t('details.pix.title')}
        </span>
        <p className="text-sm text-ink/60">{t('details.pix.subtitle', { token: order.settlementToken })}</p>
      </div>

      <div className="rounded-xl border border-ink/5 bg-white p-4 shadow-[0_1px_2px_rgba(19,33,60,0.05),0_6px_18px_-10px_rgba(19,33,60,0.2)] sm:p-5">
        {code ? (
          <div className="mx-auto w-fit rounded-xl bg-white p-3 ring-1 ring-ink/10">
            <QRCodeSVG value={code} size={176} level="M" />
          </div>
        ) : (
          <QrSkeleton busy={generating} label={t('details.pix.locked')} />
        )}

        <p className="mt-4 text-center text-sm font-medium text-ink/70">{t('pix.copyPaste')}</p>

        <div className="mt-2 flex items-stretch gap-2">
          <p className="flex min-w-0 flex-1 items-center overflow-hidden rounded-xl border border-ink/10 bg-white px-3.5 py-3 font-mono text-xs text-ink/80">
            {code ? <span className="truncate">{code}</span> : <span className="truncate text-ink/35">{'•'.repeat(34)}</span>}
          </p>
          <button
            type="button"
            onClick={() => void copy()}
            disabled={!code}
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-brand transition hover:bg-brandSoft disabled:cursor-not-allowed disabled:text-ink/30 disabled:hover:bg-transparent"
          >
            {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
            <span className="hidden sm:inline">{copied ? t('btn.copied') : t('btn.copyPix')}</span>
            <span className="sm:hidden">{copied ? t('btn.copied') : t('btn.copy')}</span>
          </button>
        </div>

        {testPlaceholder && <p className="mt-3 rounded-xl bg-field px-4 py-3 text-xs text-ink/60 text-pretty">{t('pay.testCode')}</p>}
        {!code && !testPlaceholder && <p className="mt-3 text-center text-xs text-ink/50 text-pretty">{t('details.pix.placeholder')}</p>}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink/60">
          {quoteRemainingMs !== null && !code && (
            <span className="flex items-center gap-2">
              <Clock size={15} aria-hidden />
              {t('details.timer')} <span className="font-semibold tabular-nums text-brand">{formatCountdown(quoteRemainingMs)}</span>
            </span>
          )}
          <span className="text-xs sm:text-sm">{t('details.scanOrCopy')}</span>
        </div>
      </div>

      {code && <WaitingNote t={t} />}
    </div>
  )
}
