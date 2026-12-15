# 0082 "Your payment method is charged", Terms 2026-12-6

**Status: Accepted (owner, December 14, 2026).**

Amends the wording of decision 0042 (the Checkout charge sentence) and of
decision 0080 (the refund's done screen and email). Everything else in both
stands.

## Why

Stripe Checkout can take Link, Apple Pay, Google Pay and US bank accounts
(ACH) as well as cards. "Your card is charged" is wrong for a site that pays by
bank account, and a refund to a bank account does not "show on your card".

## The words

| Where                                                                     | English                                                        | Spanish                                                                               |
| ------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Checkout, above Subscribe (`checkout-text.ts`), sign-up (`signup.charge`) | "…your payment method is charged $49…"                         | "…se cobrará a su método de pago $49…"                                                |
| Billing, during the trial (`billing.firstCharge`)                         | "Your payment method is charged $49 on {date}…"                | "Se cobrarán $49 a su método de pago el {date}…"                                      |
| Refund done screen (`refund.doneStatement`) and refund email              | "It usually shows on your statement in 5 to 10 business days." | "Suele aparecer en su estado de cuenta en 5 a 10 días hábiles." (needs a native read) |
| Terms, section 3, Free trial                                              | "…your payment method is charged for the plan you chose…"      | (the Terms are English only)                                                          |

The Checkout sentence keeps its 1200-character limit and says nothing about a
refund.

## Terms

The phrase was in the Terms in force (2026-12-5), so the change is a new
version, **2026-12-6**, effective December 16, 2026: that one sentence and the
version line differ; 2026-12-5 stays on file unchanged. The Privacy Policy did
not have the phrase and is unchanged.

## Not changed here

Other copy still says "card" where a payment method of any kind would do: "A
card is required to start the free trial" (Terms section 3, home page, pricing,
solutions, compare, cost guide, plain terms, llms.txt), "Add a card now",
"You'll enter your card on Stripe's page", "update your card" and "Manage card,
invoices and plan". The owner's decision named the charge sentence only; those
are left for a separate decision.
