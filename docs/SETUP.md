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

Settlement networks: any EVM network BlindPay supports for your instance (Base, Polygon, Ethereum, Arbitrum, ...).
The payin endpoint used here is the EVM one, so **Solana is not wired**.
Settlement token: `SETTLEMENT_TOKEN` (`USDC`, `USDT`; `USDB` on a development instance). EURC is not offered by BlindPay payins.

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
US$777.00 ends refunded). It refuses to start in production.

## 2. Connect BlindPay (development instance first)

1. Create an account and a **development instance** at https://app.blindpay.com, then create an API key.
2. In `.env`: `BLINDPAY_API_KEY`, `BLINDPAY_INSTANCE_ID`, `SETTLEMENT_TOKEN=USDB`.
3. In the dashboard, onboard the merchant as a business customer (terms of service, then KYB; auto-approved on a dev
   instance). Note the customer id (`re_...`).
4. Register the settlement wallet (double-check the address; funds sent to a wrong address cannot be recovered):
   ```bash
   bun run setup:blindpay -- wallet --customer re_xxx --network base_sepolia --address 0xYourWallet --yes
   ```
   Put the printed id in `BLINDPAY_BLOCKCHAIN_WALLET_ID`.
5. Expose the API on a public https URL (deploy, or a tunnel while testing) and register the webhook:
   ```bash
   bun run setup:blindpay -- webhook --url https://checkout.estockmerge.com/api/webhook
   ```
   The signing secret is appended to `.env` as `BLINDPAY_WEBHOOK_SECRET` and never printed.
6. Set `MERCHANT_API_KEY`, `ADMIN_TOKEN`, `DATABASE_URL`, `CHECKOUT_PUBLIC_URL`, restart, and pay one order per method.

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

Subdomain deploy: serve this app on `checkout.estockmerge.com` (`bun run build`, then `bun run start` serves API and UI).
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
server/index.ts                        API server (routes, static files)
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
