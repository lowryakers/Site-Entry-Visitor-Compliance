-- When Stripe will end the subscription, if a cancellation is scheduled
-- (decision 0037). Cancelling a trial in Stripe's portal sets cancel_at to the
-- trial's end and leaves cancel_at_period_end false, so cancel_at is the date
-- the Billing page shows and the reason cancel_at_period_end is stored true.
-- NULL when nothing is scheduled.
ALTER TABLE subscriptions ADD COLUMN cancel_at timestamptz;
