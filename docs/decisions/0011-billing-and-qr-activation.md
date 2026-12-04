# 0011 Billing, and when a QR code is live

**Decided:**

- Billing runs on Stripe: Checkout to start (card collected by Stripe, never
  by us), the Stripe customer portal to manage card, plan and cancellation,
  and signed webhooks to keep our copy of the subscription current.
- A site's QR codes are live while its subscription is trialing, active or
  past due. Past due is included on purpose: while Stripe retries a failed
  card, nobody is locked out at the gate. Canceled, unpaid, paused or never
  started: visitors see "not active".
- A site can be set up completely before starting the trial; only the QR
  code waits for the card. One free trial per site.
- Webhooks are idempotent (each Stripe event id is recorded once, append-only)
  and order-safe (an event older than the stored state is ignored).
- The webhook is the one route exempt from the same-origin rule; its
  signature is its proof, and the exemption is on a reviewed list.
- Quantity is the number of locations; a site starts with one.
- `BILLING_PROVIDER=none` (the default) switches billing off: QR codes are
  always live. Development, tests and staging run this way.

**Why:** "Trial with a card on file" (0010) means the card is what turns the
site on; letting a site build everything first keeps the ten-minute setup
honest. Never cutting visitors off over a retried payment keeps a billing
problem from becoming a safety problem at the gate.
