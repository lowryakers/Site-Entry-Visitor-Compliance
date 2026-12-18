# 0097 Give a month, get a month: referral credits

**Status: Proposed (December 18, 2026).** PR B of the referral work. Adds
Terms 2026-12-8 (section 5, Referral Program) and Privacy 2026-12-13. Does not
change decisions 0022, 0038, 0067, 0080 or 0095; how it meets each is below.

## What it is

Every account has a referral link. When a new site signs up through it and
pays its first real invoice (after the trial, not the trial's $0 invoice),
both sites get one free month as credit on their Stripe customer balance. No
cash rewards.

## Lowry's decisions of December 16, 2026

- **One free month means one month for one location**, at the price that
  account pays. Not multiplied by the number of locations.
- **Yearly cap: 12** rewarded referrals per referrer per calendar year (UTC).
- **The Terms wording** of section 5, Referral Program, as approved, including
  the automatic clawback when the referred site takes the 60-day refund before
  the credit is used.
- **Both Privacy paragraphs** (Referrals; Links on visitor screens) at the end
  of section 3.
- **No notice email** to existing customers about the new Terms, and no
  re-acceptance step. Sign-up records the versions in force, as before.
  Lowry, December 18, 2026: adding an optional referral benefit is not an
  adverse material change under Terms §11, so its 30 days' notice does not apply.

## Decided

- **The code.** 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0, O,
  1, I or L), stored upper case, unique across every customer (a unique
  constraint; a clash draws again). Made **lazily**, the first time an owner or
  admin opens Setup → Refer a plant (`referral.code_created`), so sign-up is
  unchanged and existing sites need no backfill.
- **The link** is `https://<app origin>/signup?ref=<CODE>`
  (`referralLink` in `@app/shared/referrals`, used by the API and the browser).
- **Where it lives and who sees it.** Setup → Refer a plant, after Site look,
  for owners and admins (Setup is theirs; `GET /api/staff/referrals` answers
  staff 403). It says "you both get one free month for one location as a
  credit on your next invoice" (Lowry, December 18, 2026), and shows the link with "Copy link" (48 px, "Copied" in a polite
  live region; the link is a selectable field when the clipboard is not
  available), the counts (sites referred, how many became paying, free months
  this year out of 12), and a line per referred site: "Site signed up <date>"
  with a status (Signed up, In trial, Credit added, Paying with no credit
  because of the yearly limit, Not eligible, Refunded). Never a referred
  site's name or email.
- **Storage** (0054), four tenant tables, each customer holding its own side:
  `referral_codes`; `referrals` in the referred site (referrer id, code,
  status, reason, the referrer's outcome, the first paid invoice, the card
  fingerprint and whether the card check ran); `referred_sites` in the
  referrer (date, status, when it earned a month: what Setup shows and the cap
  counts); `referral_credits` in each credited site (append-only evidence:
  credited, failed, reversed). The ids that point at the other customer carry
  no foreign key (the tenancy invariant allows a key inside one customer only).
  Nothing is in `growth`.
- **Cross-tenant code: two definer functions.** `app.referrer_for_code(code)`
  answers the referrer's organization id for a code and nothing else, never
  for the demo site. `app.claim_referral_retries(limit)` answers the ids of
  referrals with work due again, for the jobs loop, and leases them for 10
  minutes. Everything else opens one customer at a time with `withTenant`, by
  the referrer id the referred site's row carries, as the billing webhook
  opens a site by the id in Stripe's metadata.
- **Attribution at sign-up.** The sign-up page reads `ref` from its own
  address and sends it. The referral row and `referral.attributed` (in the
  referred site) are written in sign-up's own transaction
  (`createCustomer`'s hook); the referrer's line is written just after the
  commit, and made again by any later step if that write is lost. One
  referrer per site, ever: a unique key, and the API's role cannot update the
  referrer or code columns. An unknown or malformed code is ignored and
  sign-up works as before. When the code is a site's, the form shows one
  quiet line ("Referred by another Entrisa site. You both get a free month
  after your first payment."), without naming the site (`GET
/api/referrals/check`, public, yes or no, 20 a minute). **The code is not
  kept in a cookie**: someone who leaves sign-up and comes back without
  `?ref=` is not recorded as referred. Simple, nothing stored about a person
  who has not signed up, and no "who clicked whose link" tracking; the cost
  is the odd lost referral.
- **The trigger: the first invoice paid with `amount_paid > 0`.** The trial's
  $0 invoice and an invoice paid wholly by credit do not count. The webhook
  now also reads **`invoice.paid`** (the installed SDK pins API version
  2026-11-18.endive, where both `invoice.paid` and
  `invoice.payment_succeeded` exist; `invoice.paid` also fires for an invoice
  marked paid without a charge, which `amount_paid` then shows as 0). It is
  read from the invoice's subscription metadata snapshot
  (`parent.subscription_details.metadata.orgId`). Subscription events are
  applied exactly as before; the referral step runs after, and never fails the
  webhook. **The Stripe webhook endpoints (test and live) must be subscribed
  to `invoice.paid`**; this PR changes no Stripe setting.
- **The safety net.** A subscription event with status `active` for a
  referred site not yet settled reads that subscription's paid invoices from
  Stripe (read only, the 60-day refund's own reader) and settles on the first
  with money on it.
- **Once, however often it is asked.** Work on one referral takes turns (an
  advisory lock on the referred site); the decision is written before any
  credit; `referral_credits` has a unique index on (referral, side) for
  credits; each Stripe balance transaction has the idempotency key
  `entrisa-referral-<referral id>-<side>`, which is also written in its
  metadata and looked for before making one, so a retry after Stripe's 24
  hours still finds it.
- **The checks, in order.** Any failing one records the referral as not
  eligible with its reason, writes `referral.not_eligible` in both sites, and
  gives no credit and no email:
  1. Not the same organization (also a database check).
  2. The demo site (decision 0049) is never a referrer or a referred site.
  3. The referred owner's email is not any user's email in the referring site
     (lower case; Gmail dots and every `+tag` ignored, googlemail.com as
     gmail.com).
  4. Not the same Stripe customer.
  5. Not the same card: the card fingerprint Stripe keeps on the payment
     method, read at reward time (the subscription's, or the customer's
     default). The referred site's is kept on its referral row; a fingerprint
     is not a card number. If one cannot be read (no card, another kind of
     payment method, Stripe failing) the check is skipped and `card_check` and
     the audit data say so.
  6. Not the same company email domain. **Free email providers are exempt**
     (one list, `FREE_EMAIL_DOMAINS`: gmail.com, yahoo.com, outlook.com,
     hotmail.com, icloud.com, aol.com, live.com, msn.com, proton.me,
     protonmail.com and similar): thousands of unrelated small businesses
     share them, so the same one on both sides says nothing about who controls
     the accounts. The mailbox check above still applies to them.
- **The referrer's side.** After the checks pass, the referred site always
  gets its month. The referrer gets one unless (7) it is **over the cap**: 12
  months earned in the calendar year (UTC), counted from its own
  `referred_sites` under a lock so two referred sites paying at once take
  turns (`referral.cap_reached` in the referrer; its line reads "Paying, no
  credit (yearly limit)"), or (8) **its subscription has ended** (or it has
  none, or its data is gone; `referral.not_eligible` with reason
  `referrer_ended` in the referrer). A month later clawed back by a refund
  still counts toward the cap, so a refund cannot be used to make room.
- **A customer balance credit, never a coupon.** A "one month free" coupon is
  100% off once, which on a yearly plan takes the whole year's invoice
  (decision 0038 says the same about `entrisa_retention_1mo_free`), and a
  coupon is a discount, which the cancel offer's `subscriptionHasDiscount`
  check reads. A negative balance transaction is credit Stripe takes off the
  next invoices on monthly and yearly plans alike, and changes no
  subscription, quantity, trial end, discount, cancellation or portal.
  Neither cancel-offer coupon nor the 60-day refund changes.
- **The amount.** Each side from its own subscription: monthly, the
  subscription's unit amount (an earlier price stays, decision 0067); yearly,
  the yearly unit amount / 12, to the nearest cent ($490 → $40.83). Never
  multiplied by the number of locations. In US dollars, the currency of every
  Entrisa price.
- **When Stripe fails.** A `failed` row with Stripe's error code (never its
  message, which can carry key fragments), `referral.credit_failed`, and the
  referral stays pending (`crediting`). The jobs loop (every 5 minutes) tries
  again from 5 minutes, doubling, at most a day apart, 12 times; then it stops
  and the last audit entry says it gave up, for review. A paid invoice whose
  handling did not finish (a crash) is retried the same way.
- **The 60-day refund (decision 0080).** One hook, after a completed refund in
  the refund route, changes nothing in the refund itself. If the referred site
  is refunded before its reward, the referral becomes not eligible
  (`refunded_before_reward`) and no credit ever comes. After the reward, each
  side's unused credit (the lesser of the credit and the credit still on the
  customer's balance) is taken back with a positive balance transaction
  (`referral.credit_reversed`, a `reversed` row, its own idempotency key);
  credit already used stays, and `referral.refund_after_credit` records how
  much, for review. Never below zero. A Stripe failure retries like a credit.
  If the customer's balance also holds other credit, the reversal can take
  from it up to this credit's amount; small, and recorded.
- **Emails.** When a credit lands, its site's owners get one email each, in
  their language (their host language, English otherwise): the referrer's
  "Your free month is on its way" ("<Referred site> just became a paying
  Entrisa customer, so we added a free month ($49.00) as a credit. Stripe
  takes it off your next invoice.", with the link to Setup → Refer a plant),
  the referred site's "Your free month has been added". Both end with the
  postal footer "Entrisa is a product of Clinker Software LLC, 30 E Broadway,
  Suite 203, Salt Lake City, UT 84111." (the address as #159 defines it, to
  become `COMPANY.mailingAddress` once that is on main). Queued through
  `outbound_emails`, once per credit. Nothing else is sent; no notice of the
  new Terms.
- **Audit.** `referral.code_created`, `referral.attributed` (the owner),
  `referral.rewarded` (side, amount, balance transaction id),
  `referral.not_eligible` (reason), `referral.cap_reached`,
  `referral.credit_failed`, `referral.credit_reversed`,
  `referral.refund_after_credit`; the system is the actor for everything
  after sign-up.
- **Billing stays the owner's (decision 0022).** Nothing here charges,
  discounts or changes a plan by anyone's action: credits come from Stripe's
  own events, and admins only see and share the link.

## Not done here

- No "refer" link in email footers, the visitor screens or the marketing
  site (PR C).
- No admin screen to review referrals that gave up retrying or credit used
  before a refund; the audit log is the record.
