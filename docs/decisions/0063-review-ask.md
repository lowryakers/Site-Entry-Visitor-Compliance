# 0063 Ask owners for a G2 review in the app (off by default)

**Status: Proposed.** For the owner to accept.

**Problem:** Plants looking for visitor sign-in software read G2. A listing with
no reviews does little. The people best placed to write one are owners whose
site has been running for a while, and the only place we reliably meet them is
the staff app.

**Decided:**

- **Off unless both settings are set.** `REVIEW_ASK_ENABLED` (default `false`)
  and `REVIEW_ASK_URL` (the G2 listing, `https://` only, checked in
  `config.ts`; empty or unset counts as off). Without both, `GET
/api/review-ask` always answers `{ show: false }` without touching the
  database, `POST` is a 404, and nothing renders. Nothing is scheduled: there
  is no job and no email. The banner is worked out on each load of On site.
  Only the browser suite's `playwright.config.ts` and the API tests turn it on.
- **Who.** The account owner: the `owner` role in `users` (decision 0022).
  "Account" is the organization. Admins, staff, visitors, carriers and the
  demo site never see it. Both routes are `user` routes with `roles: ['owner']`
  and response schemas, and the POST is same-origin like every change.
- **When.** All of these, checked server-side in `reviewAskDecision`
  (`apps/api/src/domain/review-ask.ts`), which the page never second-guesses:
  - **Live 21+ days.** With billing on, counted from the subscription's start,
    trial included: the first billing event Stripe sent the site
    (`min(billing_events.received_at)`), which is when its QR code first went
    live. Not the organization's creation, because an account can sit for
    months before subscribing, and "live" means visitors can sign in. Read
    only: no billing code or column changes. With billing off (development,
    tests) there is no subscription, so it counts from the organization's
    creation.
  - **25+ completed check-ins:** rows in `visits`. A visitor stopped by a
    screening answer never gets a visit row (only an audit entry,
    `visit.blocked`), so refusals don't count. Records imported from a
    previous system (decision 0060) are not visits and don't count either.
    The count stops at 25, so it never scans a busy site's whole history.
  - **A paid plan in good standing:** subscription status `active` only.
    `trialing` never qualifies, however long. `past_due` and `unpaid` are an
    open billing problem. `canceled`, `paused` and the `incomplete` states have
    the QR code off, so they don't qualify either. A plan set to cancel at the
    period's end still qualifies: excluding unhappy customers would be the kind
    of sentiment gate G2 forbids. With billing off none of this applies, and
    only the other rules decide (tested both ways).
- **How.** One banner at the top of On site, the owner's dashboard: "Is Entrisa
  working for you? A short review on G2 helps other plants find us." with
  "Leave a review" (a link opening `REVIEW_ASK_URL` in a new tab, `noopener`,
  announced as opening a new tab) and "Not now". Both are 48px tall, the
  staff app's touch size, above the 44px asked for, with the staff app's 3px
  focus ring. The banner sits in a `role="status"` polite live region that is
  on the page from the start and filled once, so it is announced once. Escape
  inside the banner is "Not now". When it goes, focus moves to the screen's
  title. Strings are in `staff-en.ts` and `staff-es.ts`, so a visitor's phone
  never loads them. The ten-minute setup's budgets don't change: a new owner
  never qualifies.
- **The owner's answers, per account.** A new tenant table, `review_asks`
  (migration 0029), one row per organization: `dismissals`, `hidden_until`,
  `clicked_at`. "Not now" hides it for 60 days. A second "Not now", or one
  click on "Leave a review", ends it for good. An answer counts only while the
  banner is showing, with the row locked first, so a double tap or a second tab
  counts once. Each answer is in the audit log (`review_ask.dismissed` with
  the count, `review_ask.clicked`), the pattern for owner actions. The row is a
  preference, not evidence, so it isn't append-only, and it goes when the
  organization is deleted, like every tenant table.
- **G2's rules.** No email, no incentive, no reward, and no star rating or
  "are you happy?" question first. Every eligible owner is asked the same way,
  and nothing reads how they feel about Entrisa.

**Rejected:**

- Counting "live" from the organization's creation with billing on: it counts
  time before the site could take a visitor.
- Adding a `started_at` column to `subscriptions`: it would change the billing
  code paths for one banner. The first billing event already records the start.
- An email ask: G2 allows it, but the brief rules it out, and an in-app ask
  reaches the owner while they are using the product.
- Asking admins too: they may not be the buyer, and the brief says owner only.
- Hiding the banner from owners whose plan is set to cancel: see "G2's rules".

**Open:** The Spanish copy needs a native speaker's read. `REVIEW_ASK_URL`
stays empty until the G2 listing exists.
