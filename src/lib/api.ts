import type { AppConfig, PayerInput, PaymentMethod, PublicOrder } from '../../shared/types'

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code)
    this.name = 'ApiError'
  }
}

interface ErrorBody {
  error?: { code?: string }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })
  } catch {
    throw new ApiError('network', 0)
  }
  const body = (await res.json().catch(() => ({}))) as T & ErrorBody
  if (!res.ok) throw new ApiError(body.error?.code ?? 'server.error', res.status)
  return body
}

export const api = {
  config: () => request<AppConfig>('/api/config'),
  geo: () => request<{ country: string | null; source: string }>('/api/geo'),
  order: (id: string) => request<PublicOrder>(`/api/orders/${encodeURIComponent(id)}`),
  estimate: (sessionId: string, method: PaymentMethod) =>
    request<{ senderAmount: number; senderCurrency: string; rate: number | null }>(`/api/orders/${encodeURIComponent(sessionId)}/estimate?method=${method}`),
  quote: (sessionId: string, country: string, method: PaymentMethod, payer: PayerInput) =>
    request<PublicOrder>('/api/quote', { method: 'POST', body: JSON.stringify({ session_id: sessionId, country, method, payer }) }),
  createPayment: (sessionId: string, quoteId: string) =>
    request<PublicOrder>('/api/create-payment', { method: 'POST', body: JSON.stringify({ session_id: sessionId, quote_id: quoteId }) }),
  devSession: (amountCents: number, reference: string, description: string) =>
    request<{ id: string; checkout_url: string }>('/api/dev/session', { method: 'POST', body: JSON.stringify({ amount_cents: amountCents, reference, description }) }),
}

export function adminRequest<T>(token: string, path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
  return request<T>(path, { method, body: JSON.stringify(body), headers: { authorization: `Bearer ${token}` } })
}
