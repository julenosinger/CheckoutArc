# Estock Merge Checkout

A standalone checkout for estockmerge.com. Customers pay with local methods (Pix, SPEI, PSE, bank transfer, card) and the
merchant is settled in USDC in their own wallet. Built with [Arc Studio](https://studio.arc.io)

Pick a country and payment method, enter name, email and the document the method needs, then pay. Orders show the product name sent by the store.

Full setup, provider details and integration examples: [docs/SETUP.md](docs/SETUP.md).

## Tech stack

- React 18, Vite, TypeScript, Tailwind CSS
- Bun HTTP API with PostgreSQL storage (in-memory when no database is configured)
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
bun run start      # production server (API plus built frontend)
```

Without BlindPay credentials the local test provider runs, so the whole flow works with no money moving.

### Environment variables

None of these may be exposed to the browser. Values are never committed.

- `PORT`: API port (default 3001).
- `MERCHANT_NAME`: name shown on the checkout.
- `CHECKOUT_PUBLIC_URL`: public base URL used in checkout links.
- `MERCHANT_API_KEY`: secret the store uses to create checkout sessions.
- `ADMIN_TOKEN`: secret for the `/admin` page.
- `DATABASE_URL`: PostgreSQL or Supabase connection string (required in production).
- `ALLOWED_REDIRECT_HOSTS`: hosts allowed for success and cancel links.
- `SESSION_TTL_MINUTES`, `MIN_AMOUNT_CENTS`, `MAX_AMOUNT_CENTS`: session lifetime and order limits.
- `SETTLEMENT_TOKEN`: `USDC` (or `USDT`; `USDB` on a BlindPay development instance).
- `ENABLED_METHODS`: optional comma list to restrict payment methods.
- `MERCHANT_WEBHOOK_URL`, `MERCHANT_WEBHOOK_SECRET`: where signed payment results are sent.
- `PAYMENT_PROVIDER`: `blindpay` or `mock` (defaults by whether BlindPay is configured).
- `BLINDPAY_API_URL`, `BLINDPAY_API_KEY`, `BLINDPAY_INSTANCE_ID`, `BLINDPAY_BLOCKCHAIN_WALLET_ID`, `BLINDPAY_WEBHOOK_SECRET`: BlindPay credentials.
- `ENABLE_DEV_SESSIONS`: development-only test order button on the home page (always off in production).

## Integrating with your store

Create a session from your server, then redirect the customer to the returned `checkout_url`. See
[examples/create-checkout-session.ts](examples/create-checkout-session.ts) and
[examples/verify-checkout-webhook.ts](examples/verify-checkout-webhook.ts).
