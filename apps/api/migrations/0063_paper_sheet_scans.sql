-- Forward only, like every migration here. To undo it, a later migration
-- drops the three tables.
--
-- Reading the names on a paper sheet (decision 0110). An owner or admin asks
-- for a sheet already added (decision 0087) to be read with AI (decision
-- 0108), checks what was read beside the sheet itself, and confirms the rows.
-- Like the sheet, the rows are kept apart from signed evidence (decisions
-- 0060, 0087): never a visit, a roll-call entry, a count, a search result
-- outside Paper sheets, a webhook or a row in the visit exports. The audit
-- packet lists confirmed rows in their own appendix, "Scanned paper records —
-- not digitally signed".
--
-- paper_sheets is sealed and append-only, so it is not changed: everything
-- here points at it. Every row belongs to the sheet's own location (the
-- site's first, decision 0106) and goes when the sheet goes: the sheet purge
-- below removes them first, and app.delete_organization removes every table.
-- Not ON DELETE CASCADE: a cascade runs as the table's owner, which the
-- append-only trigger refuses even during a purge (0011 lets app_resolver
-- alone delete), so a cascade would stop the purge instead.

-- ── What was read ───────────────────────────────────────────────────────────
-- One reading that came back usable: the rows as read, each field with its
-- value and whether it was clear, unclear or blank on the sheet. An unclear
-- field's value is always null: nothing is guessed. Screening or health
-- columns are never asked for, and anything the reply holds besides the six
-- fields is dropped before this row is written (decision 0021). A reading is
-- only a proposal: nothing here is a record until the site confirms it.
-- A reading that failed, was over a cap or had AI off writes nothing here; its
-- ai_usage row says "failed" or "capped" (decision 0108).
CREATE TABLE paper_sheet_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  paper_sheet_id uuid NOT NULL,
  rows jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'array' AND jsonb_array_length(rows) <= 100),
  read_by uuid NOT NULL,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, paper_sheet_id) REFERENCES paper_sheets (org_id, id),
  FOREIGN KEY (org_id, read_by) REFERENCES users (org_id, id)
);
CREATE INDEX paper_sheet_readings_sheet ON paper_sheet_readings (org_id, paper_sheet_id, read_at);
SELECT app.enable_tenant_rls('paper_sheet_readings');
SELECT app.make_append_only('paper_sheet_readings');
CREATE POLICY location_scope ON paper_sheet_readings AS RESTRICTIVE
  USING (app.in_location_scope(location_id));

-- ── What the site confirmed ─────────────────────────────────────────────────
-- Each time the site confirms a sheet's rows, one confirmation and its rows
-- are added. A correction later is a new confirmation with all its rows; the
-- latest is the sheet's current set. Nothing is ever edited (CLAUDE.md rule 2),
-- so what a packet printed can always be found again.
CREATE TABLE paper_sheet_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  paper_sheet_id uuid NOT NULL,
  -- The reading it started from, if any.
  reading_id uuid,
  row_count int NOT NULL CHECK (row_count BETWEEN 0 AND 100),
  confirmed_by uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, paper_sheet_id) REFERENCES paper_sheets (org_id, id),
  FOREIGN KEY (org_id, reading_id) REFERENCES paper_sheet_readings (org_id, id),
  FOREIGN KEY (org_id, confirmed_by) REFERENCES users (org_id, id)
);
CREATE INDEX paper_sheet_confirmations_sheet
  ON paper_sheet_confirmations (org_id, paper_sheet_id, confirmed_at);
SELECT app.enable_tenant_rls('paper_sheet_confirmations');
SELECT app.make_append_only('paper_sheet_confirmations');
CREATE POLICY location_scope ON paper_sheet_confirmations AS RESTRICTIVE
  USING (app.in_location_scope(location_id));

-- One row of a confirmed set, as the site confirmed it. Plain text: the times
-- as written on the sheet ("8:15", "2:30 pm"), never converted.
CREATE TABLE paper_sheet_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  paper_sheet_id uuid NOT NULL,
  confirmation_id uuid NOT NULL,
  position int NOT NULL CHECK (position BETWEEN 1 AND 100),
  -- A day the sheet covers (checked by the API).
  visit_date date NOT NULL,
  visitor_name text NOT NULL
    CHECK (length(btrim(visitor_name)) BETWEEN 1 AND 200 AND visitor_name !~ '[\x00-\x1f\x7f]'),
  company text CHECK (length(btrim(company)) BETWEEN 1 AND 200 AND company !~ '[\x00-\x1f\x7f]'),
  host text CHECK (length(btrim(host)) BETWEEN 1 AND 200 AND host !~ '[\x00-\x1f\x7f]'),
  time_in text CHECK (length(btrim(time_in)) BETWEEN 1 AND 20 AND time_in !~ '[\x00-\x1f\x7f]'),
  time_out text CHECK (length(btrim(time_out)) BETWEEN 1 AND 20 AND time_out !~ '[\x00-\x1f\x7f]'),
  UNIQUE (org_id, confirmation_id, position),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, paper_sheet_id) REFERENCES paper_sheets (org_id, id),
  FOREIGN KEY (org_id, confirmation_id) REFERENCES paper_sheet_confirmations (org_id, id)
);
CREATE INDEX paper_sheet_rows_sheet ON paper_sheet_rows (org_id, paper_sheet_id);
CREATE INDEX paper_sheet_rows_day ON paper_sheet_rows (org_id, visit_date);
SELECT app.enable_tenant_rls('paper_sheet_rows');
SELECT app.make_append_only('paper_sheet_rows');
CREATE POLICY location_scope ON paper_sheet_rows AS RESTRICTIVE
  USING (app.in_location_scope(location_id));

-- ── Retention (decision 0021) ───────────────────────────────────────────────
-- 0050's sheet purge, unchanged but for its first step: an expiring sheet's
-- rows, confirmations and readings go first, in the same transaction, so the
-- sheet's own delete is never stopped by them. The API takes the same
-- advisory lock, shared, before it adds a reading or a confirmation, so none
-- is added in between. Still owned by app_resolver and on the reviewed list
-- (definer-functions.test.ts).
SET ROLE app_resolver;
CREATE OR REPLACE FUNCTION app.purge_expired_paper_sheets()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  removed int;
  expiring uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app.retention'));
  PERFORM set_config('app.retention_purge', 'on', true);
  -- 0063: what was read from each expiring sheet and the rows confirmed from it.
  SELECT coalesce(array_agg(s.id), '{}') INTO expiring
    FROM public.paper_sheets s
    JOIN public.organizations o ON o.id = s.org_id
   WHERE greatest(s.covered_to, (coalesce(s.recorded_at, s.uploaded_at) AT TIME ZONE 'UTC')::date)
         < (now() AT TIME ZONE 'UTC')::date - make_interval(years => o.retention_years);
  DELETE FROM public.paper_sheet_rows WHERE paper_sheet_id = ANY (expiring);
  DELETE FROM public.paper_sheet_confirmations WHERE paper_sheet_id = ANY (expiring);
  DELETE FROM public.paper_sheet_readings WHERE paper_sheet_id = ANY (expiring);
  -- From here on, 0050's body.
  WITH gone AS (
    DELETE FROM public.paper_sheets s
     USING public.organizations o
     WHERE o.id = s.org_id
       AND greatest(s.covered_to, (coalesce(s.recorded_at, s.uploaded_at) AT TIME ZONE 'UTC')::date)
           < (now() AT TIME ZONE 'UTC')::date - make_interval(years => o.retention_years)
    RETURNING s.id, s.storage_key),
  listed AS (
    INSERT INTO storage.deletions (storage_key)
    SELECT storage_key FROM gone WHERE storage_key IS NOT NULL
    RETURNING 1),
  uploads AS (
    DELETE FROM public.pending_uploads p
     USING gone
     WHERE p.scope = 'paper_sheet' AND p.paper_sheet_id = gone.id
    RETURNING 1)
  SELECT count(*) INTO removed FROM gone;
  WITH gone AS (
    DELETE FROM public.pending_uploads p
     WHERE p.scope = 'paper_sheet' AND p.state <> 'attached'
       AND p.created_at <= now() - interval '30 days'
    RETURNING CASE WHEN p.state IN ('issued', 'uploaded') THEN p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key)
  SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  PERFORM set_config('app.retention_purge', 'off', true);
  RETURN removed;
END
$$;
-- Granted by its owner, as in 0050 (CREATE OR REPLACE keeps the grants; restated).
REVOKE EXECUTE ON FUNCTION app.purge_expired_paper_sheets() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_expired_paper_sheets() TO app_runtime;
RESET ROLE;
