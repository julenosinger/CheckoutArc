import PixExit from './PixExit'
import { useEffect, useState } from 'react'
import { Landmark, ChevronDown } from 'lucide-react'
import type { TreasuryView } from '../../shared/treasury'
import { adminRequest, ApiError } from '@/lib/api'
import { card } from './Shell'

const path = '/api/admin/treasury'
const field = 'mt-1 w-full min-w-0 rounded-xl border border-ink/15 bg-white px-3 py-3 text-sm'
const button = 'min-h-11 rounded-xl bg-ink px-5 py-2 font-semibold text-white disabled:opacity-40'
const messages: Record<string, string> = {
  'treasury.invalid': 'Confira o apelido e o formato da chave Pix.',
  'treasury.rejected': 'A BlindPay recusou o cadastro. Confira a chave e o titular.',
  'treasury.conflict': 'A preferência mudou em outra aba. Atualize antes de salvar.',
  'treasury.unknownAccount': 'Conta indisponível. Atualize a lista antes de escolher outra conta.',
}

export default function Treasury({ token, orders, refresh }: Omit<React.ComponentProps<typeof PixExit>, 'view'>) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<TreasuryView>()
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [reload, setReload] = useState(0)
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    if (!open) return
    let active = true
    adminRequest<TreasuryView>(token, path).then(data => {
      if (!active) return
      setView(data)
      setSelected(data.accountId ?? '')
    }).catch(() => { if (active) setMessage('Não foi possível carregar a tesouraria. Confira seu acesso.') })
    return () => { active = false }
  }, [open, reload, token])

  async function submit(form?: HTMLFormElement) {
    if (!view || busy) return
    setBusy(true)
    setMessage('')
    try {
      if (form) {
        await adminRequest(token, path + '/accounts', 'POST', Object.fromEntries(new FormData(form)))
        setAdding(false)
        setMessage('Conta cadastrada. Selecione a conta e salve a preferência.')
      } else {
        await adminRequest(token, path, 'POST', { revision: view.revision, accountId: selected || null })
        setMessage('Preferência salva. Nenhuma transferência foi iniciada.')
      }
      setView(undefined); setReload(n => n + 1)
    } catch (err) {
      setMessage((err instanceof ApiError && messages[err.code]) ||
        'Não foi possível confirmar a operação. Atualize a lista antes de tentar novamente.')
    } finally { setBusy(false) }
  }

  const missing = view?.accountId && !view.accounts.some(a => a.id === view.accountId)
  return <section className={card + ' p-5 text-sm text-ink'} lang="pt-BR">
    <button type="button" className="flex w-full items-center gap-3 text-left" aria-expanded={open} disabled={busy}
      onClick={() => { setView(undefined); setOpen(!open); setAdding(false); setMessage('') }}>
      <Landmark size={20} aria-hidden />
      <span className="flex-1 font-display text-lg font-semibold">Tesouraria</span>
      <span className="text-xs text-ink/60">Recebimento</span>
      <ChevronDown className={open ? 'rotate-180' : ''} size={18} aria-hidden />
    </button>
    {open && <div className="mt-4 space-y-4 border-t border-ink/10 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink/70">Conversão e transferências automáticas desativadas.</p>
        <button type="button" disabled={busy} className="font-semibold underline" onClick={() => {
          setMessage(''); setAdding(false); setView(undefined); setReload(n => n + 1)
        }}>Atualizar lista</button>
      </div>
      {message && <p className="rounded-xl bg-mist p-3" role="status">{message}</p>}
      {!view && !message && <p role="status">Consultando contas…</p>}
      {view?.state === 'unconfigured' && <p>Configure BLINDPAY_CUSTOMER_ID no servidor para consultar as contas Pix do cliente da BlindPay.</p>}
      {view && view.state !== 'unconfigured' && <>
        {view.token === 'USDB' && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">Ambiente de teste · USDB. Use apenas dados de teste.</p>}
        {view.state === 'offline' && <p role="alert">Consulta indisponível. Sua preferência foi preservada.</p>}
        {missing && view.state === 'ready' && <p role="alert">A conta salva não aparece na lista atual. Confira a conta na BlindPay.</p>}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="min-w-0 flex-1 font-medium">Preferência de recebimento
            <select className={field} value={selected} disabled={busy} onChange={e => setSelected(e.target.value)}>
              <option value="">Manter {view.token} na carteira</option>
              {missing && <option disabled value={view.accountId!}>Pix salvo · indisponível</option>}
              {view.accounts.map(a => <option key={a.id} value={a.id}>Pix em reais · {a.name} · ••••{a.suffix} ({a.id.slice(-5)})</option>)}
            </select>
          </label>
          <button type="button" className={button} disabled={busy || selected === (view.accountId ?? '') || adding}
            onClick={() => void submit()}>Salvar preferência</button>
        </div>
        {view.state === 'ready' && !view.accounts.length && <p>Nenhuma conta Pix encontrada.</p>}
        {view.canRegister && <button type="button" disabled={busy} className="font-semibold" onClick={() => {
          setAdding(!adding); setMessage('')
        }}>{adding ? 'Cancelar cadastro' : '+ Cadastrar conta Pix de teste'}</button>}
        {adding && view.canRegister && <form className="space-y-3 rounded-2xl bg-mist p-4" autoComplete="off"
          onSubmit={e => { e.preventDefault(); void submit(e.currentTarget) }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Apelido da conta<input name="name" className={field} required minLength={2} maxLength={48} placeholder="Conta principal" /></label>
            <label>Chave Pix de teste<input name="key" className={field} required maxLength={77} placeholder="E-mail, CPF, CNPJ, +55 ou chave aleatória" /></label>
          </div>
          <p>Use CPF e CNPJ apenas com números. O cadastro envia a chave à BlindPay. Evite dados pessoais no apelido.</p>
          <button className={button} disabled={busy} type="submit">{busy ? 'Cadastrando…' : 'Cadastrar na BlindPay'}</button>
        </form>}
        {view.token === 'USDB' && !adding && selected === (view.accountId ?? '') &&
          <PixExit token={token} orders={orders} refresh={refresh} view={view} />}
      </>}
    </div>}
  </section>
}
