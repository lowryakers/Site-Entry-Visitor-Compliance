# 0041 Cancelling goes through Entrisa; keeping a plan needs no portal

**What happened (December 10, 2026, Mountain time):**

1. At 11:13:06 the owner clicked "Manage card, plan or cancellation" on
   Billing (`POST /api/billing/portal`). That opens Stripe's plain portal
   overview.
2. In the portal he took a scheduled cancellation off (webhook
   `customer.subscription.updated` at 11:13:36).
3. He then clicked Stripe's own Cancel button (a second webhook at 11:13:45)
   and stayed on Stripe's page.

Entrisa's reason step (decision 0038) was never reached: there was no
`POST /api/billing/portal/cancel` in the logs. The guarded cancel flow itself
worked as designed. The plain portal was a second, unguarded way to cancel.

**Decided:**

- **Keep a plan from Billing.** When a live plan is set to end, the owner sees
  "Keep my plan" where "Cancel plan" would be. It calls
  `POST /api/billing/resume` (owner only, 10 a minute). That route sets
  `cancel_at_period_end` back to false and clears `cancel_at` (how a cancelled
  trial looks, decision 0037) with `subscriptions.update`, writing only what
  is set. It is audited as `billing.resumed`. The local subscription row is
  not written: Stripe's webhook updates it, and Billing reads it again, every
  2 seconds up to five times. This is the app's first write to a
  subscription, so a restricted key needs Subscriptions: Write
  (`docs/deploy.md`).
- **A separate portal configuration for "manage".** With
  `STRIPE_PORTAL_CONFIGURATION_MANAGE` set, the plain portal uses a copy of
  the default configuration with cancelling turned off. The cancel flow never
  sends it, so it keeps the default, where cancelling is on. Missing means the
  default, as before. Still to check in Stripe: whether Stripe's
  "Renew"/"Don't cancel" button also disappears when cancelling is off. That
  is one reason "Keep my plan" exists in the app.
- **The manage button is renamed** "Manage card, invoices and plan" ("Administrar
  tarjeta, facturas y plan"), so it no longer invites cancelling there.
- **Back from the portal.** The plain portal's return address is
  `/app/billing?returned=portal`. Billing reads that once, removes it from the
  address, reads billing again, and shows one notice:
  - a plan set to end: "Your plan ends {date}. You won't be charged.";
  - a live plan: "Your plan is active."

  Stripe returns a customer on its own only after a completed flow; from the
  plain portal they come back through its "Return to Entrisa" link.

**Unchanged:** the cancel flow, its reason step and its `?cancelled=1` notices
(decisions 0037, 0038).
