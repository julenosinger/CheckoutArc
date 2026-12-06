/** Tax-id and contact validators used by both the form (UX) and the server (authority). */

export const digitsOnly = (v: string): string => v.replace(/\D/g, '')

function allSame(d: string): boolean {
  return /^(\d)\1+$/.test(d)
}

export function isValidCpf(input: string): boolean {
  const d = digitsOnly(input)
  if (d.length !== 11 || allSame(d)) return false
  const calc = (len: number): number => {
    let sum = 0
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i)
    const rest = (sum * 10) % 11
    return rest === 10 ? 0 : rest
  }
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10])
}

export function isValidCnpj(input: string): boolean {
  const d = digitsOnly(input)
  if (d.length !== 14 || allSame(d)) return false
  const calc = (len: number): number => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    let sum = 0
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (weights[i] as number)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13])
}

export function formatCpf(input: string): string {
  const d = digitsOnly(input)
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`
}

export function formatCnpj(input: string): string {
  const d = digitsOnly(input)
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`
}

/** Brazilian tax id: CPF (11 digits) or CNPJ (14 digits). Returns the formatted id or null. */
export function normalizeBrTaxId(input: string): string | null {
  const d = digitsOnly(input)
  if (d.length === 11 && isValidCpf(d)) return formatCpf(d)
  if (d.length === 14 && isValidCnpj(d)) return formatCnpj(d)
  return null
}

/** Argentine CUIT/CUIL (11 digits, mod-11 check digit). */
export function isValidCuit(input: string): boolean {
  const d = digitsOnly(input)
  if (d.length !== 11) return false
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
  let sum = 0
  for (let i = 0; i < 10; i++) sum += Number(d[i]) * (weights[i] as number)
  const mod = 11 - (sum % 11)
  const check = mod === 11 ? 0 : mod === 10 ? 9 : mod
  return check === Number(d[10])
}

export function formatCuit(input: string): string {
  const d = digitsOnly(input)
  return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10, 11)}`
}

export function isValidEmail(input: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(input)
}

/** BlindPay PSE requires a Colombian mobile in E.164: +573XXXXXXXXX. */
export function normalizeCoPhone(input: string): string | null {
  const d = digitsOnly(input)
  const local = d.startsWith('57') && d.length === 12 ? d.slice(2) : d
  return /^3\d{9}$/.test(local) ? `+57${local}` : null
}
