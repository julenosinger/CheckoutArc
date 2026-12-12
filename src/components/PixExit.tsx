import { useEffect, useState } from 'react'
import { ARC_TESTNET, USDB_CONTRACT, evmAddress, units, type PixPayout } from '../../shared/payout'
import type { TreasuryView } from '../../shared/treasury'
import { adminRequest, ApiError } from '@/lib/api'
import { formatCountdown, formatMinor, formatToken } from '@/lib/money'

interface Sale {
  id: string
  status: string
  reference: string
  provider: string
  token: string
  amountCents: number
  pixPayout?: PixPayout
}
const action = 'min-h-11 rounded-xl bg-ink px-4 py-2 font-semibold text-white disabled:opacity-40'
const usdb = (n: number | null) => n == null ? 'Não informada' : formatToken(n, 'pt') + ' USDB'
const statuses = {
  quoted: 'Cotação', submitting: 'Aguardando conciliação', processing: 'Em processamento',
  completed: 'Pix de teste concluído', failed: 'Falhou', refunded: 'Devolvido', on_hold: 'Em análise',
}
const errors: Record<string, string> = {
  'payout.preference': 'A conta Pix mudou. Atualize a lista e refaça a cotação.',
  'payout.expired': 'A cotação venceu. Solicite outra.',
  'payout.allowance': 'A autorização exata ainda não foi confirmada na rede. Confira a Rabby antes de prosseguir.',
  'payout.source': 'O pagamento original ou a carteira não corresponde à configuração atual.',
  'payout.disabled': 'Saída bloqueada. Confira a configuração de teste.',
  'payout.conflict': 'Os dados mudaram. Atualize o painel antes de continuar.',
}
type Wallet = { request(args: { method: string; params?: unknown[] }): Promise<unknown> }

async function approve(p: PixPayout) {
  const wallet = (window as unknown as { ethereum?: Wallet }).ethereum
  if (!wallet || !evmAddress(p.spender) || !evmAddress(p.wallet)) throw new Error()
  const accounts = await wallet.request({ method: 'eth_requestAccounts' })
  const chain = await wallet.request({ method: 'eth_chainId' })
  if (!Array.isArray(accounts) || !evmAddress(accounts[0]) || accounts[0].toLowerCase() !== p.wallet || Number(chain) !== ARC_TESTNET ||
    Date.now() >= p.expiresAt) throw new Error()
  const data = '0x095ea7b3' + p.spender.slice(2).padStart(64, '0') + units(p.sender).toString(16).padStart(64, '0')
  await wallet.request({ method: 'eth_sendTransaction', params: [{
    from: p.wallet, to: USDB_CONTRACT, chainId: '0x' + ARC_TESTNET.toString(16), value: '0x0', data,
  }] })
}

interface Props { token: string; orders: Sale[]; view: TreasuryView; refresh: () => void }

export default function PixExit({ token, orders, view, refresh }: Props) {
  const [id, setId] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [accepted, setAccepted] = useState('')
  const sales = orders.filter(o => o.provider === 'blindpay' && o.token === 'USDB' && (o.status === 'paid' || o.pixPayout))
  const sale = sales.find(o => o.id === id)
  const p = sale?.pixPayout
  const active = p?.status === 'quoted'
  const destination = view.accounts.find(a => a.id === view.accountId)
  const canQuote = sale?.status === 'paid' && destination && (!p || active)
  const current = canQuote && p && p.accountId === destination?.id && p.revision === view.revision && p.expiresAt > now
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  async function run(kind: 'quote' | 'confirm' | 'sync' | 'approve', recoveryId?: string) {
    if (busy || !sale) return
    setBusy(true)
    setMessage('')
    setAccepted('')
    try {
      if (kind === 'approve' && p && current) {
        await approve(p)
        setMessage('Autorização enviada. Aguarde a confirmação na carteira antes de solicitar a saída.')
        return
      }
      if (kind === 'approve') return
      await adminRequest(token, '/api/admin/orders/' + sale.id + '/pix/' + kind, 'POST', {
        accountId: view.accountId, revision: view.revision, quoteId: p?.quoteId, confirm: kind === 'confirm', id: recoveryId,
      })
      refresh()
    } catch (err) {
      if (kind === 'confirm') refresh()
      setMessage(kind === 'approve' ? 'Confira a carteira conectada, a Arc Testnet e a autorização na extensão.' :
        (err instanceof ApiError && errors[err.code]) || 'Operação sem confirmação. Atualize e confira o painel da BlindPay.')
    } finally { setBusy(false) }
  }
  return <div className="space-y-3 border-t border-ink/10 pt-4">
    <h3 className="font-display text-base font-semibold">Saída Pix · Arc Testnet</h3>
    {!sales.length ? <p>Nenhum pagamento de teste elegível entre os pedidos recentes.</p> :
      <select aria-label="Pedido de teste" className="min-h-11 w-full rounded-xl border border-ink/15 bg-white px-3"
        value={sale?.id ?? ''} disabled={busy} onChange={e => {
          setId(e.target.value); setMessage(''); setAccepted(''); setNow(Date.now())
        }}>
        <option value="">Selecione um pedido de teste</option>
        {sales.map(o => <option key={o.id} value={o.id}>{o.reference} · {usdb(o.amountCents)}{o.pixPayout ? ' · ' + statuses[o.pixPayout.status] : ''}</option>)}
      </select>}
    {sale && !destination && (!p || active) && <p>Salve uma conta Pix disponível para cotar.</p>}
    {canQuote && <button type="button" className={action} disabled={busy} onClick={() => void run('quote')}>
      {p ? 'Atualizar cotação' : 'Cotar saída em reais'}</button>}
    {p && <div className="space-y-3 rounded-2xl bg-mist p-4">
      <p className="font-semibold">{statuses[p.status]} {active && (p.expiresAt > now ? '· ' + formatCountdown(p.expiresAt - now) : '· vencida')}</p>
      <p className="text-xs">Valor líquido no Pix de teste · conta {p.accountId} · ••••{p.suffix}</p>
      <p className="font-display text-2xl font-semibold">{formatMinor(p.receiver, 'BRL', 'pt')}</p>
      <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums">
        {[
          ['Saída da carteira', usdb(p.sender)], ['Câmbio comercial', 'R$ ' + p.market.toLocaleString('pt-BR', { maximumFractionDigits: 6 })],
          ['Câmbio BlindPay', 'R$ ' + p.rate.toLocaleString('pt-BR', { maximumFractionDigits: 6 })],
          ['Câmbio líquido por USDB', 'R$ ' + (p.receiver / p.sender).toLocaleString('pt-BR', { maximumFractionDigits: 6 })],
          ['Tarifa fixa', usdb(p.flat)], ['Tarifa do parceiro', usdb(p.partner)], ['Fatura separada', usdb(p.billed)],
        ].map(([label, value]) => <div key={label}><dt className="text-ink/60">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl>
      <p className="text-xs">O valor líquido já considera os descontos da cotação. A fatura separada fica fora desse total.</p>
      <p className="break-all text-xs">Cotação {p.quoteId} {p.id && '· Saída ' + p.id}</p>
      {active && !current && <p>Esta cotação não pode ser confirmada. Confira o pedido, a conta e o prazo.</p>}
      {current && !p.spender && <p>Somente cotação. Confira o contrato autorizado no servidor para liberar o teste.</p>}
      {current && p.spender && <>
        <p className="break-all text-xs">Carteira {p.wallet}<br />Contrato autorizado {p.spender}</p>
        <p>Autorize apenas {usdb(p.sender)}. A autorização pode permanecer ativa após a cotação vencer. Revogue na carteira se desistir.</p>
        <button type="button" className={action} disabled={busy} onClick={() => void run('approve')}>Autorizar USDB na carteira</button>
        <label className="flex items-start gap-2"><input type="checkbox" disabled={busy} checked={accepted === p.quoteId} className="mt-1"
          onChange={e => setAccepted(e.target.checked ? p.quoteId : '')} />Conferi a conta, o valor líquido e a autorização na Arc Testnet.</label>
        <button type="button" className={action} disabled={busy || accepted !== p.quoteId} onClick={() => void run('confirm')}>Confirmar Pix de teste</button>
      </>}
      {p.id && <button type="button" className={action} disabled={busy} onClick={() => void run('sync')}>Consultar saída</button>}
      {p.status === 'submitting' && !p.id && <form className="space-y-2" onSubmit={e => {
        e.preventDefault(); void run('sync', (e.currentTarget.elements.namedItem('id') as HTMLInputElement).value.trim())
      }}>
        <p>Não repita a saída. Confira a cotação na BlindPay e informe o ID da saída existente.</p>
        <input className="w-full rounded-xl p-3" name="id" aria-label="ID da saída" placeholder="po_…" required />
        <button className={action} disabled={busy}>Conciliar saída</button>
      </form>}
    </div>}
    {message && <p role="status">{message}</p>}
  </div>
}
