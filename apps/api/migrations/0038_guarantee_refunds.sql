-- The 60-day full refund (decision 0080): what happened, step by step, as
-- evidence. Rows are added, never edited (CLAUDE.md rule 2):
--
--   requested  the owner asked, inside the window. One per organization, ever:
--              a second request finds this row and finishes or repeats the first.
--   refunded   one Stripe refund of one invoice payment, with its amount and
--              Stripe's refund id. One row per Stripe refund.
--   failed     a step Stripe refused (a refund or the cancellation), with
--              Stripe's error code, never its message. Retrying is safe.
--   completed  every payment refunded and the subscription cancelled. One per
--              organization; its amount is the total refunded.
CREATE TABLE guarantee_refund_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  kind text NOT NULL CHECK (kind IN ('requested', 'refunded', 'failed', 'completed')),
  invoice_id text CHECK (invoice_id ~ '^in_[A-Za-z0-9]+$'),
  stripe_refund_id text CHECK (stripe_refund_id ~ '^re_[A-Za-z0-9]+$'),
  amount_cents int CHECK (amount_cents >= 0),
  error_code text CHECK (length(error_code) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    kind <> 'refunded'
    OR (invoice_id IS NOT NULL AND stripe_refund_id IS NOT NULL AND amount_cents > 0)
  ),
  CHECK (kind <> 'completed' OR amount_cents IS NOT NULL)
);
CREATE UNIQUE INDEX guarantee_refund_requested_once
  ON guarantee_refund_events (org_id) WHERE kind = 'requested';
CREATE UNIQUE INDEX guarantee_refund_completed_once
  ON guarantee_refund_events (org_id) WHERE kind = 'completed';
CREATE UNIQUE INDEX guarantee_refund_stripe_refund_once
  ON guarantee_refund_events (stripe_refund_id) WHERE kind = 'refunded';
SELECT app.enable_tenant_rls('guarantee_refund_events');
SELECT app.make_append_only('guarantee_refund_events');
