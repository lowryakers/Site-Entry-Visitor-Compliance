# 0104 Promotion codes at Checkout, and the discount on Billing

**Status: Proposed (December 18, 2026); Lowry's review the same day is
recorded below.** Amends decision 0042 for one session setting
(`allow_promotion_codes`) and for the words of its charge sentence (below). Decisions 0022, 0026, 0038, 0067, 0080 and
0095 stand unchanged; how each meets a discount is written down below.

## Why

Lowry wants to give pilot sites and one-off multi-site deals a Stripe
promotion code (six or twelve months free, say) without touching the public
price. The price stays flat at $49 per location per month or $490 per location
per year (`PRICES`, decision 0067). No tier, no volume price, no new plan.

## Decided

- **Monthly Checkout shows Stripe's "Add promotion code" field**
  (`allow_promotion_codes: true` in `checkoutSessionParams`, monthly only).
  Pilot codes apply to monthly plans only; yearly Checkout takes no promotion
  code (Lowry, December 18, 2026). Stripe limits a coupon by product, not by
  price, and both plans are one product, so this is enforced in Checkout
  rather than in Stripe. Nothing else about the session changes: the card is
  still asked for (`payment_method_collection: 'always'`) even when a code
  makes the amount due $0, and the trial, the language and Managed Payments
  off are as before. The monthly charge sentence (0042) gains "before any
  promotion code" (Lowry's review, below). A unit test compares the whole
  session with the one before: yearly is exactly as it was.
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
  columns on `subscriptions` (migration 0059) with the rest of the row. A read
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
  at once. Lowry confirmed this as it is (December 18, 2026): the window
  starts at the first real paid charge.
- **Adding a location (0095).** Stripe's proration in the confirmation is
  already net of the discount ($0 with 100% off). The "new total" is the
  site's price times the locations, before any discount, so the confirmation
  also shows the discount line, in Billing's words, while one lasts
  (`LocationPreview.discount`, from the stored row; decided below).
- **Yearly plan.** A coupon that repeats for some months applies to every
  invoice made while it lasts. On the yearly plan the first invoice is the
  whole year, so a six-month 100% code makes the first year free (Stripe's own
  Checkout says "100% off for a year"). The same happens if a pilot site on a
  six-month code switches to yearly in the portal while the code lasts. So
  yearly Checkout takes no code (above). The portal switch stays open (below).
- **Trial.** The months count from Checkout, not from the trial's end, but
  Stripe still applies a 100% six-month code to six monthly invoices after a
  14-day trial. A "once" code is not used up by the trial's $0 invoice; it
  comes off the first real charge.
- **Switching to yearly in the portal (open).** The "manage" portal lets a
  customer switch between the two current prices (decision 0041; the app
  finds or makes a configuration listing exactly those). Checked in test
  mode on a test-clock subscription with a 100% six-month code, switched
  monthly to yearly as that portal does (`always_invoice`): the discount
  stays on the subscription, and the switch invoice charged $0 for the rest
  of the first year ("Remaining time on Entrisa (with 100.0% off)"); the
  first $490 came at the next yearly renewal. Not changed; Lowry decides.
- **Referral credits (0098).** Stripe takes the discount off first, then the
  customer-balance credit (test mode, monthly, one $49 credit): with a 100%
  code the invoice is $0 and the credit is untouched, waiting for the first
  real charge; with a 20% code the credit pays the $39.20 and $9.80 carries
  on. Billing shows the discount line only and nothing about a balance; the
  credit is shown in Setup → Refer a plant (0098). Not changed here.

## Lowry's review (December 18, 2026)

- **Charge sentence (amends 0042).** On the monthly plan, the sentence above
  Subscribe now says the price is before any promotion code: "After your
  14-day free trial, your payment method is charged $49 per location every
  month, before any promotion code, until you cancel. You can cancel any time
  on the Billing page in Entrisa." (in Spanish "…cada mes, antes de cualquier
  código promocional, hasta que cancele…"). The yearly sentence is as it was,
  since no code can be entered there. Still sent only with a trial, and
  within Stripe's limit. Decision 0042 itself is left as written.
- **Add-location confirmation.** Shows the discount line, as above.
- **Refund window.** Confirmed as it is, as above.
- **Yearly plan.** Pilot codes apply to monthly plans only; yearly Checkout
  takes no promotion code. No new Stripe product or price, and no portal or
  Railway change.
