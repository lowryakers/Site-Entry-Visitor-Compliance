-- Why an owner cancelled, and the retention coupon Stripe's cancel page was
-- asked to offer, if any (decision 0038). One row each time an owner goes from
-- "Cancel plan" to Stripe. A coupon row counts toward the 12-month limit once
-- it is shown, whether or not it is redeemed.
CREATE TABLE retention_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  reason text NOT NULL CHECK (
    reason IN ('too_expensive', 'not_using', 'temporary', 'missing_feature', 'switching', 'other')
  ),
  -- Only for missing_feature, switching and other.
  note text CHECK (note IS NULL OR length(note) <= 1000),
  plan text CHECK (plan IN ('monthly', 'yearly')),
  trialing boolean NOT NULL,
  -- The coupon id passed to Stripe; NULL when none was offered.
  coupon text CHECK (coupon IS NULL OR length(coupon) <= 255),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE INDEX retention_events_org_time ON retention_events (org_id, created_at);
SELECT app.enable_tenant_rls('retention_events');
