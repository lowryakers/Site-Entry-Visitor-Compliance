-- Per-location permissions (decision 0106). An admin or staff member can be
-- given some of a site's locations instead of all of them.
--
-- user_locations: one row per person and location they may see. No rows for
-- a person means every location, which is how everyone starts and how a site
-- with one location always behaves. Owners and the Entrisa helper are never
-- scoped; the API ignores rows for them (domain/location-scope.ts).
--
-- The scope itself is enforced here, not by each query remembering it. For a
-- scoped person's request the API sets `app.location_ids` for that
-- transaction (withTenant, set_config(..., true)), and a RESTRICTIVE policy on
-- each table that holds a location's records hides the other locations' rows.
-- A restrictive policy is ANDed with tenant_isolation, so it can only ever
-- narrow what an org sees, never widen it. With the setting unset (every
-- visitor, kiosk, job and unscoped person) the policies match every row, as
-- before this migration.
--
-- Forward only. To undo it, a later migration would drop the policies, the
-- two functions and the table.

CREATE TABLE user_locations (
  org_id uuid NOT NULL REFERENCES organizations (id),
  user_id uuid NOT NULL,
  location_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, location_id),
  FOREIGN KEY (org_id, user_id) REFERENCES users (org_id, id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id)
);
CREATE INDEX user_locations_location ON user_locations (org_id, location_id);
SELECT app.enable_tenant_rls('user_locations');

-- The locations this transaction may see: NULL for all of them.
CREATE FUNCTION app.location_scope() RETURNS uuid[]
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.location_ids', true), '')::uuid[] $$;

CREATE FUNCTION app.in_location_scope(location uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT app.location_scope() IS NULL OR location = ANY (app.location_scope()) $$;

-- Each table whose rows belong to one location.
CREATE POLICY location_scope ON visits AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
CREATE POLICY location_scope ON entry_points AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
CREATE POLICY location_scope ON invites AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
CREATE POLICY location_scope ON bookings AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
CREATE POLICY location_scope ON paper_sheets AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
CREATE POLICY location_scope ON previous_records AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
CREATE POLICY location_scope ON pending_uploads AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
-- Contractor certificate emails (decision 0099): each link and opt-out is for
-- one location. Read today by the visitor's link and the job alone (no scope).
CREATE POLICY location_scope ON certificate_links AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
CREATE POLICY location_scope ON certificate_email_opt_outs AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
-- A roll call is one list for the whole site (decision 0018); each person on
-- it is at the location of their visit. The subquery reads visits under that
-- table's own policies, so a scoped person sees the people at their locations.
CREATE POLICY location_scope ON roll_call_people AS RESTRICTIVE
  USING (
    app.location_scope() IS NULL
    OR EXISTS (SELECT 1 FROM visits v WHERE v.id = roll_call_people.visit_id)
  );
