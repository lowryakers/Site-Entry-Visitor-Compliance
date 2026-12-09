# 0037 A cancel_at date is a scheduled cancellation

**Decided:** a subscription event with Stripe's `cancel_at` set is a plan set
to end, the same as `cancel_at_period_end`. The webhook adapter stores
`cancel_at_period_end = cancel_at_period_end OR cancel_at IS NOT NULL`, and the
date itself in a new `subscriptions.cancel_at` column (migration 0016).

**Why:** cancelling a trial in Stripe's Customer Portal (checked live,
December 9, 2026, API version 2026-11-18) sends
`customer.subscription.updated` with `status: trialing`,
`cancel_at_period_end: false`, `cancel_at` set to the trial's end and
`cancellation_details.reason: cancellation_requested`. Reading only
`cancel_at_period_end`, the Billing page still promised a first charge of $39,
and the lead follow-up still treated the trial as running and sent trial
nudges.

- **Billing page:** a plan set to end never shows the first-charge or renewal
  line. It says "Your plan ends {date}. You won't be charged." (Spanish too),
  with the date taken from `cancel_at`, else the trial's end, else the
  period's end. That covers trials and paid plans alike.
- **Lead follow-up:** no change to the rules or the signals function. They
  read `cancel_at_period_end`, which is now true for these trials, so the
  trial counts as not running and no trial nudge goes out.
- **Staff** still see only the status (decision 0026): `cancelAt` is left out
  of their billing state, like the plan's other dates.

**Back to Billing after cancelling:** the owner gets a "Cancel plan" text
button under "Manage card, plan or cancellation" while the plan is live and
not already set to end. It opens Stripe's portal straight on cancelling the
stored subscription (`flow_data.type: subscription_cancel`), and Stripe sends
the owner back to `/app/billing?cancelled=1`. That page confirms the
cancellation and reads billing again every 2 seconds, up to five times, until
the webhook shows it. The Billing page also reads billing again whenever the
tab regains focus or becomes visible. The manage button is unchanged and still
returns to `/app/billing`.
