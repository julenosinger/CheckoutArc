import Treasury from '@/components/Treasury'
import { useEffect, useState } from 'react'
import { Loader2, RefreshCw, Send } from 'lucide-react'
import type { OrderStatus } from '../../shared/types'
import { card } from '@/components/Shell'
import { adminRequest, ApiError } from '@/lib/api'
import { formatMinor } from '@/lib/money'

interface AdminOrder {
  provider: string
  pixPayout?: import('../../shared/payout').PixPayout
  id: string
  reference: string
  status: OrderStatus
  amountCents: number
  token: string
  country: string | null
  method: string | null
  paymentId: string | null
  txHash: string | null
  quote: { senderAmount: number; senderCurrency: string } | null
  createdAt: number
  paidAt: number | null
  deliveries: { ok: boolean; httpStatus: number | null; at: number }[]
}
interface AdminEvent {
  id: string
  type: string
  paymentId: string | null
  outcome: string
  receivedAt: number
}

const TONE: Record<OrderStatus, string> = {
  open: 'bg-mist text-ink',
  processing: 'bg-amber-50 text-amber-800',
  paid: 'bg-emerald-50 text-emerald-700',
  failed: 'bg-red-50 text-red-700',
  refunded: 'bg-mist text-ink',
  expired: 'bg-mist text-ink/60',
}

/** Reconciliation view: orders, provider webhook log, manual sync and merchant re-notification. */
export default function AdminPage() {
  const [token, setToken] = useState(() => sessionStorage.getItem('admin-token') ?? '')
  const [draft, setDraft] = useState('')
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [events, setEvents] = useState<AdminEvent[]>([])
  const [loading, setLoading] = useState(() => Boolean(sessionStorage.getItem('admin-token')))
  const [error, setError] = useState<string | null>(null)

  const [tick, setTick] = useState(0)
  const refresh = () => {
    setLoading(true)
    setTick((n) => n + 1)
  }

  useEffect(() => {
    if (!token) return
    let cancelled = false
    Promise.all([
      adminRequest<{ orders: AdminOrder[] }>(token, '/api/admin/orders?limit=100'),
      adminRequest<{ events: AdminEvent[] }>(token, '/api/admin/events'),
    ])
      .then(([o, e]) => {
        if (cancelled) return
        setOrders(o.orders)
        setEvents(e.events)
        setError(null)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError && err.status === 401 ? 'Invalid admin token' : 'Could not load data')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token, tick])

  const pendingPix = orders.some(o => o.pixPayout && ['submitting', 'processing', 'on_hold'].includes(o.pixPayout.status))
  useEffect(() => {
    if (!token || !pendingPix || loading || error) return
    const timer = setInterval(() => {
      if (!document.hidden) setTick(n => n + 1)
    }, 15000)
    return () => clearInterval(timer)
  }, [token, pendingPix, loading, error, tick])

  const act = async (id: string, action: 'sync' | 'resend') => {
    await adminRequest(token, `/api/admin/orders/${id}/${action}`, 'POST').catch(() => undefined)
    refresh()
  }

  if (!token) {
    return (
      <div className="mx-auto min-h-dvh max-w-sm px-4 py-16">
        <form
          className={`${card} space-y-4 p-6`}
          onSubmit={(e) => {
            e.preventDefault()
            sessionStorage.setItem('admin-token', draft)
            setLoading(true)
            setToken(draft)
          }}
        >
          <h1 className="font-display text-xl font-semibold text-ink">Admin</h1>
          <input
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="ADMIN_TOKEN"
            autoComplete="off"
            className="h-12 w-full rounded-2xl border border-ink/10 bg-white px-4 outline-none focus:border-ink/40"
          />
          <button type="submit" className="h-12 w-full rounded-2xl bg-ink font-semibold text-white">
            Sign in
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="mx-auto min-h-dvh max-w-5xl space-y-6 px-4 py-8">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-ink">Reconciliation</h1>
        <div className="flex gap-2">
          <button type="button" onClick={refresh} className="flex min-h-11 items-center gap-2 rounded-2xl bg-ink px-4 text-sm font-semibold text-white">
            {loading ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />}
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              sessionStorage.removeItem('admin-token')
              setToken('')
            }}
            className="min-h-11 rounded-2xl px-4 text-sm font-medium text-ink/60 hover:bg-mist"
          >
            Sign out
          </button>
        </div>
      </div>
      {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!error && <Treasury key={token} token={token} orders={orders} refresh={refresh} />}

      <section className={`${card} overflow-x-auto p-2`}>
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-xs uppercase tracking-[0.08em] text-ink/50">
            <tr>
              {['Order', 'Status', 'Merchant gets', 'Payer sends', 'Method', 'Payment', 'Merchant webhook', ''].map((h) => (
                <th key={h} className="px-3 py-3 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/5">
            {orders.map((o) => {
              const last = o.deliveries[o.deliveries.length - 1]
              return (
                <tr key={o.id}>
                  <td className="px-3 py-3">
                    <p className="font-mono text-xs text-ink">{o.reference}</p>
                    <p className="text-xs text-ink/50">{new Date(o.createdAt).toLocaleString()}</p>
                  </td>
                  <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${TONE[o.status]}`}>{o.status}</span></td>
                  <td className="px-3 py-3 tabular-nums">{formatMinor(o.amountCents, 'USD', 'en')} {o.token}</td>
                  <td className="px-3 py-3 tabular-nums">{o.quote ? formatMinor(o.quote.senderAmount, o.quote.senderCurrency, 'en') : '-'}</td>
                  <td className="px-3 py-3">{o.method ?? '-'} {o.country ? `(${o.country})` : ''}</td>
                  <td className="px-3 py-3 font-mono text-xs">{o.paymentId ?? '-'}</td>
                  <td className="px-3 py-3 text-xs">{last ? (last.ok ? `ok (${last.httpStatus})` : `failed (${last.httpStatus ?? 'network'})`) : '-'}</td>
                  <td className="px-3 py-3">
                    <div className="flex gap-1">
                      {o.paymentId && (
                        <button type="button" title="Re-read from provider" aria-label="Sync with provider" onClick={() => void act(o.id, 'sync')} className="grid h-9 w-9 place-items-center rounded-xl hover:bg-mist">
                          <RefreshCw size={14} aria-hidden />
                        </button>
                      )}
                      <button type="button" title="Resend merchant notification" aria-label="Resend merchant notification" onClick={() => void act(o.id, 'resend')} className="grid h-9 w-9 place-items-center rounded-xl hover:bg-mist">
                        <Send size={14} aria-hidden />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {orders.length === 0 && (
              <tr><td colSpan={8} className="px-3 py-10 text-center text-ink/50">No orders yet</td></tr>
            )}
          </tbody>
        </table>
      </section>

      <section className={`${card} p-5`}>
        <h2 className="mb-3 font-display text-lg font-semibold text-ink">Provider webhooks</h2>
        <ul className="space-y-1.5 font-mono text-xs text-ink/70">
          {events.slice(0, 30).map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-3">
              <span>{new Date(e.receivedAt).toLocaleTimeString()}</span>
              <span className="text-ink">{e.type}</span>
              <span>{e.paymentId ?? '-'}</span>
              <span>{e.outcome}</span>
            </li>
          ))}
          {events.length === 0 && <li>No events yet</li>}
        </ul>
      </section>
    </div>
  )
}
