# 0042 Stripe's Checkout says the card is charged after the trial

**Decided (December 10, 2026, by the owner):** when the plan starts with the
free trial, Stripe's Checkout page shows one line above the Subscribe button
(`custom_text.submit.message`):

- English: "After your 14-day free trial, your card is charged $39 per location
  every month until you cancel. You can cancel any time on the Billing page in
  Entrisa." For the yearly plan, "$390 per location every year".
- Spanish: "Después de su prueba gratuita de 14 días, se cobrará a su tarjeta
  $39 por ubicación cada mes hasta que cancele. Puede cancelar en cualquier
  momento en la página de facturación de Entrisa." For the yearly plan, "$390
  por ubicación cada año".

The prices and the trial length come from `PRICES` and the trial setting, never
typed in.

**Why:** a plain statement of automatic renewal at the moment of paying. The
sign-up screen says the same before the trial starts (decision 0040).

- **Only with a trial.** A site that already had a subscription pays from the
  start (decision 0022's one-trial rule); its Checkout shows no custom line.
- **The language follows the app.** Billing sends the staff language with the
  plan (`CheckoutRequest.language`, English when missing). Checkout is created
  with that `locale`, so Stripe's own page and the line match.
- **Nothing else changes:** prices, trial length, quantity, payment-method
  collection and the success and cancel addresses are as before.
