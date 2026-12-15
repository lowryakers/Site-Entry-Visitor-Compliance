-- Forward only, like every migration here.
--
-- A paper day turned into a record (decision 0087): a photo or PDF of the
-- site's paper sign-in sheet, the dates it covers and, if typed, the names on
-- it. Kept apart from signed evidence like records from a previous system
-- (decision 0060): never a visit, a roll-call entry, a count or a row in the
-- visit exports. The audit packet lists it under "Paper backup, not signed
-- evidence".

-- ── The sheets ──────────────────────────────────────────────────────────────
-- Rows are added, never changed (CLAUDE.md rule 2): a sheet's fingerprint is
-- sealed the night it is added (decision 0082), so a sheet stays until its
-- site's period has passed. The file is in the bucket where there is one
-- (decision 0058), else in Postgres: one or the other, never both. The
-- fingerprint is the SHA-256 the server worked out over the bytes it kept,
-- never the browser's.
CREATE TABLE paper_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  -- The site (location) the sheet is from: the organization's first, as the
  -- audit packet's time zone is.
  location_id uuid NOT NULL,
  original_filename text NOT NULL
    CHECK (length(btrim(original_filename)) BETWEEN 1 AND 255
           AND original_filename !~ '[\x00-\x1f\x7f/\\]'),
  content_type text NOT NULL
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  data bytea CHECK (data IS NULL OR octet_length(data) = size_bytes),
  storage_key text UNIQUE CHECK (
    storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  -- The days the sheet covers, as entered: a month at most.
  covered_from date NOT NULL,
  covered_to date NOT NULL,
  -- The names on the sheet, if someone typed them; never checked against it.
  names text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(names) <= 100 AND array_position(names, NULL) IS NULL),
  uploaded_by uuid NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  -- When the database wrote the row, set by app.stamp_recorded_at (0046): the
  -- time the seal places it by.
  recorded_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, uploaded_by) REFERENCES users (org_id, id),
  CHECK (covered_from <= covered_to AND covered_to - covered_from <= 30),
  CHECK (num_nonnulls(data, storage_key) = 1)
);
CREATE INDEX paper_sheets_dates ON paper_sheets (org_id, covered_from, covered_to);
SELECT app.enable_tenant_rls('paper_sheets');
SELECT app.make_append_only('paper_sheets');
CREATE TRIGGER paper_sheets_recorded_at BEFORE INSERT ON paper_sheets
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();
-- Sealed, so the app's role cannot update or delete it either (0048): the
-- trigger and the privilege both stand guard. Retention runs as app_resolver.
REVOKE UPDATE, DELETE ON paper_sheets FROM app_runtime;

-- A sheet sent straight to the bucket goes through pending_uploads like every
-- other file (0027, 0034): scope and kind 'paper_sheet', no visit,
-- booking or expiry date, always someone signed in. The verifier never leases
-- one (it has no visit or booking).
ALTER TABLE pending_uploads ADD COLUMN paper_sheet_id uuid;
-- Each list is 0049's with 'paper_sheet' added.
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_scope_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_scope_check
  CHECK (scope IN ('entry', 'late', 'booking', 'setup', 'paper_form', 'invite', 'video',
                   'paper_sheet'));
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_kind_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_kind_check
  CHECK (kind IN ('insurance', 'bill_of_lading', 'setup_form', 'paper_form', 'safety_video',
                  'paper_sheet'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_paper_sheet_kind
  CHECK ((scope = 'paper_sheet') = (kind = 'paper_sheet'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_paper_sheet_by
  CHECK (scope <> 'paper_sheet' OR added_by IS NOT NULL);
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_expiry;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_expiry
  CHECK (scope IN ('booking', 'setup', 'paper_form', 'video', 'paper_sheet')
         OR expires_on IS NOT NULL);
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_attached_to;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_attached_to
  CHECK (state <> 'attached'
         OR num_nonnulls(document_id, booking_file_id, setup_form_id, paper_form_draft_id,
                         safety_video_id, paper_sheet_id) = 1);

-- ── The seal (decision 0082) ────────────────────────────────────────────────
-- The body is 0049's, unchanged, with one part added: each paper sheet, placed
-- by recorded_at (0046) like every sealed row. No sheet exists before this
-- migration, so no sealed day changes.
CREATE OR REPLACE FUNCTION app.evidence_digest(p_org uuid, p_day date, p_zone text)
  RETURNS TABLE (digest text, evidence_rows int)
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  SET TimeZone = 'UTC'
  AS $$
    WITH bounds AS (
      SELECT (p_day::timestamp AT TIME ZONE p_zone) AS lo,
             ((p_day + 1)::timestamp AT TIME ZONE p_zone) AS hi
    ), rows AS (
      SELECT 1 AS part, r.id::text AS k1, '' AS k2,
             jsonb_build_array('agreement_revisions', r.id, r.agreement_id, r.revision,
                               r.title, r.body, r.created_at)::text AS line
        FROM public.agreement_revisions r, bounds b
       WHERE r.org_id = p_org
         AND coalesce(r.recorded_at, r.created_at) >= b.lo
         AND coalesce(r.recorded_at, r.created_at) < b.hi
      UNION ALL
      SELECT 2, s.id::text, '',
             jsonb_build_array('signatures', s.id, s.visit_id, s.agreement_revision_id,
                               s.language, s.signed_name, s.method, s.drawing_svg_path,
                               s.content_sha256, s.signed_at)::text
        FROM public.signatures s, bounds b
       WHERE s.org_id = p_org
         AND coalesce(s.recorded_at, s.signed_at) >= b.lo
         AND coalesce(s.recorded_at, s.signed_at) < b.hi
      UNION ALL
      SELECT 3, c.visit_id::text, c.agreement_revision_id::text,
             jsonb_build_array('signature_reuses', c.visit_id, c.agreement_revision_id,
                               c.signature_id, c.reuse_rule, c.reuse_months, c.created_at)::text
        FROM public.signature_reuses c, bounds b
       WHERE c.org_id = p_org
         AND coalesce(c.recorded_at, c.created_at) >= b.lo
         AND coalesce(c.recorded_at, c.created_at) < b.hi
      UNION ALL
      SELECT 4, d.id::text, '',
             jsonb_build_array('documents', d.id, d.person_id, d.kind, d.expires_on,
                               d.content_type, d.sha256, d.uploaded_at)::text
        FROM public.documents d, bounds b
       WHERE d.org_id = p_org
         AND coalesce(d.recorded_at, d.uploaded_at) >= b.lo
         AND coalesce(d.recorded_at, d.uploaded_at) < b.hi
      UNION ALL
      -- Before this migration, a document given at sign-in had no time of
      -- its own: the visit's.
      SELECT 5, vd.visit_id::text, vd.document_id::text,
             jsonb_build_array('visit_documents', vd.visit_id, vd.document_id, vd.current,
                               vd.source, vd.added_by, vd.added_at)::text
        FROM public.visit_documents vd
        JOIN public.visits v ON v.id = vd.visit_id AND v.org_id = vd.org_id, bounds b
       WHERE vd.org_id = p_org
         AND coalesce(vd.recorded_at, vd.added_at, v.signed_in_at) >= b.lo
         AND coalesce(vd.recorded_at, vd.added_at, v.signed_in_at) < b.hi
      UNION ALL
      SELECT 6, lpad(a.id::text, 20, '0'), '',
             jsonb_build_array('audit_log', a.id, a.occurred_at, a.actor_type, a.actor_id,
                               a.action, a.subject_type, a.subject_id, a.data)::text
        FROM public.audit_log a, bounds b
       WHERE a.org_id = p_org
         AND coalesce(a.recorded_at, a.occurred_at) >= b.lo
         AND coalesce(a.recorded_at, a.occurred_at) < b.hi
      UNION ALL
      -- 0089: the safety video watch a visit was signed in with, on the day
      -- the server wrote it (recorded_at), never the earlier watched_at.
      SELECT 7, w.id::text, '',
             jsonb_build_array('visit_video_watches', w.id, w.visit_id, w.video_id,
                               w.video_version, w.watched_at, w.place, w.earlier_visit,
                               w.created_at)::text
        FROM public.visit_video_watches w, bounds b
       WHERE w.org_id = p_org
         AND coalesce(w.recorded_at, w.created_at) >= b.lo
         AND coalesce(w.recorded_at, w.created_at) < b.hi
      UNION ALL
      -- 0050: a paper sheet (decision 0087), on the day the server wrote it
      -- (recorded_at), not the days it covers, which are sealed by then.
      SELECT 8, ps.id::text, '',
             jsonb_build_array('paper_sheets', ps.id, ps.location_id, ps.covered_from,
                               ps.covered_to, ps.names, ps.content_type, ps.size_bytes,
                               ps.sha256, ps.uploaded_by, ps.uploaded_at)::text
        FROM public.paper_sheets ps, bounds b
       WHERE ps.org_id = p_org
         AND coalesce(ps.recorded_at, ps.uploaded_at) >= b.lo
         AND coalesce(ps.recorded_at, ps.uploaded_at) < b.hi
    )
    -- Keys are uuids and zero-padded numbers: "C" order is byte order.
    SELECT encode(sha256(convert_to(
             coalesce(string_agg(line, E'\n' ORDER BY part, k1 COLLATE "C", k2 COLLATE "C"), ''),
             'UTF8')), 'hex'),
           count(*)::int
      FROM rows
  $$;


-- ── Retention (decision 0021) ───────────────────────────────────────────────
-- A sheet goes once its site's period has passed since the later of the last
-- day it covers and the day it was added (recorded_at, the time the seal
-- places it by). The API refuses dates after the day
-- of adding, so that is the day it was added: the day its fingerprint was
-- sealed, which the seal check reads until the period has passed (0082). Its
-- bucket object is listed for deletion in the same statement, and the upload
-- that carried it goes too. Uploads never named go 30 days on, as a setup
-- form's do. Its own function, called by the nightly job after
-- app.purge_expired_previous_records(), so a later redefinition of either
-- never drops it. Returns how many sheets were removed.
SET ROLE app_resolver;
CREATE FUNCTION app.purge_expired_paper_sheets()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  removed int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app.retention'));
  PERFORM set_config('app.retention_purge', 'on', true);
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
-- Granted by its owner: a grant by anyone else does nothing.
REVOKE EXECUTE ON FUNCTION app.purge_expired_paper_sheets() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_expired_paper_sheets() TO app_runtime;
RESET ROLE;
