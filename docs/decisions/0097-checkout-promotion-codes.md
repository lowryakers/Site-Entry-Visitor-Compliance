# 0097 Promotion codes at Checkout, and the discount on Billing

**Status: Proposed (December 18, 2026).** Amends decision 0042 for one session
setting (`allow_promotion_codes`). Decisions 0022, 0026, 0038, 0067, 0080 and
0095 stand unchanged; how each meets a discount is written down below.

## Why

Lowry wants to give pilot sites and one-off multi-site deals a Stripe
promotion code (six or twelve months free, say) without touching the public
price. The price stays flat at $49 per location per month or $490 per location
per year (`PRICES`, decision 0067). No tier, no volume price, no new plan.

## Decided

- **Checkout shows Stripe's "Add promotion code" field**
  (`allow_promotion_codes: true` in `checkoutSessionParams`). Nothing else
  about the session changes: the card is still asked for
  (`payment_method_collection: 'always'`) even when a code makes the amount due
  $0, the trial, the charge sentence (0042), the language and Managed Payments
  off are as before. A unit test compares the whole session with the one before.
- **Codes are Lowry's, made in Stripe.** The app never creates, applies,
  changes or removes a coupon or code, and no code or coupon id is in the
  code. Nobody can change a discount from inside Entrisa.
- **Billing says so.** Under the plan line, which keeps the site's own price
  (0067), a line in Stripe's terms: the coupon's name (or else the code), the
  percent or the amount off, and how long:
  "Pilot code: 100% off until Jun 17, 2027", "20% off until Mar 1, 2027",
  "$10 off for as long as the plan runs", "$10 off the next charge". While
  trialing, the first-charge line takes it into account: "Nothing is charged
  when your free trial ends on {date}: your discount covers it." for 100% off,
  or "…charged $49 per location, less your discount, on {date}…" for part.
  The app formats what Stripe reports and works out no money of its own.
  Admins read Billing (0026) and see the same line.
- **Where the facts come from: the webhook, stored.** Stripe's subscription
  events list only the discount's id (`discounts: ["di_…"]`, seen in test
  mode on API version 2026-11-18). When an event lists one, the webhook reads
  the subscription from Stripe with the discount expanded and stores five
  columns on `subscriptions` (migration 0054) with the rest of the row. A read
  that fails answers 500 and records nothing, so Stripe sends the event again.
  Billing itself never calls Stripe: it stays as fast and as available as it
  was, for owners and admins alike.
- **Never stale.** The columns are written under the same `last_event_at`
  guard as the rest of the row, so an older event that arrives late never
  brings back a discount a newer one cleared. Stripe does not send a
  subscription event when a repeating coupon runs out (only
  `customer.discount.deleted`, seen in test mode), so Billing hides a discount
  whose stored end has passed; the next subscription event clears the row. A
  discount removed by hand, or a "once" coupon once used, comes with a
  `customer.subscription.updated` listing no discount, which clears it.
- **Rejected: reading Stripe each time Billing loads.** Always current, but
  every Billing load (and every reload after the portal) would wait on Stripe,
  and a Stripe outage would make Billing fail or show the plain price as if it
  were what the site pays.

## How it meets the rest (checked in Stripe test mode, not changed)

- **Cancel offer (0038).** A promotion code's discount is on the
  subscription's `discounts`, so `subscriptionHasDiscount` answers true, no
  retention coupon is offered, and Stripe's cancel page still opens and
  cancels (the discount stays until the plan ends).
- **60-day refund (0080).** Invoices a 100% code pays are $0 and skipped, as
  before. The window opens at the first invoice with money on it: with six
  months free, at the first real charge in month seven, and runs 60 days from
  there. A partial code's first invoice has money on it, so its window starts
  at once.
- **Adding a location (0095).** Stripe's proration in the confirmation is
  already net of the discount ($0 with 100% off). The "new total" is the
  site's price times the locations, before any discount. See the open points.
- **Yearly plan.** A coupon that repeats for some months applies to every
  invoice made while it lasts. On the yearly plan the first invoice is the
  whole year, so a six-month 100% code makes the first year free (Stripe's own
  Checkout says "100% off for a year"). The same happens if a pilot site on a
  six-month code switches to yearly in the portal while the code lasts.
- **Trial.** The months count from Checkout, not from the trial's end, but
  Stripe still applies a 100% six-month code to six monthly invoices after a
  14-day trial. A "once" code is not used up by the trial's $0 invoice; it
  comes off the first real charge.
- **Referral credits.** Not merged when this was written. A customer-balance
  credit is applied by Stripe to an invoice after any discount; Billing shows
  the discount line only and says nothing about a balance.

## Open points for Lowry

1. The charge sentence above Subscribe (0042) still says the card is charged
   $49 per location every month after the trial, even with a 100% code
   applied. Stripe's summary beside it shows $0. Proposed: add "before any
   promotion code" to the sentence, or leave it.
2. The add-location confirmation's new total does not reflect a discount.
   Proposed: show the discount line under it when the site has one.
3. Make yearly pilot codes separately, or restrict pilot codes to the monthly
   price in Stripe ("Limit to specific products" does not split prices, so a
   separate code per plan is the practical way).
