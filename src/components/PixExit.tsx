import { useEffect, useState } from 'react'
import { ARC_TESTNET, USDB_CONTRACT, evmAddress, formatWeiUsdb, units, type ContractStatus, type PixPayout } from '../../shared/payout'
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
const contractStatus: Record<ContractStatus, string> = {
  validated: 'Contrato validado pelo servidor',
  pending: 'Contrato pendente de validação',
  divergent: 'Contrato divergente ou incompatível',
}
const contractTone: Record<ContractStatus, string> = {
  validated: 'font-semibold text-green-700',
  pending: 'font-semibold text-amber-700',
  divergent: 'font-semibold text-red-700',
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
  const [copied, setCopied] = useState('')
  const sales = orders.filter(o => o.provider === 'blindpay' && o.token === 'USDB' && (o.status === 'paid' || o.pixPayout))
  const sale = sales.find(o => o.id === id)
  const p = sale?.pixPayout
  const contract = p?.contract ?? null
  const expectedWei = p ? units(p.sender).toString() : ''
  const contractIsExpected = contract?.token === USDB_CONTRACT && contract?.chainId === ARC_TESTNET
  const amountMatches = contract !== null && contract.amount === expectedWei
  const contractUsdb = contract && contractIsExpected ? formatWeiUsdb(contract.amount) : null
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
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(value)
      setTimeout(() => setCopied(''), 2000)
    } catch {
      setMessage('Não foi possível copiar. Copie o endereço manualmente.')
    }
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
      {contract && (
        <div className="space-y-1.5 rounded-xl bg-white/70 p-3 text-xs">
          <p className={contractTone[contract.status]}>{contractStatus[contract.status]}</p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
            <div className="min-w-0"><dt className="text-ink/60">Token</dt><dd className="break-all font-mono">{contract.token || '—'}</dd></div>
            <div><dt className="text-ink/60">Chain ID</dt><dd className="font-mono">{contract.chainId}</dd></div>
            <div><dt className="text-ink/60">Função</dt><dd className="font-mono">{contract.functionName || '—'}</dd></div>
            <div className="min-w-0"><dt className="text-ink/60">Quantia no contrato (wei)</dt><dd className="break-all font-mono">{contract.amount || '—'}</dd></div>
          </dl>
          <p className="text-ink/70">
            Solicitado no pedido: <span className="font-semibold">{usdb(p.sender)}</span>
            {' · '}Informado pelo contrato: <span className="font-semibold">{contractUsdb ? contractUsdb + ' USDB' : '—'}</span>
          </p>
          {contract.status === 'divergent' && (
            <p className="rounded-lg bg-red-50 p-2 font-semibold text-red-700" role="alert">
              Divergência detectada{contract.token !== USDB_CONTRACT ? ' · token inesperado' : ''}
              {contract.chainId !== ARC_TESTNET ? ' · rede inesperada' : ''}
              {!amountMatches ? ' · quantidade diferente do pedido' : ''}. Revise antes de prosseguir.
            </p>
          )}
          <div>
            <dt className="text-ink/60">Contrato informado pela BlindPay (spender)</dt>
            <dd className="mt-0.5 flex items-start gap-2">
              <code className="min-w-0 flex-1 break-all">{contract.spender || '—'}</code>
              {evmAddress(contract.spender) && (
                <button type="button" disabled={busy} className="shrink-0 rounded-lg border border-ink/15 px-2 py-1 font-semibold hover:bg-ink/5"
                  onClick={() => void copy(contract.spender)}>{copied === contract.spender ? 'Copiado' : 'Copiar'}</button>
              )}
            </dd>
          </div>
          {contract.status !== 'validated' && <p className="text-ink/60">Metadados apenas informativos. Não correspondem a um contrato autorizado.</p>}
        </div>
      )}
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
      {!active && <section className="rounded-xl bg-white/80 p-3">
        <h4 className="font-semibold">Histórico da saída Pix</h4>
        {p.id && <p className="break-all font-mono text-xs">{p.id}</p>}
        <ol className="mt-2 divide-y divide-ink/10 text-sm" aria-live="polite">
          {(p.history ?? [{ status: p.status, at: p.updatedAt }]).map((entry, index) =>
            <li key={index} className="flex flex-wrap justify-between gap-1 py-2">
              <span>{statuses[entry.status]}</span>
              <time className="text-ink/70">{new Date(entry.at).toLocaleString('pt-BR')}</time>
            </li>)}
        </ol>
        {['submitting', 'processing', 'on_hold'].includes(p.status) &&
          <p className="text-xs">O painel consulta o histórico a cada 15 segundos. Aguarde a confirmação antes de iniciar outra operação.</p>}
        {p.status === 'failed' && <p role="alert">A saída falhou. Confira o saldo e o registro na BlindPay antes de prosseguir.</p>}
        {p.status === 'refunded' && <p>Saída devolvida à origem. Confira o crédito na carteira de teste.</p>}
      </section>}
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
