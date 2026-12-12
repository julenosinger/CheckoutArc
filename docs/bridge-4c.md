# CheckoutArc 4C

The optional POST /api/bridge/session endpoint requires a dedicated Bearer
ARC_BRIDGE_KEY and signs status callbacks with a distinct ARC_BRIDGE_SIGNING.
Both are 32 random bytes encoded as lowercase hex. Set ARC_BRIDGE_MODE
to arc_testnet only on an isolated BlindPay Development instance with USDB.
Pin its independently verified ID in ARC_BRIDGE_TEST_INSTANCE and configure
ARC_BRIDGE_CALLBACK to the HTTPS sandbox endpoint /api/checkoutarc/webhook.
Use separate secrets from admin, merchant and provider credentials.

Only the trusted ERP generates a random 32-byte nonce, stores it durably
before calling and reuses it for the same sale. Send lowercase hex nonce,
integer amount_cents, currency USD, settlement_token USDB and environment
arc_testnet. A repeat reads the same session including terminal states.
The reference namespace arc4c_ followed by 64 lowercase hex digits is reserved.
Disabling the mode blocks access to existing bridge sessions. Reconcile by
repeating the request after reactivation. See eStockMerge docs/checkoutarc-4c.md
for the paired integration test and deployment boundaries.
