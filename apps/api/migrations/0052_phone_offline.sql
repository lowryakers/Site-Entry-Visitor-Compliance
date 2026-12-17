-- Forward only, like every migration here.
--
-- A second visit and a sign-out with no signal on a visitor's own phone
-- (decision 0093). A sign-in kept on the phone arrives as a kiosk's does
-- (migration 0045). A sign-out kept on the phone closes the visit when the
-- server receives it (signed_out_at is the server's time, so every list stays
-- in order), with the phone's clock when the visitor tapped Sign out beside
-- it. Written once, with the sign-out.

ALTER TABLE visits
  ADD COLUMN offline_signed_out_at timestamptz,
  ADD CONSTRAINT visits_offline_sign_out CHECK (
    offline_signed_out_at IS NULL OR signed_out_at IS NOT NULL
  );

-- As 0002, with the phone's time of a kept sign-out among what closing a visit sets.
CREATE OR REPLACE FUNCTION app.guard_visit_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF OLD.signed_out_at IS NOT NULL THEN
    RAISE EXCEPTION 'visit % is already closed', OLD.id USING ERRCODE = 'SEA02';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['signed_out_at', 'signed_out_method', 'signed_out_by', 'offline_signed_out_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['signed_out_at', 'signed_out_method', 'signed_out_by', 'offline_signed_out_at']) THEN
    RAISE EXCEPTION 'only the sign-out of visit % may change', OLD.id USING ERRCODE = 'SEA02';
  END IF;
  RETURN NEW;
END
$$;
