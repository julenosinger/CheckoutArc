import { config } from '../config.js'
import type { AppConfig } from '../../shared/types.js'
import { json } from '../lib/http.js'
import { getProvider } from '../lib/payment-provider/index.js'
import { MockProvider } from '../lib/payment-provider/mock.js'

/** GET /api/config : the only server settings the browser may see. */
export function getConfig(): Response {
  const provider = getProvider()
  const body: AppConfig = {
    merchantName: config.merchantName,
    testMode: provider.testMode,
    provider: provider.name,
    settlementToken: config.settlement.token,
    enabledMethods: config.enabledMethods,
    devSessions: config.devSessions,
  }
  return json(body)
}

const COUNTRY_HEADERS = ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-appengine-country', 'x-country-code']

/**
 * GET /api/geo : country detection without calling a third-party geo service.
 * Cloudflare, Vercel, CloudFront and App Engine inject the visitor country as a header;
 * otherwise we fall back to the region in Accept-Language (pt-BR -> BR). The payer can always change it.
 */
export function getGeo(req: Request): Response {
  for (const h of COUNTRY_HEADERS) {
    const v = req.headers.get(h)?.trim().toUpperCase()
    if (v && /^[A-Z]{2}$/.test(v) && v !== 'XX' && v !== 'T1') return json({ country: v, source: 'ip' })
  }
  const lang = req.headers.get('accept-language') ?? ''
  const region = /[a-z]{2,3}-([A-Z]{2})/.exec(lang)?.[1]
  return json({ country: region ?? null, source: region ? 'language' : 'none' })
}

/** GET /api/mock/card/:id : stand-in for the hosted card page. Test provider only. */
export function mockCardPage(id: string): Response {
  const provider = getProvider()
  const ok = provider instanceof MockProvider && provider.knows(id)
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test payment</title>
<body style="font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f4ef;color:#13213c">
<main style="text-align:center;padding:24px"><h1 style="font-size:20px">${ok ? 'Test payment approved' : 'Unknown test payment'}</h1>
<p style="color:#5b6577">This is the local test provider. No money moved. You can close this tab.</p></main></body>`
  return new Response(html, { status: ok ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8' } })
}
