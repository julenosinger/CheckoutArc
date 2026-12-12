# Estock Merge Checkout

A standalone checkout for estockmerge.com. Customers pay with local methods (Pix, SPEI, PSE, bank transfer, card) and the
merchant is settled in USDC in their own wallet. Built with [Arc Studio](https://studio.arc.io)

Pick a country and payment method, enter name, email and the document the method needs, then pay. Orders show the product name sent by the store.

Full setup, provider details and integration examples: [docs/SETUP.md](docs/SETUP.md).

## Tech stack

- React 18, Vite, TypeScript, Tailwind CSS
- Bun-compatible HTTP API deployed as a Vercel function, with PostgreSQL storage (in-memory only in development)
- BlindPay for fiat in and stablecoin out

## Development

Prerequisites: [Bun](https://bun.sh), and PostgreSQL (or Supabase) for production.

```bash
bun install
cp .env.example .env
bun run dev        # API on :3001, web on :5173
bun run test       # unit tests
bun run check      # lint and typecheck
bun run build      # production frontend
bun run start      # self-hosted production server (API plus built frontend)
```

Without BlindPay credentials the local test provider runs, so the whole flow works with no money moving.

### Environment variables

None of these may be exposed to the browser. Values are never committed.

- `PORT`: API port (default 3001).
- `MERCHANT_NAME`: name shown on the checkout.
- `CHECKOUT_PUBLIC_URL`: public base URL used in checkout links.
- `MERCHANT_API_KEY`: secret the store uses to create checkout sessions.
- `ADMIN_TOKEN`: secret for the `/admin` page.
- `CRON_SECRET`: secret Vercel Cron uses to expire abandoned sessions.
- `DATABASE_POOL_MAX`: optional database pool size per instance (default 3).
- `DATABASE_URL`: PostgreSQL or Supabase connection string (required for production BlindPay without Cloudflare D1).
- `ALLOWED_REDIRECT_HOSTS`: hosts allowed for success and cancel links.
- `SESSION_TTL_MINUTES`, `MIN_AMOUNT_CENTS`, `MAX_AMOUNT_CENTS`: session lifetime and order limits.
- `SETTLEMENT_TOKEN`: `USDC` (or `USDT`; `USDB` on a BlindPay development instance).
- `ENABLED_METHODS`: optional comma list to restrict payment methods.
- `MERCHANT_WEBHOOK_URL`, `MERCHANT_WEBHOOK_SECRET`: where signed payment results are sent.
- `PAYMENT_PROVIDER`: `blindpay` or `mock` (production requires complete BlindPay credentials or an explicit isolated demo with `PAYMENT_PROVIDER=mock`).
- `BLINDPAY_API_URL`, `BLINDPAY_API_KEY`, `BLINDPAY_INSTANCE_ID`, `BLINDPAY_BLOCKCHAIN_WALLET_ID`, `BLINDPAY_WEBHOOK_SECRET`: BlindPay credentials.
- `ENABLE_DEV_SESSIONS`: sample order at `/`. Defaults on for mock. With BlindPay in production it requires `true` and `SETTLEMENT_TOKEN=USDB` on a development instance.

## Integrating with your store

Create a session from your server, then redirect the customer to the returned `checkout_url`. See
[examples/create-checkout-session.ts](examples/create-checkout-session.ts) and
[examples/verify-checkout-webhook.ts](examples/verify-checkout-webhook.ts).

## Deploying to Vercel

The repository is ready to import in Vercel (`vercel.json` included). Step by step, with the variables to set: [docs/SETUP.md](docs/SETUP.md#deploy-on-vercel).

## Deploying to Cloudflare

The repository is also ready for Cloudflare Workers (single Worker serves the Vite SPA and the `/api/*` routes,
with **D1** for storage). For a simulation without BlindPay, explicitly set `PAYMENT_PROVIDER=mock` on an isolated demo deployment.

```bash
bun install
bun run build                     # builds the frontend into dist/
bunx wrangler d1 create checkout-arc-db   # once; copy the database_id into wrangler.jsonc
bun run cf:db:migrate             # apply migrations/ to the remote D1 database
bun run cf:deploy                 # deploy the Worker
```

What was adapted for Cloudflare (see the diff):

- `worker/index.ts` — Worker entry: serves static assets and forwards `/api/*` to `server/app.ts`.
- `server/lib/store/d1.ts` — new D1 store (SQLite) behind the same `Store` interface, with optimistic
  concurrency in place of Postgres' `SELECT ... FOR UPDATE`.
- `server/lib/background.ts` — `ctx.waitUntil` via `AsyncLocalStorage` instead of `@vercel/functions`.
- `server/lib/store/postgres.ts` — `postgres` is imported lazily so it stays out of the Worker bundle.
- `wrangler.jsonc` — assets, D1 binding, `nodejs_compat` (+ `nodejs_compat_populate_process_env` so
  `process.env` sees vars/secrets), and a daily cron replacing Vercel's.

Environment variables are set with `wrangler secret put <NAME>` (secrets) or in `wrangler.jsonc` `vars`
(non-secret). The same variables as Vercel apply (`BLINDPAY_*`, `MERCHANT_API_KEY`, `ADMIN_TOKEN`,
`CRON_SECRET`, `MERCHANT_WEBHOOK_URL`/`SECRET`, `SETTLEMENT_TOKEN`, `ALLOWED_REDIRECT_HOSTS`, ...) — just
leave `DATABASE_URL` unset, since D1 is used instead.
