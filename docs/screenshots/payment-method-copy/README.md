# "Payment method", not "card" (decision 0084)

English and Spanish. Billing and the refund are stubbed the way the browser
suite stubs them.

- `*-billing-new-*`: before the trial ("Add a payment method now", "You'll
  enter your payment method on Stripe's page").
- `*-billing-trial-*`: during the trial (`billing.firstCharge`, "Manage payment
  method, invoices and plan" and the note under it).
- `*-billing-pastdue-*`: a failed payment ("update your payment method").
- `*-pricing-home-en`, `*-pricing-faq-en`: the front page's pricing section and
  FAQ (English only; the front page has no Spanish version).
- `*-cost-guide-en`, `*-cost-guide-es`: the cost guide's free-plan answer, the
  Spanish public pricing text.
- `*-signup-charge-*`: sign-up (`signup.charge`).
- `*-refund-done-*`: the refund done screen (`refund.doneStatement`).

Devices:

- `phone-android-*`: Playwright's Pixel 7 (Chromium).
- `tablet-kiosk-*`: Playwright's Galaxy Tab S4 landscape (Chromium).
- `iphone14-chromium-*`: **Chromium** at the iPhone 14 viewport (390×844),
  taken locally. Not WebKit and not Safari; CI's phone-iphone job is the
  WebKit run.

Stripe Checkout's own page (the sentence from `checkout-text.ts`) is not here:
it is Stripe's page, and the exact text is pinned by
`apps/api/test/unit/checkout-params.test.ts`.
