import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { DEFAULT_COUNTRY, getCountry, isKnownCountry, methodsFor, RAIL_CURRENCY, type Lang } from '../../shared/countries'
import type { AppConfig, PayerInput, PaymentMethod, PublicOrder } from '../../shared/types'
import { CheckoutFooter } from '@/components/CheckoutFooter'
import { CheckoutHeader } from '@/components/CheckoutHeader'
import { CountrySelector } from '@/components/CountrySelector'
import { CustomerForm, isCustomerValid } from '@/components/CustomerForm'
import { OrderSummary } from '@/components/OrderSummary'
import { PaymentDetails } from '@/components/PaymentDetails'
import { PaymentMethods, type MethodChoice } from '@/components/PaymentMethods'
import { EMPTY_CARD, isCardValid, type CardData } from '@/components/payment/CardDetails'
import { card, Shell } from '@/components/Shell'
import { StatusScreen } from '@/components/StatusScreen'
import { api, ApiError } from '@/lib/api'
import { errorText, makeT, type TKey } from '@/lib/i18n'
import { useNow } from '@/lib/useNow'

const FINAL = ['paid', 'failed', 'refunded', 'expired'] as const

/** Identity of everything a quote depends on. A quote is only reused while this key is unchanged. */
function quoteKey(country: string, method: PaymentMethod | null, p: PayerInput): string {
  return [country, method, p.fullName, p.email, p.taxId, p.docType, p.phone].join('|')
}

/** Demo order opened by `/` while developing: the same product as the reference design. */
const DEMO_CENTS = 4550
const DEMO_TITLE = 'Estock Merge License - 1 year'

interface Estimate {
  method: PaymentMethod
  senderAmount: number
  senderCurrency: string
}

export default function CheckoutPage() {
  const [sessionId, setSessionId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('session'))
  const started = useRef(false)
  const now = useNow(1000)

  const [cfg, setCfg] = useState<AppConfig | null>(null)
  const [order, setOrder] = useState<PublicOrder | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const loadError = fetchError
  const [country, setCountry] = useState(DEFAULT_COUNTRY)
  const [detected, setDetected] = useState(false)
  const [langOverride, setLangOverride] = useState<Lang | null>(null)
  const [choice, setChoice] = useState<MethodChoice | null>(null)
  const [payer, setPayer] = useState<PayerInput>({})
  const [cardData, setCardData] = useState<CardData>(EMPTY_CARD)
  const [busy, setBusy] = useState(false)
  const [quoting, setQuoting] = useState(false)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [quotedKey, setQuotedKey] = useState<string | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [estimate, setEstimate] = useState<Estimate | null>(null)

  const lang: Lang = langOverride ?? getCountry(country).lang
  const t = useMemo(() => makeT(lang), [lang])
  const methods = useMemo(() => (cfg ? methodsFor(country, cfg.enabledMethods) : []), [cfg, country])
  const method: PaymentMethod | null = choice && choice !== 'boleto' ? choice : null
  // Boleto is paid in BRL like Pix, so it is priced with Pix until a provider offers it.
  const priceMethod: PaymentMethod | null = method ?? (choice === 'boleto' ? 'pix' : null)
  const key = quoteKey(country, method, payer)

  /* ---- initial load: config, then the order (a demo order opens when none is given in development) ---- */
  useEffect(() => {
    if (started.current) return
    started.current = true
    const load = async () => {
      try {
        const config = await api.config()
        let id = sessionId
        if (!id) {
          if (!config.devSessions) throw new ApiError('order.notFound', 404)
          const demo = await api.devSession(DEMO_CENTS, `DEMO-${Math.random().toString(36).slice(2, 8).toUpperCase()}`, DEMO_TITLE)
          id = demo.id
          window.history.replaceState(null, '', `/checkout?session=${encodeURIComponent(id)}`)
          setSessionId(id)
        }
        const [o, geo] = await Promise.all([api.order(id), api.geo().catch(() => ({ country: null, source: 'none' }))])
        // Only a real IP-based answer is trusted; otherwise start with Brazil, the default market.
        const guess = geo.source === 'ip' && geo.country ? geo.country.toUpperCase() : null
        const fromIp = guess !== null && isKnownCountry(guess) && guess !== DEFAULT_COUNTRY
        const initial = o.country ?? (fromIp ? guess : 'BR')
        setCfg(config)
        setOrder(o)
        setCountry(initial)
        setDetected(!o.country && fromIp)
        setChoice(o.method ?? methodsFor(initial, config.enabledMethods)[0] ?? null)
      } catch (err) {
        setFetchError(err instanceof ApiError ? err.code : 'network')
      }
    }
    void load()
  }, [sessionId])

  /* ---- poll while a payment is in flight; the server reconciles with the provider ---- */
  const status = order?.status
  useEffect(() => {
    if (!sessionId || status !== 'processing') return
    const id = setInterval(() => {
      api.order(sessionId).then(setOrder).catch(() => undefined)
    }, 4000)
    return () => clearInterval(id)
  }, [sessionId, status])

  /* ---- indicative local price, so the amount shows before the payer types anything ---- */
  const open = order?.status === 'open'
  useEffect(() => {
    if (!sessionId || !open || !priceMethod) return
    let cancelled = false
    api
      .estimate(sessionId, priceMethod)
      .then((e) => {
        if (!cancelled) setEstimate({ method: priceMethod, ...e })
      })
      .catch(() => undefined) // the final quote still works without an estimate
    return () => {
      cancelled = true
    }
  }, [sessionId, open, priceMethod])

  /* ---- derived state ---- */
  const quote = order?.quote ?? null
  const quoteMatches = quote !== null && quote.method === method && quotedKey === key && quote.expiresAt > now
  const customerOk = isCustomerValid(country, method, payer)
  const cardOk = method !== 'card' || !cfg?.testMode || isCardValid(cardData)
  const processing = order?.status === 'processing'
  const exact = quote !== null && (processing || quoteMatches)
  const guess = estimate && estimate.method === priceMethod ? { minor: estimate.senderAmount, currency: estimate.senderCurrency } : null
  const local = exact && quote ? { minor: quote.senderAmount, currency: quote.senderCurrency } : guess
  const quoteRemainingMs = quoteMatches && quote ? quote.expiresAt - now : null

  const fail = useCallback((err: unknown) => setErrorCode(err instanceof ApiError ? err.code : 'network'), [])

  /* ---- price the selection as soon as the customer data is valid (and again when a quote expires) ---- */
  const requestQuote = useCallback(async () => {
    if (!sessionId || !method) return
    setQuoting(true)
    try {
      setOrder(await api.quote(sessionId, country, method, payer))
      setQuotedKey(key)
      setErrorCode(null)
    } catch (err) {
      setFailedKey(key) // do not retry the same input in a loop
      fail(err)
    } finally {
      setQuoting(false)
    }
  }, [sessionId, method, country, payer, key, fail])

  useEffect(() => {
    if (!open || !method || !customerOk || quoteMatches || quoting || busy || failedKey === key) return
    const id = setTimeout(() => void requestQuote(), 600)
    return () => clearTimeout(id)
  }, [open, method, customerOk, quoteMatches, quoting, busy, failedKey, key, requestQuote])

  /* ---- pay: quote if needed, then create the payment ---- */
  const pay = async () => {
    if (!sessionId || !method || !cfg) return
    setBusy(true)
    setErrorCode(null)
    try {
      let current = order
      if (!quoteMatches || !current?.quote) {
        current = await api.quote(sessionId, country, method, payer)
        setOrder(current)
        setQuotedKey(key)
      }
      if (!current.quote) return
      const created = await api.createPayment(sessionId, current.quote.id)
      setOrder(created)
      // Local test provider only: the "hosted card page" is a stand-in, approve it right away.
      const i = created.instructions
      if (cfg.testMode && method === 'card' && i?.kind === 'card' && i.checkoutUrl.startsWith('/api/mock/')) {
        await fetch(i.checkoutUrl).catch(() => undefined)
      }
    } catch (err) {
      fail(err)
      if (err instanceof ApiError && (err.code === 'quote.expired' || err.code === 'quote.invalid')) setQuotedKey(null)
    } finally {
      setBusy(false)
    }
  }

  const changeCountry = (code: string) => {
    setCountry(code)
    setDetected(false)
    setChoice(methodsFor(code, cfg?.enabledMethods ?? [])[0] ?? null)
    setPayer((p) => ({ fullName: p.fullName, email: p.email })) // documents are country specific
    setErrorCode(null)
  }

  const changeChoice = (m: MethodChoice) => {
    setChoice(m)
    setErrorCode(null)
  }

  /* ---- render ---- */
  if (loadError) {
    return (
      <Shell t={t} testMode={false}>
        {loadError === 'network' ? (
          <section className={`${card} mx-auto max-w-md space-y-4 p-6 text-center`}>
            <p className="text-sm text-ink/70">{errorText(t, 'network')}</p>
            <button type="button" onClick={() => window.location.reload()} className="h-12 rounded-xl bg-brand px-6 font-semibold text-white">
              {t('btn.retry')}
            </button>
          </section>
        ) : (
          <div className="mx-auto max-w-md">
            <StatusScreen kind="missing" order={null} t={t} />
          </div>
        )}
      </Shell>
    )
  }

  if (!order || !cfg) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas text-ink/50">
        <Loader2 className="animate-spin" aria-label="Loading" />
      </div>
    )
  }

  const finalKind = FINAL.find((s) => s === order.status)
  const methodLabel = method === 'card' ? t('method.card.short') : choice ? t(`method.${choice}` as TKey) : ''
  const footerState = processing
    ? 'waiting'
    : choice === 'boleto'
      ? 'unavailable'
      : busy || quoting
        ? 'busy'
        : method && customerOk && cardOk
          ? 'ready'
          : 'incomplete'

  return (
    <Shell t={t} testMode={order.testMode}>
      <CheckoutHeader merchantName={order.merchantName} settlementToken={order.settlementToken} t={t} lang={lang} onLang={setLangOverride} />

      {finalKind ? (
        <div className="mx-auto max-w-xl space-y-4">
          <OrderSummary order={order} t={t} lang={lang} local={local} />
          <StatusScreen kind={finalKind} order={order} t={t} />
        </div>
      ) : (
        <>
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="space-y-4">
              <OrderSummary order={order} t={t} lang={lang} local={local} />
              <CountrySelector value={country} onChange={changeCountry} detected={detected} disabled={processing} t={t} />
              <PaymentMethods
                methods={methods}
                upcoming={getCountry(country).upcoming ?? []}
                value={choice}
                onChange={changeChoice}
                disabled={processing}
                t={t}
              />
            </div>
            <div className="space-y-4">
              <PaymentDetails
                order={order}
                choice={choice}
                t={t}
                testMode={cfg.testMode}
                cardData={cardData}
                onCardChange={setCardData}
                quoteRemainingMs={quoteRemainingMs}
                generating={busy}
              />
              {!processing && <CustomerForm country={country} method={method} value={payer} onChange={setPayer} t={t} disabled={busy} />}
            </div>
          </div>

          {errorCode && (
            <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
              {errorText(t, errorCode)}
            </p>
          )}

          <CheckoutFooter
            t={t}
            lang={lang}
            local={local}
            currency={priceMethod ? RAIL_CURRENCY[priceMethod] : 'USD'}
            estimated={!exact}
            tokenCents={order.amountCents}
            token={order.settlementToken}
            methodLabel={methodLabel}
            state={footerState}
            onPay={() => void pay()}
          />
          <p className="text-center text-xs text-ink/45">{t('secure.note')}</p>
          {order.cancelUrl && order.status === 'open' && (
            <a href={order.cancelUrl} className="flex min-h-11 items-center justify-center text-sm font-medium text-ink/50 hover:text-ink">
              {t('btn.cancel')}
            </a>
          )}
        </>
      )}
    </Shell>
  )
}
