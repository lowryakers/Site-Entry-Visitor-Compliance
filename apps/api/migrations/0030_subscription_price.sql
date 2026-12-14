-- What each subscription is charged per location, in cents, as Stripe last
-- reported it (decision 0067). The price went from $39 / $390 to $49 / $490;
-- a site that subscribed earlier keeps its price, so the Billing page shows the
-- amount stored here rather than today's published price, and the plan is read
-- from the price's billing interval, never from a price id.
ALTER TABLE subscriptions
  ADD COLUMN unit_amount_cents int CHECK (unit_amount_cents > 0);

-- Every subscription that exists before this migration was created at the old
-- prices ($39 a month, $390 a year): no checkout could charge anything else.
-- The next webhook for each replaces this with the amount Stripe reports.
--
-- Row-level security is forced on every tenant table, so the owner running
-- this sees no rows without a tenant set: it is lifted for this one statement
-- and forced again before the migration's transaction commits.
ALTER TABLE subscriptions NO FORCE ROW LEVEL SECURITY;
UPDATE subscriptions
SET unit_amount_cents = CASE plan WHEN 'monthly' THEN 3900 WHEN 'yearly' THEN 39000 END
WHERE unit_amount_cents IS NULL AND plan IS NOT NULL;
ALTER TABLE subscriptions FORCE ROW LEVEL SECURITY;
