import { createHash, createHmac } from 'node:crypto'
import type { TreasuryView } from '../../shared/treasury.js'
import { isValidCnpj, isValidCpf, isValidEmail } from '../../shared/validators.js'
import { config } from '../config.js'
import { AppError } from '../lib/errors.js'
import { asString, json, readJson } from '../lib/http.js'
import { getStore } from '../lib/store/index.js'
import { guard } from './admin.js'

export function validPix(key: string) {
  if (key.length > 77) return false
  if (/^\d{11}$/.test(key)) return isValidCpf(key)
  if (/^\d{14}$/.test(key)) return isValidCnpj(key)
  return isValidEmail(key) || /^\+55[1-9]\d9\d{8}$/.test(key) ||
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(key)
}

type Account = { id?: unknown; type?: unknown; name?: unknown; pix_key?: unknown; customer_id?: unknown }
const unavailable = () => new AppError(503, 'treasury.unavailable')
const accountId = /^ba_[A-Za-z0-9_-]+$/

async function bankAccounts(customer: string, data?: { name: string; pix_key: string }) {
  const bp = config.blindpay
  const headers: Record<string, string> = { Authorization: 'Bearer ' + bp.apiKey, 'Content-Type': 'application/json' }
  if (data) {
    headers['Idempotency-Key'] = createHmac('sha256', bp.apiKey).update(JSON.stringify([customer, data])).digest('hex')
  }
  try {
    const res = await fetch(bp.apiUrl + '/v1/instances/' + encodeURIComponent(bp.instanceId) + '/customers/' + customer + '/bank-accounts', {
      method: data ? 'POST' : 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(10000),
      body: data && JSON.stringify({ type: 'pix', ...data }),
    })
    if (data && [400, 422].includes(res.status)) throw new AppError(422, 'treasury.rejected')
    if (!res.ok) throw unavailable()
    return await res.json() as Account[] | { data?: Account[]; items?: Account[]; id?: string }
  } catch (err) {
    // Never log a provider response, Pix key or authorization header.
    if (err instanceof AppError) throw err
    throw unavailable()
  }
}

export async function listPixAccounts(customer: string): Promise<TreasuryView['accounts']> {
  const result = await bankAccounts(customer)
  const rows = Array.isArray(result) ? result : result?.data ?? result?.items
  if (!Array.isArray(rows)) throw unavailable()
  return rows.flatMap(row => {
    if (row?.type !== 'pix' || typeof row.id !== 'string' || !accountId.test(row.id) ||
      (row.customer_id !== undefined && row.customer_id !== customer)) return []
    const key = asString(row.pix_key) ?? ''
    const name = asString(row.name)?.trim() || 'Conta Pix'
    return [{ id: row.id, name: key && name.includes(key) ? 'Conta Pix' : name.slice(0, 48),
      suffix: key.length > 4 ? key.slice(-4) : '' }]
  })
}

export function treasuryScope() {
  const { customerId, instanceId, walletId } = config.blindpay
  const token = config.settlement.token
  return createHash('sha256').update(JSON.stringify([instanceId, customerId, walletId, token])).digest('hex')
}

export async function treasury(req: Request, register = false) {
  guard(req)
  const { customerId, instanceId, walletId } = config.blindpay
  const token = config.settlement.token
  const ready = config.provider === 'blindpay' && Boolean(instanceId && walletId) && /^re_[A-Za-z0-9_-]+$/.test(customerId)
  const canRegister = ready && token === 'USDB'
  const empty = { revision: 0, accountId: null }
  if (!ready) {
    if (req.method !== 'GET') throw new AppError(409, 'treasury.unconfigured')
    return json({ ...empty, token, accounts: [], state: 'unconfigured', canRegister } satisfies TreasuryView)
  }
  const scope = treasuryScope()
  const store = getStore()
  if (req.method === 'GET') {
    const choice = await store.getPreference(scope) ?? empty
    const accounts = await listPixAccounts(customerId).catch(() => null)
    return json({ ...choice, token, accounts: accounts ?? [], canRegister: canRegister && !!accounts,
      state: accounts ? 'ready' : 'offline' } satisfies TreasuryView)
  }
  const body = await readJson(req, 2048)
  if (register) {
    if (!canRegister) throw new AppError(403, 'treasury.sandboxOnly')
    const name = asString(body.name)?.trim() ?? ''
    const key = asString(body.key)?.trim() ?? ''
    if (!validPix(key) || name.length < 2 || name.length > 48 || name.includes(key) || /[\x00-\x1f]/.test(name)) {
      throw new AppError(400, 'treasury.invalid')
    }
    const result = await bankAccounts(customerId, { name, pix_key: key })
    if (Array.isArray(result) || typeof result?.id !== 'string' || !accountId.test(result.id)) throw unavailable()
    return json({ id: result.id }, 201)
  }
  const { revision, accountId: id } = body
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
    !(id === null || (typeof id === 'string' && accountId.test(id)))) throw new AppError(400, 'treasury.invalid')
  if (id !== null && !(await listPixAccounts(customerId)).some(a => a.id === id)) throw new AppError(409, 'treasury.unknownAccount')
  if (!await store.savePreference(scope, { revision, accountId: id })) throw new AppError(409, 'treasury.conflict')
  return json({ revision: revision + 1, accountId: id })
}
