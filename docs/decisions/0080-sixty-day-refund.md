# 0080 A full refund within 60 days, issued from Billing

**Status: Accepted (owner, December 14, 2026).**

Supersedes the 14-day refund in the Terms (version 2026-12-4, section 4).
Amends decision 0067's rule on writing to subscriptions (below). Every other
part of 0067 and 0038/0041 stands.

## What the owner sees

- **Billing**, while the refund can be had: "Full refund if you ask by {date}
  (60 days after your first charge)" and a button "Get a full refund". The date
  is shown in the site's time zone (its first location's).
- **Confirm** (`/app/billing/refund`): "Refund {amount} and end your plan now?
  Your records stay downloadable until {date}." Buttons: "Refund and end my
  plan" and "Keep my plan", with the same weight.
- **Done:** "Refunded {amount}. It usually shows on your card in 5 to 10
  business days." The owner gets an email in the app's language, and the
  company's inbox gets one in English, both through the outbox. They carry the
  amount and the dates, never card details.
- After the 60 days, or once refunded, the line and the button are gone.

## How it works (all on the server)

- **Who:** owners, for their own organization. Staff and admins get 403.
- **Eligible when** the organization has a paid charge on a Stripe
  subscription, now is at or before the first paid charge's paid time plus 60
  days (UTC, to the millisecond), and it has never had this refund. One per
  organization, ever. A subscription that has already ended can still be
  refunded inside the window: the Terms promise "everything you have paid us".
- **First paid charge and "everything paid"** cover every subscription the
  organization has had (the current one and each one the webhook wrote to the
  audit log), so a site that cancelled and subscribed again is judged from its
  first charge.
- **Amount**, from Stripe, never from the browser: for each paid invoice with
  money on it, each paid invoice payment's `amount_paid` minus what is already
  refunded on it (succeeded, pending or needing action; failed and cancelled
  refunds do not count). Zero invoices (the trial) are skipped. Coupons are
  handled because the paid amount is used. A partly refunded invoice gets the
  rest.
- **Stripe API version:** the SDK's pinned 2026-11-18.endive (stripe 23.2.0;
  `provider.ts` uses the SDK default). An invoice's payments are read from the
  invoice payments list (`InvoicePayment.payment`: a `payment_intent` or a
  `charge`), not from fields on the invoice. Refunds are made against that
  payment intent or charge, with `reason: requested_by_customer` and metadata
  `entrisa_guarantee=<orgId>`, `invoice=<invoiceId>`. A payment the Refunds API
  cannot refund (a payment record, paid outside Stripe) stops with 502 and is
  written down; the company refunds it by hand.
- **Idempotent.** `guarantee_refund_events` (migration 0038) is evidence: rows
  are added, never edited (CLAUDE.md rule 2): `requested` (unique per
  organization), `refunded` (one per Stripe refund, with the invoice, amount
  and refund id), `failed` (the step and Stripe's error code, never its
  message), `completed` (unique per organization, with the total). Attempts
  for one organization take turns under an advisory lock held on one
  connection for the whole attempt; each step commits as it happens.
  - A request after a completed one answers with the first one's result and
    asks Stripe nothing.
  - Each Stripe refund uses the idempotency key
    `entrisa-guarantee-<orgId>-<invoiceId>` (a second payment on the same
    invoice, which subscriptions do not make today, adds `-2`, `-3`).
  - Stripe forgets idempotency keys after 24 hours, so the app does not rely on
    them alone: what to refund is worked out again from Stripe's own refunds on
    each attempt, and a guarantee refund Stripe made that the app did not get to
    write down is found by its metadata and recorded, not made again.
  - A request made inside the window that failed partway can be finished
    after day 60.
- **Then the subscription is cancelled at once:** `subscriptions.cancel` with
  `prorate: false, invoice_now: false`, after reading it (one already ended is
  left alone). The existing `customer.subscription.deleted` webhook marks it
  ended, which starts the existing 30-day export window. **No new webhook event
  types are needed** (checked in Stripe test mode).
- **Audit log:** `billing.guarantee_refund.requested`, `.issued` (one per
  refund, with amount, invoice and refund id), `.failed`, `.completed`.

## The amendment to decision 0067

0067's check allowed one subscription write, "Keep my plan". It now allows a
second, and only this one: the refund's immediate cancellation, in
`billing/guarantee-stripe.ts`, with exactly `{ prorate: false, invoice_now:
false }`. Cancelling ends a subscription; it never changes what one pays. The
check (`test/invariants/no-price-changes.test.ts`) fails if any other file
calls `subscriptions.cancel`, if the arguments change, or if an ended
subscription would be cancelled again. Creating, migrating or deleting a
subscription, and every price and item write, stay forbidden.

## The words

Terms version 2026-12-5, section 4, says: "If you ask within 60 days after
your first paid charge (monthly or yearly), we will refund everything you have
paid us, in full, for any reason. …" (the full text is in
`legal/terms/2026-12-5.md`, otherwise version 2026-12-4 unchanged). The home
page's Refund & Cancellation section, the pricing clock ("14-day free trial,
then 60 days to ask for a full refund") and the support page say the same in
short. The 60 days are one constant, `REFUND_DAYS` in `@app/shared/plans`, read
by the server's window and the clock. The home page section is the text the
payment processor reviewed; its locked copy
(`test/api/fixtures/stripe-reviewed.html`) changes with it, on purpose.

## Stripe permissions the code uses

Invoices: Read (invoices and invoice payments), Charges and Refunds: Write
(reading and creating refunds; Stripe has no refunds-only permission),
Subscriptions: Write (cancelling; reading). Already used:
Checkout Sessions: Write, Billing portal sessions: Write, Customer portal
configuration: Read and Write, Prices: Read, Coupons: Read. `docs/deploy.md`
lists them.

## Known limits

- "One per business" is enforced per organization. An organization's data,
  these rows included, is deleted 30 days after its subscription ends
  (decision 0021). A business that signs up again later is a new organization
  and the app would offer the refund again; the company's inbox gets an email
  for every refund, so a repeat can be seen there.
- Each Billing view by an owner of a paid site reads Stripe (invoices; payments
  and refunds only while inside the window). Owners only, 30 a minute.

## Rejected

- **Refunding from the browser's amount or date.** Never: both come from Stripe.
- **Relying on Stripe's idempotency keys alone.** They expire after 24 hours.
- **A new Stripe webhook (invoice or refund events)** to store the first charge
  locally. That is a Stripe dashboard change; reading invoices on demand needs
  none.
