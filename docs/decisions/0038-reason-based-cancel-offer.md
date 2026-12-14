# 0038 A reason step before cancelling, with a coupon chosen per reason

**Decided:** "Cancel plan" on Billing opens one Entrisa screen asking the main
reason for leaving, then goes on to Stripe's cancel page as before (decision
0037). The reason decides which retention coupon, if any, Stripe's cancel page
offers. The coupon is passed per portal session, as
`flow_data.subscription_cancel.retention = { type: 'coupon_offer',
coupon_offer: { coupon } }`, and Stripe shows it as a "Special offer" card
with "Redeem offer" beside "Cancel plan".

**Why the reason step is in the app:** Stripe's own cancellation-reasons
survey and its retention-coupon setting are fixed: one coupon for every
customer, whatever the reason. Asking in the app lets the reason choose the
offer, and keeps the reason in our records. Stripe's survey is turned off so
the owner is not asked twice.

## The offer

| Reason                                                          | Coupon                                                     |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| It costs too much                                               | `entrisa_retention_50_3mo` (50% off for 3 months)          |
| We're not using it enough; we only need it for part of the year | `entrisa_retention_1mo_free` (1 month free: 100% off once) |
| It's missing something we need; we're switching; something else | none                                                       |

A coupon is offered only when all of these hold:

- **Monthly plan**, a trial on the monthly plan included. **Never yearly:** the
  month-free coupon would take a whole yearly invoice, and the 50% coupon
  half of one.
- **Status is trialing or active.** `past_due` is a card problem, not a price
  problem.
- **No discount on the subscription in Stripe.** A failed read counts as a
  discount, so no coupon is offered and cancelling still works.
- **The coupon's setting is present.** A missing one means that offer is not
  made.
- **No coupon was shown to this site in the last 12 months.** It counts when
  it is shown (the portal session is created with it), not when it is
  redeemed. That is simpler and stricter: an owner who sees the offer, leaves
  and comes back gets no second one. So there is no webhook redemption
  tracking.
  Attempts from one site at the same moment (two tabs) are taken one at a
  time, so only the first can be offered a coupon.

**Cancelling always works.** If Stripe refuses the coupon (an unknown or
retired id), the portal is asked for again without it, a warning is logged
with the reason and Stripe's message only, and the reason is saved with no
coupon.

## What is kept

Each attempt saves one `retention_events` row (migration 0017): the reason,
the plan, whether it was a trial, and the coupon passed to Stripe. For the
three reasons with no coupon, the owner may write a note (up to 1000
characters). The note is kept on the row and emailed once to the company
inbox (`cancel_feedback`), with the owner's name and email so it can be
answered. The audit log records the reason and whether a coupon was offered,
never the note.

## Fewest clicks (decision 0012)

This adds **one screen** to the cancel path, and only to it. It is worth it
because:

- it is the one place where a price or usage problem can still be fixed;
- the owner is leaving anyway;
- "Continue" and "Keep my plan" have the same size and weight;
- nothing is hidden, and the page itself promises no offer.

## Back on Billing

Stripe's "Redeem offer" most likely also returns to `?cancelled=1`, and a
redeemed plan is not cancelled. So the Billing page:

- reads `?cancelled=1` once and removes it from the address, so a reload does
  not show the notice again;
- says "Checking your plan with Stripe…" while it re-reads billing;
- says "Your cancellation went through" only when billing shows the plan
  ending, and otherwise "Your plan is still active. If you just cancelled, it can take a minute to
  show here." (true either way: Stripe's webhook can land after the re-reads,
  and the next re-read when the tab comes back corrects it);
- no longer shows "Your plan ends … You won't be charged." once the plan has
  ended; the status line says it is canceled.

## Stripe setup

- **Changed 2026-12-14 (Lowry): percentage coupons.** Two coupons, in test
  and live: 50% off, repeating, 3 months (`entrisa_retention_50_3mo`); 100%
  off, once, "1 month free" (`entrisa_retention_1mo_free`). As percentages
  they fit every monthly price: $49, and $39 for a site that kept its earlier
  price (decision 0067). The ids are in `apps/api/src/billing/retention.ts`;
  `STRIPE_COUPON_RETENTION_50` and `STRIPE_COUPON_RETENTION_FREE_MONTH` are no
  longer read.
- At start-up the app reads each coupon (read only) and offers it only if
  Stripe has it, valid, exactly as above. Otherwise it logs one error naming
  the coupon and hides that offer (fails closed); cancelling still works.
- Earlier (2026-12-10) the coupons were fixed amounts, $19.50 off for 3
  months and $39 off once, so a customer who redeemed and then switched to
  yearly lost at most that amount. Superseded: on $49 they no longer came to
  half off and a month free. They stay in Stripe, unused.
- Customer portal → Cancellations: turn "Cancellation reasons" off. Leave
  Stripe's own "Retention coupons" off, since the app sends the coupon per
  session.
- The restricted key needs reads only: `subscriptions.retrieve`, and
  Coupons: **Read** for the start-up check.
