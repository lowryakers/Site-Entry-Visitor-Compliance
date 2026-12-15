# 0084 "Payment method", not "card"; Terms 2026-12-6

**Status: Accepted (owner, December 14, 2026).**

Amends the wording of decision 0042 (the Checkout charge sentence) and of
decision 0080 (the refund's done screen and email). Everything else in both
stands.

## Why

Stripe Checkout can take Link, Apple Pay, Google Pay and US bank accounts
(ACH) as well as cards. "Your card is charged" and "a card is required" are
wrong for a site that pays by bank account, and a refund to a bank account does
not "show on your card".

## The words

Wherever the copy is about how a site pays, "card" becomes "payment method"
("tarjeta" becomes "método de pago"):

- The charge sentence: Stripe Checkout above Subscribe (`checkout-text.ts`),
  sign-up (`signup.charge`) and Billing during the trial
  (`billing.firstCharge`): "…your payment method is charged $49…" / "…se
  cobrará a su método de pago $49…".
- The refund done screen (`refund.doneStatement`) and refund email: "It usually
  shows on your statement in 5 to 10 business days." / "Suele aparecer en su
  estado de cuenta en 5 a 10 días hábiles." (owner reviewed the Spanish).
- "A payment method is required to start the free trial" on the home page
  (pricing paragraph and FAQ), solutions, compare, the comparison matrix, the
  cost guide, plain terms and llms.txt.
- Billing: "Add a payment method now", "You'll enter your payment method on
  Stripe's page", "update your payment method", "Manage payment method,
  invoices and plan" / "Administrar método de pago, facturas y plan", and the
  note under that button.

The Checkout sentence keeps its 1200-character limit and says nothing about a
refund. The front page's pricing paragraph is text the payment processor
reviewed; its locked copy (`test/api/fixtures/stripe-reviewed.html`) and the
byte-for-byte front page and llms.txt fixtures change with it, on purpose, by
the same words only.

Left as "card": statements about data, not about how to pay ("Stripe holds card
numbers", "We do not see or store your full card number"), Stripe's own pages,
code comments, and non-payment uses (industry cards, share cards).

## Terms 2026-12-6

The phrases were in the Terms in force (2026-12-5), so the change is a new
version, **2026-12-6**, effective December 16, 2026 (owner confirmed). Only the
version line and the Free trial paragraph of section 3 differ; 2026-12-5 stays
on file unchanged. The Privacy Policy did not have the phrases and is
unchanged.

The change clause in 2026-12-5 (section 10) says: "We may update these terms. We
will give at least 30 days' notice of changes that materially affect you, by
email or in Entrisa." Notice is required for material changes only. This one
names more ways to pay and takes no right away.
