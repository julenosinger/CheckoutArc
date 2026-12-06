/**
 * Structured JSON logs, one line per event. Never pass secrets, tax ids, card data
 * or full request bodies: log ids, statuses and amounts only.
 */
type Fields = Record<string, string | number | boolean | null | undefined>

export function log(event: string, fields: Fields = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...fields, event }))
}

export function logError(event: string, err: unknown, fields: Fields = {}): void {
  console.error(JSON.stringify({ ts: new Date().toISOString(), ...fields, event, error: err instanceof Error ? err.message : String(err) }))
}
