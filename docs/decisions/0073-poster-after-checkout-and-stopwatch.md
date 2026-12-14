# 0073 Checkout lands on the poster, and a stopwatch on the setup evals

**Status: Accepted (owner, December 14, 2026).**

Builds on decision 0056 (the first-visitor path with billing on) and 0012
(fewest clicks). Supersedes 0056's "Checkout started there comes back there".

**Problem:** after decision 0056, Checkout started from "Your site is ready"
came back to "Your site is ready", where the one thing left to do was tap
"Print poster". That tap and that screen did nothing for the owner. And the
evals count actions and screens, but nothing in them says how long the app
makes a person wait.

**Decided:**

- **Checkout started on "Your site is ready" lands on the poster.** When the
  owner taps "Start free trial", the tab remembers the QR code whose poster is
  next (`sessionStorage`, as before). Stripe's success address is unchanged
  (`/app/billing?started=1`, set on the server); back there, the app goes on
  to `/app/qr/<id>/poster`. "Your trial has started" and "Print this poster
  and put it up at the entrance." are at the top, above "Print poster", and
  are not printed. A site with no QR code to print comes back to "Your site
  is ready", as in 0056. A Checkout started on Billing, or a tab without
  storage, comes back to Billing, as before.
- **The note is for that arrival alone.** It is read from the history state
  the app sets when it follows Checkout back, then cleared: a typed,
  bookmarked or reloaded poster address never says a trial started.
- **Until Stripe's webhook lands, "Your site is ready" still shows the trial
  done.** The poster page reads billing again a few times, as "Your site is
  ready" did. If the owner opens "Your site is ready" before the webhook
  lands, it shows the trial step done with "your trial is starting", not
  "Start free trial" again. Without this, a second tap could start a second
  Checkout. This lasts until the page is reloaded; after a reload, the page
  shows what billing says and nothing more.
- **The billing-on budget goes down** to `8 + CHECKOUT_ACTIONS` actions and 5
  screens (was `9 + CHECKOUT_ACTIONS` and 6). It is what the eval measures on
  every device.
- **Payment methods stay with the Stripe Dashboard.** `checkoutSessionParams`
  sets no `payment_method_types` (it never did) and no
  `payment_method_configuration`, so Checkout offers what is turned on in
  Settings → Payment methods; Link, Apple Pay and Google Pay show once the
  owner turns them on there. Managed Payments stays off on every session. A
  unit test holds both, for every plan, language and trial.
- **A stopwatch on the two first-visitor evals** (billing off: sign-up to the
  first visitor's pass; billing on: sign-up to the poster). Each step's wall
  time is recorded on each device project and printed as a table (also
  attached to the report). Steps are `load` (a page load, a redirect, a
  submit, until the next screen shows), `mail` (the emailed link arriving in
  the test mailbox) or `typing` (filling a field, choosing an option). `load`
  and `mail` are the app's waits and are counted; `typing` is not, since a
  script types in milliseconds and a person at their own pace. Playwright's
  own wait for a quiet page (half a second without a request) is in the wall
  time and not counted. The eval fails if the counted waits add up to more
  than 60 seconds.
- **People are timed by hand**, five of them, from the homepage to the first
  visitor signed in: `docs/timing-with-people.md`.

**What the stopwatch does not measure:** Stripe's own Checkout page (a stand-in
in the browser suites; Stripe is never called), real email delivery (the test
mailbox is the API's log, so the link arrives at once), and the network
between a phone and production. The people timing covers those.

**Rejected:**

- **Changing Stripe's success address to the poster.** It would save the
  in-app hop, but the server would need the QR code id before Checkout and a
  second success path; 0056 kept Stripe-side untouched for the same reason.
- **Counting typing at a typing speed.** It would turn the eval into a
  guess about people. The people timing measures it for real.
- **A per-step time limit.** One slow step on a busy CI runner would fail the
  suite for nothing a person would notice; the total is what a person feels.

**For the owner, no code:** in the Stripe Dashboard, Settings → Payment
methods, turn on Link, Apple Pay and Google Pay for Checkout. Nothing here
changes Stripe settings.
