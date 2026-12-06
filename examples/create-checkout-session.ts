/**
 * EXAMPLE for the main app (estockmerge.com), server side only.
 * Run it where your order is created (API route, server action, backend job).
 * MERCHANT_API_KEY must never reach the browser.
 *
 *   CHECKOUT_API_URL=https://checkout.estockmerge.com
 *   CHECKOUT_API_KEY=<same value as MERCHANT_API_KEY on the checkout>
 */

interface CheckoutSession {
  id: string
  checkout_url: string
  status: string
  expires_at: string
}

export async function createCheckoutSession(order: { id: string; title: string; totalUsdCents: number; email?: string }): Promise<string> {
  const res = await fetch(`${process.env.CHECKOUT_API_URL}/api/sessions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${process.env.CHECKOUT_API_KEY}`,
    },
    body: JSON.stringify({
      amount_cents: order.totalUsdCents, // USD cents the merchant must receive, e.g. 2500 = US$25.00 (min 1000)
      reference: order.id, // your order id. Creating a session twice for the same unpaid order returns the same one
      description: order.title, // shown in the order summary, e.g. "Estock Merge License - 1 year"
      customer_email: order.email,
      success_url: `https://estockmerge.com/orders/${order.id}/thanks`, // must be on ALLOWED_REDIRECT_HOSTS
      cancel_url: `https://estockmerge.com/orders/${order.id}`,
      metadata: { orderId: order.id },
    }),
  })
  if (!res.ok) throw new Error(`Checkout session failed: ${res.status} ${await res.text()}`)
  const session = (await res.json()) as CheckoutSession
  // Redirect the customer here. Do NOT mark the order paid on return: wait for the signed webhook below.
  return session.checkout_url
}
