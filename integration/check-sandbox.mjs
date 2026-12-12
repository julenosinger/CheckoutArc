// Public read-only preflight. Never accept credentials or authorize transactions here.
const url = new URL(process.argv[2])
if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
  throw new Error('Supply only the HTTPS origin of the sandbox Worker.')
}
async function read(path) {
  const res = await fetch(new URL(path, url), {
    headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000),
  })
  if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
    throw new Error(path + ' did not return JSON successfully. HTTP ' + res.status)
  }
  return res.json()
}
const [health, config] = await Promise.all([read('/api/health'), read('/api/config')])
const checks = {
  worker: health.ok === true,
  d1: health.store === 'd1',
  blindpay: health.provider === 'blindpay' && config.provider === 'blindpay',
  usdb: config.settlementToken === 'USDB',
  pix: config.enabledMethods?.includes('pix') === true,
}
for (const [name, ok] of Object.entries(checks)) console.log(ok ? 'OK' : 'FAIL', name)
if (!Object.values(checks).every(Boolean)) process.exitCode = 1
