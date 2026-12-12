// Run the packaged Worker against workerd/D1. No remote calls or real credentials.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { Miniflare, convertV4MiniflareOptions, Response } from 'miniflare'

const settings = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))
const secret = Buffer.from('integration-only')
const bindings = {
  NODE_ENV: 'production', SETTLEMENT_TOKEN: 'USDB', PAYMENT_PROVIDER: 'blindpay',
  BLINDPAY_API_URL: 'https://provider.invalid', BLINDPAY_API_KEY: 'fixture',
  BLINDPAY_BLOCKCHAIN_WALLET_ID: 'bw_local', BLINDPAY_INSTANCE_ID: 'in_local',
  BLINDPAY_WEBHOOK_SECRET: 'whsec_' + secret.toString('base64'),
  BLINDPAY_ARC_TESTNET_SPENDER: '0x' + '1'.repeat(40),
  ADMIN_TOKEN: 'test_admin', BLINDPAY_CUSTOMER_ID: 're_local',
  MERCHANT_API_KEY: 'local', MERCHANT_WEBHOOK_URL: 'https://merchant.invalid/events',
  MERCHANT_WEBHOOK_SECRET: 'local-signing',
}
let accountOffline = false
const keys = []
const accounts = [{ id: 'ba_wrong', type: 'ach' }, { id: 'ba_foreign', type: 'pix', customer_id: 're_foreign' }]
const wallet = '0x' + '2'.repeat(40)
const arcToken = '0x83cd7e0a1e8ae37ec75842544d77e190f386b73a'
const arcAmount = 50000000000000000000n
let allowance = 0n
let outgoing = 'processing'
let responseLost = false
let quotation = 0
const sent = []
const calls = []
let paymentStatus = 'processing'
let amount = 5000
let quoteAmount = 5000
const hmac = (key, message, format) => createHmac('sha256', key).update(message).digest(format)
async function outboundService(req) {
  const url = new URL(req.url)
  if (url.origin === 'https://rpc.testnet.arc.io') {
    const rpc = await req.json()
    assert.equal(rpc.method, 'eth_call')
    assert.equal(rpc.params[0].to, arcToken)
    assert.equal(rpc.params[0].data, '0xdd62ed3e' + wallet.slice(2).padStart(64, '0') + bindings.BLINDPAY_ARC_TESTNET_SPENDER.slice(2).padStart(64, '0'))
    return Response.json({ result: '0x' + allowance.toString(16).padStart(64, '0') })
  }
  if (url.href === bindings.MERCHANT_WEBHOOK_URL) {
    const raw = await req.text()
    const signature = req.headers.get('x-checkout-signature')
    const ts = signature.split(',')[0].slice(2)
    const expected = hmac(bindings.MERCHANT_WEBHOOK_SECRET, ts + '.' + raw, 'hex')
    sent.push({ valid: signature === 't=' + ts + ',v1=' + expected, ...JSON.parse(raw) })
    return new Response('ok')
  }
  assert.equal(url.origin, bindings.BLINDPAY_API_URL)
  assert.equal(req.headers.get('authorization'), 'Bearer fixture')
  const route = req.method + ' ' + url.pathname.replace('/v1/instances/in_local/', '')
  const body = req.method === 'POST' ? await req.json() : null
  calls.push({ route, body, key: req.headers.get('idempotency-key') })
  switch (route) {
    case 'GET customers/re_local/blockchain-wallets/bw_local':
      return Response.json({ id: 'bw_local', customer_id: 're_local', network: 'arc_testnet', address: wallet })
    case 'POST quotes':
      assert.deepEqual(body, { bank_account_id: 'ba_local', network: 'arc_testnet', token: 'USDB',
        request_amount: 5000, currency_type: 'sender', cover_fees: false })
      return Response.json({ id: 'qu_' + ++quotation, expires_at: Date.now() + 300000, sender_amount: 5000,
        receiver_amount: 27451, commercial_quotation: 560, blindpay_quotation: 554.5, flat_fee: 40,
        contract: { network: { chainId: 5042002 }, address: arcToken, functionName: 'approve',
          amount: arcAmount.toString(), blindpayContractAddress: bindings.BLINDPAY_ARC_TESTNET_SPENDER } })
    case 'POST payouts/evm':
      assert.deepEqual(body, { quote_id: 'qu_' + quotation, sender_wallet_address: wallet })
      assert.equal(req.headers.get('idempotency-key'), 'pix-qu_' + quotation)
      if (responseLost) return new Response('unavailable', { status: 503 })
      return Response.json({ id: 'po_1', status: 'processing', bank_account_id: 'ba_local' })
    case 'GET payouts/po_1':
    case 'GET payouts/po_other':
      return Response.json({ id: route.endsWith('other') ? 'po_other' : 'po_1', status: outgoing,
        quote_id: route.endsWith('other') ? 'qu_other' : 'qu_' + quotation, customer_id: 're_local',
        instance_id: 'in_local', network: 'arc_testnet', token: 'USDB', type: 'pix', currency: 'BRL',
        sender_wallet_address: wallet, sender_amount: 5000, receiver_amount: 27451 })
    case 'GET customers/re_local/bank-accounts':
      return accountOffline ? new Response('offline', { status: 503 }) : Response.json(accounts)
    case 'POST customers/re_local/bank-accounts':
      assert.deepEqual(body, { name: 'Principal', type: 'pix', pix_key: 'test@example.com' })
      keys.push(req.headers.get('idempotency-key'))
      if (keys.length === 1) accounts.push({ ...body, id: 'ba_local', customer_id: 're_local' })
      return Response.json({ id: 'ba_local' })
    case 'POST payin-quotes/fx': return Response.json({ result_amount: 25000, blindpay_quotation: 500 })
    case 'POST payin-quotes': return Response.json({
      id: 'qu_test', receiver_amount: quoteAmount, sender_amount: 25123,
      blindpay_quotation: 500, expires_at: Date.now() + 300000,
    })
    case 'POST payins/evm':
    case 'GET payins/pi_test':
      if (paymentStatus === 'offline') return new Response('offline', { status: 503 })
      return Response.json({
        id: 'pi_test', address: wallet, instance_id: 'in_local', customer_id: 're_local',
        token: 'USDB', network: 'arc_testnet', status: paymentStatus, payment_method: 'pix', receiver_amount: amount,
        pix_code: 'PIX-TEST-ONLY', tracking_complete: { transaction_hash: '0xtest' },
      })
    default: throw new Error('Unexpected request: ' + route)
  }
}

const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: readFileSync(process.argv[2], 'utf8'),
  compatibilityDate: settings.compatibility_date, compatibilityFlags: settings.compatibility_flags,
  bindings, d1Databases: ['DB'], outboundService,
}))
async function api(path, body, expected = 200, headers = {}) {
  const res = await mf.dispatchFetch('https://checkout.invalid/api/' + path, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  })
  const raw = await res.text()
  assert.equal(res.status, expected, path + ' ' + raw.slice(0, 300))
  return JSON.parse(raw)
}
function webhook(id, expected = 200, valid = true, type = 'payin.complete', status = 'completed') {
  const event = { webhook_event: type, id: type.startsWith('payout.') ? 'po_1' : 'pi_test', status }
  const ts = String(Math.floor(Date.now() / 1000))
  const signature = hmac(secret, [id, ts, JSON.stringify(event)].join('.'), 'base64')
  return api('webhook', event, expected, {
    'svix-id': id, 'svix-timestamp': ts, 'svix-signature': 'v1,' + (valid ? signature : 'invalid'),
  })
}
async function waitForNotice(count) {
  for (let i = 0; i < 100 && sent.length < count; i++) await delay(20)
  assert.equal(sent.length, count)
  assert.ok(sent.every(s => s.valid))
}
try {
  const db = await mf.getD1Database('DB')
  for (const sql of readFileSync('migrations/0001_init.sql', 'utf8').split(';')) {
    if (sql.trim()) await db.prepare(sql).run()
  }
  assert.deepEqual(await api('health'), { ok: true, provider: 'blindpay', store: 'd1' })
  const order = { reference: 'sale-1', amount_cents: 5000 }
  await api('sessions', order, 401)
  const create = () => api('sessions', order, 201, { authorization: 'Bearer local' })
  const sessions = await Promise.all(Array.from({ length: 8 }, create))
  assert.equal(new Set(sessions.map(s => s.id)).size, 1)
  const session_id = sessions[0].id
  const path = 'orders/' + session_id
  const estimate = await api(path + '/estimate?method=pix')
  assert.equal(estimate.senderAmount, 25000)
  const quote = { session_id, method: 'pix', country: 'BR',
    payer: { fullName: 'Test Buyer', email: 'test@example.com', taxId: '12345678909' } }
  const quoted = await api('quote', quote)
  assert.equal(quoted.quote.senderAmount, 25123)
  assert.equal(quoted.quote.senderCurrency, 'BRL')
  assert.equal(quoted.testMode, true)
  assert.deepEqual(calls[1].body, {
    blockchain_wallet_id: 'bw_local', currency_type: 'receiver', cover_fees: true,
    request_amount: 5000, payment_method: 'pix', token: 'USDB',
    payer_rules: { pix_allowed_tax_ids: ['123.456.789-09'] },
  })
  const pay = () => api('create-payment', { session_id, quote_id: quoted.quote.id })
  assert.equal((await pay()).instructions.code, 'PIX-TEST-ONLY')
  await pay()
  assert.equal(calls.filter(c => c.route === 'POST payins/evm').length, 1)
  assert.equal(calls[2].key, session_id + ':qu_test')
  assert.deepEqual(calls[2].body, { payin_quote_id: 'qu_test' })
  await webhook('msg_1', 401, false)
  await webhook('msg_1', 503)
  paymentStatus = 'offline'
  await webhook('msg_1', 503)
  paymentStatus = 'completed'
  amount = 4999
  await webhook('msg_1', 503)
  assert.equal((await db.prepare('SELECT status FROM orders').first()).status, 'processing')
  amount = 5000
  await webhook('msg_1')
  await waitForNotice(1)
  assert.equal(sent[0].type, 'checkout.session.completed')
  assert.equal(sent[0].data.amount_cents, 5000)
  assert.equal((await api(path)).status, 'paid')
  paymentStatus = 'offline'
  await webhook('msg_1')
  const exitPath = 'admin/orders/' + session_id + '/pix/'
  const auth = { authorization: 'Bearer test_admin' }
  await api(exitPath + 'quote', {}, 401)
  const pref = { revision: 1, accountId: 'ba_local' }
  accounts.push({ id: 'ba_local', type: 'pix', customer_id: 're_local', pix_key: 'test@example.com' })
  await api('admin/treasury', { revision: 0, accountId: 'ba_local' }, 200, auth)
  const exit = (kind, body, status = 200) => api(exitPath + kind, body, status, auth)
  paymentStatus = 'completed'
  await exit('quote', { ...pref, accountId: 'ba_foreign' }, 409)
  const firstQuote = await exit('quote', pref)
  assert.equal(firstQuote.receiver, 27451)
  assert.equal(firstQuote.contract.status, 'validated')
  assert.equal(firstQuote.contract.spender, bindings.BLINDPAY_ARC_TESTNET_SPENDER)
  assert.equal(firstQuote.contract.token, arcToken)
  assert.equal(firstQuote.contract.chainId, 5042002)
  assert.equal(firstQuote.contract.amount, arcAmount.toString())
  assert.equal(firstQuote.contract.functionName, 'approve')
  const secondQuote = await exit('quote', pref)
  const confirm = { ...pref, confirm: true, quoteId: secondQuote.quoteId }
  await exit('confirm', { ...confirm, quoteId: firstQuote.quoteId }, 409)
  await exit('confirm', { ...confirm, confirm: false }, 409)
  await exit('confirm', confirm, 409)
  assert.ok(!calls.some(c => c.route === 'POST payouts/evm'))
  allowance = arcAmount
  if (process.env.TEST_LOST_RESPONSE) {
    responseLost = true
    await exit('confirm', confirm, 503)
    await exit('confirm', confirm, 409)
    await exit('quote', pref, 409)
    await exit('sync', { id: 'po_other' }, 502)
    // The signed event below must recover the missing payout ID.
  } else {
    const attempts = await Promise.all([1, 2].map(() => mf.dispatchFetch('https://checkout.invalid/api/' + exitPath + 'confirm',
      { method: 'POST', headers: auth, body: JSON.stringify(confirm) })))
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409])
    for (const r of attempts) await r.text()
  }
  assert.equal(calls.filter(c => c.route === 'POST payouts/evm').length, 1)
  assert.ok(!('pixPayout' in await api(path)))
  const readExit = async () => (await api('admin/orders', null, 200, auth)).orders.find(o => o.id === session_id).pixPayout
  await webhook('out1', 401, false, 'payout.new')
  await webhook('out1', 200, true, 'payout.new')
  assert.equal((await readExit()).id, 'po_1')
  assert.equal((await readExit()).status, 'processing')
  await webhook('out3', 503, true, 'payout.complete')
  outgoing = 'on_hold'
  await webhook('out2', 200, true, 'payout.update')
  assert.equal((await readExit()).status, 'on_hold')
  outgoing = process.env.TEST_LOST_RESPONSE ? 'failed' : 'completed'
  await Promise.all([1,2].map(() => webhook('out3', 200, true, 'payout.complete')))
  const terminal = outgoing
  outgoing = 'processing'
  await webhook('out4', 200, true, 'payout.update')
  assert.equal((await readExit()).status, terminal)
  await webhook('out5', 503, true, 'payout.update', 'refunded')
  outgoing = 'refunded'
  await webhook('out3', 200, true, 'payout.complete')
  assert.equal((await readExit()).status, terminal)
  await webhook('out5', 200, true, 'payout.update', 'refunded')
  const result = await exit('sync', {})
  assert.deepEqual(result.history.map(h => h.status), ['quoted','submitting','processing','on_hold',terminal,'refunded'])
  assert.equal(result.receiver, 27451)
  assert.equal(result.flat, 40)
  assert.ok(!('pixPayout' in await api(path)))
  assert.equal((await api(path)).status, 'paid')
  assert.equal(sent.length, 1)
  await api('admin/treasury', { revision: 1, accountId: null }, 200, auth)
  accounts.pop()
  paymentStatus = 'refunded'
  await webhook('msg_2')
  await waitForNotice(2)
  assert.equal(sent[1].type, 'checkout.session.refunded')
  assert.equal((await api(path)).status, 'refunded')
  assert.equal((await db.prepare('SELECT count(*) n FROM webhook_events').first()).n, 7)
  const row = await db.prepare('SELECT data FROM orders').first()
  assert.ok(!row.data.includes('123.456.789-09'))
  const second = await api('sessions', { ...order, reference: 'sale-2' }, 201, { authorization: 'Bearer local' })
  quoteAmount = 4999
  await api('quote', { ...quote, session_id: second.id }, 502)
  const pathAdmin = 'admin/treasury'
  const admin = { authorization: 'Bearer test_admin' }
  const read = () => api(pathAdmin, undefined, 200, admin)
  const save = (revision, accountId, status = 200) => api(pathAdmin, { revision, accountId }, status, admin)
  await api(pathAdmin, undefined, 401)
  await api(pathAdmin, {}, 401)
  await api(pathAdmin + '/accounts', {}, 401)
  assert.equal((await read()).state, 'ready')
  assert.deepEqual((await read()).accounts, [])
  await save(0, 'ba_wrong', 409)
  await save(0, 'ba_foreign', 409)
  await api(pathAdmin + '/accounts', { name: 'Principal', key: 'bad' }, 400, admin)
  for (let i = 0; i < 2; i++) {
    await api(pathAdmin + '/accounts', { name: 'Principal', key: 'test@example.com' }, 201, admin)
  }
  assert.ok(keys[0] && keys[0] === keys[1])
  const view = await read()
  assert.equal(view.accountId, null)
  assert.equal(view.accounts.length, 1)
  assert.ok(!JSON.stringify(view).includes('test@example.com'))
  await save(2, 'ba_local')
  assert.equal((await read()).accountId, 'ba_local')
  await save(0, null, 409)
  await save(3, 'ba_local')
  await save(1, null, 409)
  accountOffline = true
  assert.equal((await read()).state, 'offline')
  await save(4, 'ba_local', 503)
  assert.equal((await read()).accountId, 'ba_local')
  await save(4, null)
  assert.equal((await read()).accountId, null)
  assert.equal((await api(path)).status, 'refunded')
  assert.equal(sent.length, 2)
  await exit('quote', pref, 409)
  assert.equal(calls.filter(c => c.route === 'POST payouts/evm').length, 1)
  console.log('PASS payout: quote, authorization, duplicate protection and reconciliation')
  console.log('PASS treasury: admin, scoped Pix, masking, stale changes and provider outage')
  console.log('PASS Worker + local D1 + simulated BlindPay HTTP + signed merchant notifications')
} finally {
  await mf.dispose()
}
