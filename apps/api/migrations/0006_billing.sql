-- Billing: one subscription per organization, kept in step with Stripe by
-- signed webhooks, and the webhook events already handled (so a retried
-- delivery is never applied twice).

CREATE TABLE subscriptions (
  org_id uuid PRIMARY KEY REFERENCES organizations (id),
  stripe_customer_id text NOT NULL,
  stripe_subscription_id text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN (
    'incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused')),
  plan text CHECK (plan IN ('monthly', 'yearly')),
  quantity int NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  trial_end timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  -- When Stripe created the event this row reflects. Webhooks can arrive out
  -- of order; an older event never overwrites a newer state.
  last_event_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_rls('subscriptions');

CREATE TABLE billing_events (
  stripe_event_id text PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations (id),
  type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_rls('billing_events');
SELECT app.make_append_only('billing_events');
