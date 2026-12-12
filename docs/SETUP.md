# Checkout setup guide

Separate checkout for estockmerge.com. The payer pays with a local method; the merchant is settled in stablecoins
(USDC by default) in their own wallet. Provider: **BlindPay** (fiat in, stablecoin out).

## Why BlindPay, and what it covers

dLocal's "Stablecoin Full" has no public self-serve API documentation, so it could not be integrated and tested here.
BlindPay is fully documented and covers the LATAM rails you asked for. The provider sits behind one interface
(`server/lib/payment-provider/`), so dLocal can be added as a second file later.

| Country | Methods in this checkout | Notes |
| --- | --- | --- |
| Brazil | Pix, TED, card | **Boleto is not offered by BlindPay payins**, so it is not available. TED needs the `ted_payin` feature on your BlindPay account (off by default). |
| Mexico | SPEI, card | |
| Argentina | Bank transfer (CBU/CVU), card | Payer must send from an account with the CUIT/CUIL entered. |
| Colombia | PSE, card | |
| United States | ACH, RTP, wire, card | Memo code is required for matching. |
| Other countries | Card | Subject to your BlindPay card setup. |

Card payments are billed in USD and completed on BlindPay's **hosted card page** (the payer is sent there, card data never
touches this site). This is the PCI-safe path BlindPay documents; there is no embedded card form.

Settlement networks: any EVM network BlindPay supports for your instance (Base, Polygon, Ethereum, Arbitrum, ...),
including the **Arc** network — `arc` on mainnet, `arc_testnet` on a development instance.
The payin endpoint used here is the EVM one, so **Solana is not wired**.
Settlement token: `SETTLEMENT_TOKEN` (`USDC`, `USDT`; `USDB` on a development instance). EURC is not offered by BlindPay payins.

The settlement network is chosen once, when the wallet is registered (step 4 below), and is carried by the
`BLINDPAY_BLOCKCHAIN_WALLET_ID`. Payment creation, quotes and webhooks use only that wallet id, so settling on
Arc is just a wallet registration — nothing else in the checkout changes.

## Checkout page

One page, two columns on desktop (stacked on mobile): order summary, country (with flag), payment methods, the selected
method's area, customer data, and a footer with the total in local currency and in the settlement token plus the main button.

- Brazil is selected by default with Pix. A country detected from the visitor's IP replaces it; changing the country updates the methods.
- The local amount shows right away as an estimate (BlindPay's FX preview, cached for a minute) and becomes the confirmed amount once the customer data is valid and the quote is created. Pix, card and the other rails are created only when the payer clicks the pay button.
- **Boleto** shows as "soon" with its panel and a disabled button; no provider here offers it yet.
- **Card**: with BlindPay the payer is sent to the provider's hosted page, so the card number never touches this site. The card form (number, expiry, CVV, name) is only shown on the local test provider as a simulation and its data never leaves the browser.
- **Pix timer**: the countdown shown before paying is the validity of the price quote. BlindPay does not expose an expiry for the Pix code itself.
- Product name: send `description` when creating the session (see examples/create-checkout-session.ts).

## 1. Run locally with the test provider

```bash
bun install
cp .env.example .env     # optional: with no BlindPay keys the local test provider runs
bun run dev              # API on :3001, web on :5173
```

Open `/`: in development it opens a demo order ("Estock Merge License - 1 year", 45.50 USDC) in the checkout, with no setup form. In production `/` without a session shows "checkout not found"; real orders come from `POST /api/sessions`. The test provider moves no money, completes payments by
itself after a few seconds through a real signed webhook, and mirrors BlindPay's dev behavior (US$666.00 ends failed,
US$777.00 ends refunded). Production simulations require an explicit `PAYMENT_PROVIDER=mock`.

## 2. Connect BlindPay (development instance first)

1. Create an account and a **development instance** at https://app.blindpay.com, then create an API key.
2. In `.env`: `BLINDPAY_API_KEY`, `BLINDPAY_INSTANCE_ID`, `SETTLEMENT_TOKEN=USDB`.
3. In the dashboard, onboard the merchant as a business customer (terms of service, then KYB; auto-approved on a dev
   instance). Note the customer id (`re_...`).
4. Register the settlement wallet (double-check the address; funds sent to a wrong address cannot be recovered):
   ```bash
   # Development instance, on Arc testnet:
   bun run setup:blindpay -- wallet --customer re_xxx --network arc_testnet --address 0xYourWallet --yes
   # Production, on Arc mainnet:
   bun run setup:blindpay -- wallet --customer re_xxx --network arc --address 0xYourWallet --yes
   # (any EVM network BlindPay supports works the same, e.g. base, base_sepolia, polygon)
   ```
   Put the printed id in `BLINDPAY_BLOCKCHAIN_WALLET_ID`.
5. Expose the API on a public https URL (deploy, or a tunnel while testing) and register the webhook:
   ```bash
   bun run setup:blindpay -- webhook --url https://checkout.estockmerge.com/api/webhook
   ```
   The signing secret is appended to `.env` as `BLINDPAY_WEBHOOK_SECRET` and never printed.
6. Set `MERCHANT_API_KEY`, `ADMIN_TOKEN`, `DATABASE_URL`, `CHECKOUT_PUBLIC_URL`, restart, and pay one order per method.

## Deploy on Vercel

**For an isolated demo, set `PAYMENT_PROVIDER=mock`.** Production rejects missing or partial BlindPay credentials by default. In demo mode, `/` opens a sample order and the full flow runs with the test provider (a test-mode banner is shown, no money moves, the PIX code is a clearly fake one). For a reliable demo add `DATABASE_URL` (a free Neon or Supabase database), because without it orders live in the memory of one serverless instance and can be lost between requests.

The repo is ready as is: Vercel builds the Vite app as static files and serves every `/api/*` route from one function
(`api/[...path].ts`, same code as the local server). `vercel.json` already sets the SPA fallback, security headers,
a 60 s function limit and a daily cron.

1. Create a PostgreSQL database (Supabase or Neon) and copy its **pooled** connection string. Orders cannot live in memory on Vercel.
2. Import the repository in Vercel (framework: Vite, no overrides needed).
3. Add these environment variables (Production, and Preview if you want previews to work), never with a `VITE_` prefix:
   `DATABASE_URL`, `MERCHANT_API_KEY`, `ADMIN_TOKEN`, `CRON_SECRET`, `CHECKOUT_PUBLIC_URL` (your final https URL),
   `ALLOWED_REDIRECT_HOSTS`, `SETTLEMENT_TOKEN`, `BLINDPAY_API_KEY`, `BLINDPAY_INSTANCE_ID`, `BLINDPAY_BLOCKCHAIN_WALLET_ID`,
   `BLINDPAY_WEBHOOK_SECRET`, and `MERCHANT_WEBHOOK_URL` / `MERCHANT_WEBHOOK_SECRET` for results sent to the main app.
4. Deploy, then register the webhook against the real URL:
   `bun run setup:blindpay -- webhook --url https://<your-domain>/api/webhook` and put the printed secret in `BLINDPAY_WEBHOOK_SECRET`
   (redeploy after changing variables).
5. Add the custom domain (for example `checkout.estockmerge.com`) and point `CHECKOUT_PUBLIC_URL` at it.
6. Check `https://<your-domain>/api/health`: it must answer `{"provider":"blindpay","store":"postgres"}`.

Good to know:
- Once BlindPay is configured (the three `BLINDPAY_*` ids), the app switches to real payments and refuses to run without a database, a merchant key and the webhook secret (the function answers 500 and logs what is missing).
- With real BlindPay credentials, `/` without a `session` shows "checkout not found": real checkouts come from `POST /api/sessions`. To keep a sample order at `/` on a deployment that uses a BlindPay **development** instance, set `ENABLE_DEV_SESSIONS=true` and `SETTLEMENT_TOKEN=USDB` (never with live credentials).
- If the page shows a server error instead, the function is missing variables: open `/api/health` and the function logs in Vercel.
- Merchant notifications run after the response with `waitUntil` and retry for about 40 s; if the main app was down longer, use "resend" in `/admin`.
- Abandoned sessions are expired by the cron in `vercel.json`. Hobby plans allow one run per day; sessions also expire when a payer opens them.
- Rate limiting is per function instance. For strict limits put Vercel's firewall rate limiting in front of `/api/quote` and `/api/create-payment`.
- Card payments, Pix and every other rail behave exactly as locally; the payer's country comes from Vercel's `x-vercel-ip-country` header.

## 3. Call the checkout from the main app

Server side only (see `examples/create-checkout-session.ts`):

```bash
curl -X POST https://checkout.estockmerge.com/api/sessions \
  -H "Authorization: Bearer $MERCHANT_API_KEY" -H "Content-Type: application/json" \
  -d '{"amount_cents":2500,"reference":"ORD-1001","success_url":"https://estockmerge.com/orders/ORD-1001/thanks","cancel_url":"https://estockmerge.com/orders/ORD-1001"}'
# -> { "id": "cs_...", "checkout_url": "https://checkout.estockmerge.com/checkout?session=cs_...", ... }
```

Redirect the customer to `checkout_url`. The amount lives on the server, so it cannot be edited in the URL.
Do not mark an order paid because the customer came back to `success_url`: wait for the signed notification.

To receive it, set `MERCHANT_WEBHOOK_URL` and `MERCHANT_WEBHOOK_SECRET` on the checkout and verify the
`X-Checkout-Signature` header in the main app (`examples/verify-checkout-webhook.ts`). Events:
`checkout.session.completed`, `.payment_failed`, `.refunded`, `.expired`. Delivery is retried and logged; `/admin` can resend it.

Subdomain deploy: use Vercel (above), or self-host with `bun run build` then `bun run start`, which serves API and UI.
Behind Vercel or Cloudflare the payer's country is read from the platform's geo header; otherwise the browser language
region is used, and the payer can always pick the country manually.

## 4. Reconciliation and logs

- `/admin` (needs `ADMIN_TOKEN`): orders, payer/merchant amounts, payment ids, provider webhook log, manual "sync with provider", "resend merchant notification".
- Server logs are JSON lines with ids and statuses only (no tax ids, no payloads).
- If a webhook is missed, the payer's status page and `/admin` re-read the payment from BlindPay.

## 5. Refunds

BlindPay refunds a payin automatically when the transfer cannot be completed; the order moves to `refunded` and the main app is notified.
A refund of an order that is already `paid` means the stablecoins are in the merchant wallet, so it is a merchant-side action
(return the payer's money by your own process) and is not automated here.

## Going live

Test the full flow on the development instance before switching `BLINDPAY_*` to production credentials, `SETTLEMENT_TOKEN=USDC`
and a mainnet wallet network. Production settles real funds irreversibly: have the integration reviewed independently and
double-check the wallet address and network first. The server refuses to start in production without a database,
a merchant key, BlindPay credentials and the webhook secret.

## Layout

```
server/app.ts                          request handler shared by every runtime (routes)
server/index.ts                        local / self-hosted Bun server (static files, sweeper)
api/[...path].ts                       Vercel function entry
vercel.json                            Vercel config (SPA fallback, headers, cron)
server/api/                            sessions, checkout (quote, order), create-payment, webhook, admin
server/lib/payment-provider/           provider interface, BlindPay, local test provider, webhook signature check
server/lib/store/                      PostgreSQL store and in-memory store
server/lib/orders.ts                   order rules and status changes
server/lib/notify.ts                   signed notification to the main app
shared/                                countries/methods, validators, types used by server and UI
src/pages, src/components              checkout UI, admin page
scripts/blindpay-setup.ts              wallet and webhook registration
examples/                              code for the main app
```

## Next steps

- Add dLocal as a second provider and choose per country.
- Shared rate limiting (Redis) if you run several instances.
- Reconciliation job that lists provider payins and flags drift.
- Add more settlement tokens as the provider supports them.


## Payment recovery

- Use a separate database and merchant callback destination for each environment. Set `MERCHANT_WEBHOOK_SECRET` whenever `MERCHANT_WEBHOOK_URL` is configured.
- An open or processing reference returns the existing order. A different amount or a paid reference returns HTTP 409. Historical duplicates are preserved for review.
- After an uncertain payin response, the order retains its quote. After 30 seconds the same session and still-valid quote can retry with the original idempotency key. If the quote has expired, reconcile against BlindPay before taking further action. Do not issue a new reference as a workaround.
- If a webhook cannot be verified against the payment API, the server returns 503 for redelivery. A confirmed refund can follow payment. Preserve the original paid timestamp and handle `checkout.session.refunded` idempotently.

## Cloudflare and BlindPay integration checks

Run `bun install --frozen-lockfile`, `bun run test`, `bun run check` and `bun run test:worker` from the repository root with Bun and Node 24 installed. The last command packages the Worker using Wrangler dry-run and runs it inside local workerd with isolated D1. Outbound provider and merchant requests are intercepted in the test process. No Cloudflare account or payment credentials are required.

For an existing isolated development Worker run `bun run check:sandbox https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev`. This reads the public JSON endpoints only. A failure for BlindPay means the deployed API does not report BlindPay as its provider. A pass confirms configuration only. It cannot verify credentials, the wallet network, registration of webhooks or money movement.

Before deploying, explicitly select `PAYMENT_PROVIDER=mock` for a simulated demo. For BlindPay development use a separate D1 database, `PAYMENT_PROVIDER=blindpay`, `SETTLEMENT_TOKEN=USDB` and development credentials configured in Worker secrets. Use the development instance's webhook secret and register the matching Worker URL ending in `/api/webhook`. Keep the merchant notification destination isolated from live sales.

For acceptance, use a test merchant session and the provider's approved development payer data. Verify the Pix quote, expected receiver amount in minor units, one payin per order, signed webhook delivery, D1 status and a single signed merchant completion. If the receiver amount differs or is missing, reconcile the provider payment before retrying. A mock completion does not qualify as a BlindPay confirmation.

## Treasury and Pix preferences (phase 3A)

Keep the development Worker and D1 separate from live sales. Set the server-side
`BLINDPAY_CUSTOMER_ID` to the development customer ID (`re_...`) for the
merchant that owns the configured wallet. This is distinct from the instance ID
and the blockchain wallet ID. It is optional for checkout. Missing configuration
disables the treasury controls without affecting payins.

1. Apply the additive D1 migration `0002_treasury.sql` to the intended environment.
   The store also creates this table on initialization. Leave the existing orders
   and webhook tables intact.
2. Open `/admin`, authenticate with `ADMIN_TOKEN` and expand **Tesouraria**.
3. In a BlindPay development instance with USDB, register a test Pix key using an
   alias without personal data. This sends the key to BlindPay. Check the provider
   dashboard before retrying if a registration times out. Live-token registration
   is disabled.
4. Select the account, save, reload and verify the selection. Switch back to the
   wallet to clear the choice. Saving a preference never authorizes a withdrawal,
   requests an exchange quote or sends a payout.
5. If the list is unavailable or a saved recipient disappears, verify the customer
   and bank account directly in BlindPay before proceeding. A listed recipient
   may belong to a third party. Account ownership must be checked before payouts.

Storage contains the provider account ID and revision under a hash of the instance,
customer, wallet and token. Pix keys are excluded from the local preferences table.
The current checkout remains single-merchant. Test the HTTP contract with
`bun run test:worker` (local D1 and simulated provider), then validate it against
the development instance separately.

## Phase 3B · Manual Pix payout in the development instance

Only USDB on Arc Testnet is supported. Use an isolated Worker, D1 database,
BlindPay development customer and test wallet. No wallet private keys or recovery phrases belong in the
browser or server. Use the extension to review and sign the wallet approval.

- Save a test Pix recipient under **Tesouraria**. Choose a paid USDB order among
  the latest 100 and click **Cotar saída em reais**. The server checks the original
  payin, its customer, network, amount and registered wallet before requesting a
  sender-fixed quote. The provider's receiver amount is already net. Fees invoiced
  separately must not be subtracted from it again.
- Without `BLINDPAY_ARC_TESTNET_SPENDER` the flow stops at preview. Only configure
  it with the BlindPay spender contract independently verified for Arc Testnet.
  Do not substitute the token contract or the merchant address. Mismatched
  network, approval amount, spender or USDB token also disable execution.
- Inspect recipient, net value and fees. On chain 5042002, approve the exact
  quoted test amount in the connected EVM wallet. This is an ERC-20 allowance
  shared by the owner and spender, not bound to a single quote. Never authorize
  more than needed. Revoke any unused approval in the wallet, including when
  abandoning an expired quote. The admin must separately confirm the test Pix.
- **Consultar saída** checks the provider on demand. Payout status is separate
  from the incoming payment. A response timeout locks that order against another
  submission. If its payout ID is missing, match the quote in the development
  dashboard and reconcile using the existing po_ ID. If no payout can be located,
  keep the order locked and investigate with BlindPay. Never create a replacement
  sale to bypass a lock. There is no automatic payout or live execution.
- No new table is required. The private order JSON stores the payout snapshot.
  Verify with `bun run test:worker` and `TEST_LOST_RESPONSE=1 bun run test:worker`.
  Both intercept outgoing calls. These checks do not exercise real wallet signing,
  bank transfers or the actual provider's payout service.

## Phase 3C · Pix payout reconciliation

After deploying, edit the existing Development endpoint at `/api/webhook`.
Keep all three payin subscriptions and add `payout.new`, `payout.update` and
`payout.complete`. Keep the signing secret for that endpoint. Do not create a
second endpoint or enable wallet approvals to turn on reconciliation.

For signed events the Worker reads the payout from BlindPay and matches the
quote against the stored payout, including orders outside the 100 most recent.
Only submitted payouts can change. Unrelated quotes are logged as
`payout:unmatched`. An unavailable or inconsistent provider response returns
503 so the same event can be retried. A signed refund hint requires a confirmed
refund before acknowledgment. Check deliveries in BlindPay if retries persist.
Use the existing manual sync for missed events. Never resubmit a locked payout.

The private order JSON keeps the quoted amounts, fees, exchange rates and a
timeline of observed transitions. Older payouts start with the last known state.
The panel refreshes every 15 seconds while a recent payout is pending and the
tab is visible. Refresh manually for later refunds. A payout refund never changes
the incoming sale status. No D1 migration or new secret is needed.
