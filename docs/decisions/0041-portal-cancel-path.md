# 0041 Cancelling goes through Entrisa; keeping a plan needs no portal

**What happened (December 10, 2026, Mountain time):**

1. At 11:13:06 the owner clicked "Manage card, plan or cancellation" on
   Billing (`POST /api/billing/portal`). That opens Stripe's plain portal
   overview.
2. In the portal the owner took a scheduled cancellation off (webhook
   `customer.subscription.updated` at 11:13:36).
3. The owner then clicked Stripe's own Cancel button (a second webhook at 11:13:45)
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
  is set. It is audited as `billing.resumed`, only when Stripe actually
  changed something (a repeat click writes nothing). A subscription Stripe
  has already ended (`canceled`, `incomplete_expired`) is refused with "This
  plan has ended." and nothing is written. The local subscription row is
  not written: Stripe's webhook updates it, and Billing reads it again, every
  2 seconds up to five times. This is the app's first write to a
  subscription, so a restricted key needs Subscriptions: Write
  (`docs/deploy.md`).
- **A separate portal configuration for "manage", made by the app.** The
  plain portal uses a configuration without cancelling. The app finds it by
  its metadata (`purpose=manage_no_cancel`) or, if there is none, creates it
  once from the account's default configuration, which is the template and is
  never edited or deleted. It copies the default's business profile, return
  address and customer settings; keeps card updates, invoice history and plan
  switching as the default has it (its allowed updates, proration and trial
  behaviour; quantity always allowed when a plan's quantity is adjustable,
  which Stripe requires); turns
  cancelling off. The id is remembered after the first success, concurrent
  requests share one lookup, and a failure is not remembered. If Stripe
  refuses, the error is logged and the portal opens on the default, so card
  and invoices still work. `STRIPE_PORTAL_CONFIGURATION_MANAGE` remains only
  as an optional override. Nobody creates it by hand: Stripe's live
  Workbench is read-only for the owner. The cancel flow never sends a
  configuration, so it keeps the default, where cancelling is on. A
  restricted key needs Billing portal sessions Write, Customer portal
  configuration Read and Write, and Subscriptions Write. Still to check in Stripe: whether Stripe's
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
