# Estock Merge Checkout

> Built with Arc Studio

Project memory for future agents.

## What This App Does

Standalone checkout for estockmerge.com. Payers use local methods (Pix, TED, SPEI, PSE, Argentine transfer, ACH/RTP/wire, card); the merchant is settled in USDC (configurable token) in their own wallet through BlindPay payins. The store creates a session server-side, redirects the payer to `/checkout?session=...`, and is notified by a signed webhook.

## Tech Stack

- Frontend: React 18, Vite, TypeScript, Tailwind (Arc Light design: Space Grotesk + DM Sans, navy `ink`, warm `canvas`). pt/es/en copy in `src/lib/i18n.ts`.
- Backend: `server/` (port 3001 locally via Bun, Vercel function in production). Vite proxies `/api` to it. Start both with `bun run dev`.
- Storage: PostgreSQL via the `postgres` driver (`DATABASE_URL`), in-memory fallback for development.
- Provider: `server/lib/payment-provider/` (interface, `blindpay.ts`, `mock.ts`). The mock provider is the default without BlindPay credentials and is refused in production.
- No wallet connection in the UI (fiat checkout), so wagmi providers were removed from `src/main.tsx`.

## Key Files

- `server/api/*`: sessions (merchant auth), checkout (order, quote), create-payment, webhook, admin, misc.
- `server/lib/orders.ts`: the only place order status changes. Final statuses are sticky; webhook and sync both use `applyPayment`.
- `server/lib/notify.ts`: signed result notification to the main app, retried and logged per order.
- `shared/`: countries and methods, validators (CPF/CNPJ/CUIT/phone), shared types. Imported by server and UI.
- `scripts/blindpay-setup.ts`: registers the merchant wallet and webhook endpoint.
- `docs/SETUP.md`: full setup and integration guide.

## Decisions

- Demo mode: with no BlindPay credentials (even in production/Vercel) the stateless test provider runs and `/` opens a sample order. The test provider encodes quote and payment data in its ids and computes status from elapsed time, so it works across serverless instances.

- Vercel: `api/[...path].ts` wraps `server/app.ts` (runtime-neutral). Server and shared code use `.js` import specifiers so the compiled output runs on plain Node. No Bun-only APIs outside `server/index.ts`. Postgres uses the `postgres` driver. Background work goes through `server/lib/background.ts` (`waitUntil`). Cron: `/api/cron/expire`.

- `/` is the checkout itself. In development (no `session` param) it creates a demo order via `/api/dev/session`; there is no separate test-order page.

- BlindPay chosen over dLocal (no public self-serve docs for dLocal Stablecoin Full). Boleto is not supported by BlindPay payins. Card uses BlindPay's hosted page (USD). Solana is not wired (EVM payin endpoint only).
- Amounts are USD cents the merchant receives (`currency_type: receiver`, `cover_fees: true`); the payer's local amount comes from the quote.
- The webhook payload is a hint: the payment is re-read from the provider before changing state.
- Never put secrets in URLs. Checkout links carry only an unguessable session id.
- `src/vite-env.d.ts`, `tsconfig.json` (browser) and `server/tsconfig.json` (Bun) are separate so Bun types do not leak into the browser build.

## Deployed contracts

None. This app has no smart contracts.

## To Run

```bash
bun install
bun run dev       # API + web
bun run test      # unit tests
bun run check     # lint + typecheck (both tsconfigs)
```
