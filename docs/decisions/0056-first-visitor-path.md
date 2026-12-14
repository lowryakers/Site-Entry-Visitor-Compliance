# 0056 The first-visitor path, measured with billing on

**Status: Proposed.** For the owner to accept.

**Problem:** the ten-minute eval runs with billing off, so its owner budget
skips the trial, the Billing screen and Stripe's Checkout that every real
customer goes through. Walked in code (`docs/first-visitor-path.md`), the real
path from sign-up to the poster was 17 actions and 8 screens, and Checkout came
back to Billing, which did not say what to do next.

**Decided:**

- **"Start free trial" on "Your site is ready" goes straight to Checkout** for
  the monthly plan. A second link on the same step, "Prefer yearly (yearly
  price, two months free)?", goes to Checkout for the yearly plan. The step
  shows the monthly price after the trial and that the card is entered on
  Stripe's page, so the price is known before leaving. A failed checkout says
  so on the step, in the Billing page's words. A lapsed site still gets
  "Choose a plan", a link to Billing. Saves one action and one screen.
- **Checkout started there comes back there.** Stripe's success address stays
  `/app/billing?started=1` (set on the server, unchanged). The tab remembers,
  in `sessionStorage`, that Checkout started on "Your site is ready"; back on
  `/app/billing?started=1` the app goes on to `/app/?started=1`. There the
  trial step is shown done and "Print poster" is the filled button at once,
  with "your trial is starting" until Stripe's webhook lands (billing is read
  again a few times, as on Billing). Stripe sends the owner to the success
  address only once the subscription is made, so the step is not shown done
  for a Checkout that did not finish. Without storage, or for any Checkout
  started on Billing, it comes back to Billing as before. Saves one action and
  one screen.
- **"Check your email" says what to look for.** It shows the sender
  (`COMPANY.email`) and the subject, in the email's own words: the welcome
  email's after sign-up, the sign-in email's after "Send the link again" or
  after a sign-in request (whose site name the screen does not know, so it
  ends "…"). For gmail.com and googlemail.com addresses an "Open Gmail" link
  opens a Gmail search for the sender; for outlook.com, hotmail.com and
  live.com, "Open Outlook" opens Outlook on the web. Nothing extra for any
  other domain. Both are at least 44 px tall, open in a new tab and say so to
  screen readers. The browser suite compares the subject shown with the one
  sent, in both languages.
- **The eval measures the billing-on owner too.** A third test in
  `ten-minute.spec.ts` runs the owner's path with billing and Checkout stood in
  for (`apps/web/e2e/billing-double.ts`; Stripe is never called). Checkout is
  one screen and `CHECKOUT_ACTIONS` (its five fields and Subscribe) actions;
  switching to the mail app is one action; the optional logo is left out. Its
  budget is what this record achieves: 15 actions, 6 screens. The billing-off
  budgets are unchanged.
- **What reaches the Checkout stand-in is what Stripe would be asked for.** The
  stand-in runs the request through the API's own `checkoutSessionParams`, so
  the tests check the price id and the trial for each plan.

**Not changed:** `/billing`, `checkoutSessionParams`, the charge sentence
(decision 0042), the success and cancel addresses, and everything in Stripe.

**Rejected:**

- **Changing Stripe's success address per entry point.** It would save the
  in-app hop, but it changes what the server asks Stripe for; the brief keeps
  Stripe-side untouched.
- **Marking the trial done on any `?started=1`.** A typed or bookmarked
  address would then show a trial that never started. Only a Checkout this tab
  started from "Your site is ready" is followed there, and the address is
  cleaned at once, so a reload shows only what billing says.
- **A mail link for work domains** (guessing Google Workspace or Microsoft 365
  from the domain). It would be wrong often enough to cost more than it saves.

**For the owner, no code:** in the Stripe Dashboard, Settings → Payment
methods, turning on Link, Apple Pay and Google Pay for Checkout would let phone
owners pay in one tap instead of six. That is the owner's decision; nothing
here changes Stripe settings.

**To confirm:** the screen names `COMPANY.email` as the sender. Production's
sender is the `EMAIL_FROM` variable (Railway); it should use the same address,
or the screen and the Gmail search point at the wrong one.
