# "Your payment method is charged" (decision 0082)

Sign-up (`signup.charge`), Billing during the trial (`billing.firstCharge`) and
the refund done screen (`refund.doneStatement`), in English and Spanish.
Billing and the refund are stubbed the way the browser suite stubs them.

- `phone-android-*`: Playwright's Pixel 7 (Chromium).
- `tablet-kiosk-*`: Playwright's Galaxy Tab S4 landscape (Chromium).
- `iphone14-chromium-*`: **Chromium** at the iPhone 14 viewport (390×844),
  taken locally. Not WebKit and not Safari; CI's phone-iphone job is the
  WebKit run.

Stripe Checkout's own page (the sentence from `checkout-text.ts`) is not here:
it is Stripe's page, and the exact text is pinned by
`apps/api/test/unit/checkout-params.test.ts`.
