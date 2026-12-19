-- The discount on the site's subscription, if any (decision 0104): what a
-- Stripe promotion code or coupon takes off, for the Billing page. Stripe's
-- subscription events carry only the discount's id, so the webhook reads the
-- discount from Stripe and stores these facts with the rest of the row, under
-- the same last_event_at guard: an older event never brings a discount back.
-- Billing hides one whose end has passed even before Stripe's next event.
--
-- All NULL when there is no discount. Otherwise a duration, and exactly one of
-- a percent or an amount off (in cents, US dollars like the prices).
-- discount_name is the coupon's name, or else the promotion code.
-- discount_ends_at is NULL for a discount that lasts as long as the plan
-- (forever) or applies to one charge (once).
--
-- Forward only. To undo it, a later migration would drop the constraint and
-- the five columns.

ALTER TABLE subscriptions
  ADD COLUMN discount_name text,
  ADD COLUMN discount_percent_off double precision,
  ADD COLUMN discount_amount_off_cents integer,
  ADD COLUMN discount_duration text,
  ADD COLUMN discount_ends_at timestamptz,
  ADD CONSTRAINT subscriptions_discount_shape CHECK (
    (discount_duration IS NULL
      AND discount_name IS NULL
      AND discount_percent_off IS NULL
      AND discount_amount_off_cents IS NULL
      AND discount_ends_at IS NULL)
    OR (discount_duration IN ('forever', 'once', 'repeating')
      AND (discount_percent_off IS NULL) <> (discount_amount_off_cents IS NULL)
      AND (discount_percent_off IS NULL OR (discount_percent_off > 0 AND discount_percent_off <= 100))
      AND (discount_amount_off_cents IS NULL OR discount_amount_off_cents > 0))
  );
