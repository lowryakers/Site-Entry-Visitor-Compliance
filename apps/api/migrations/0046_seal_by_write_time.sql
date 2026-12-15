-- Forward only, like every migration here.
--
-- A sealed day takes its rows by when the server wrote them (decision 0082,
-- addendum of December 15, 2026).
--
-- The seal grouped rows into days by a time the row carries: a signature's
-- signed_at, a visit document's visit time, and so on. A row can be written
-- after the day that time names has been sealed: a signature made on an
-- invite page and copied in at the gate keeps the time the visitor signed
-- (decision 0088); a certificate given at sign-in and confirmed by the upload
-- job later takes the visit's time (decision 0058). Such a row changes a
-- sealed day's digest, and the check then reports that day and every day
-- after it as broken although nothing was tampered with.
--
-- So each sealed table gets recorded_at, set by the database on insert to the
-- server's time, whatever the insert says. A day's rows are those recorded in
-- it. The row's own times (signed_at and the rest) are unchanged and still
-- printed in the digest: they remain the evidence of when a person signed.
--
-- Days already sealed do not change. The column is added empty: no row is
-- rewritten, and every row written before this migration has no recorded_at,
-- so it falls back to the very time the seal used before. Each row's line in
-- the digest is the same columns as before. For every existing row the digest
-- is byte for byte what it was (a test checks a day sealed under 0039 still
-- checks after this migration's formula). Only rows written from now on are
-- placed by recorded_at, and they cannot be in a day sealed already.
--
-- To undo it, a later migration would restore evidence_digest from 0039; the
-- columns can stay.

-- ── The time a row was written ──────────────────────────────────────────────
-- The server's clock at insert (the transaction's start, as every DEFAULT
-- now() here). A value in the insert is overwritten: neither a client nor
-- the API can date a sealed row into another day. A day is sealed an hour
-- after it ends at the site, so a request that began before midnight has
-- finished by then.
CREATE FUNCTION app.stamp_recorded_at() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  NEW.recorded_at := now();
  RETURN NEW;
END
$$;

ALTER TABLE agreement_revisions ADD COLUMN recorded_at timestamptz;
CREATE TRIGGER agreement_revisions_recorded_at BEFORE INSERT ON agreement_revisions
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();

ALTER TABLE signatures ADD COLUMN recorded_at timestamptz;
CREATE TRIGGER signatures_recorded_at BEFORE INSERT ON signatures
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();

ALTER TABLE signature_reuses ADD COLUMN recorded_at timestamptz;
CREATE TRIGGER signature_reuses_recorded_at BEFORE INSERT ON signature_reuses
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();

ALTER TABLE documents ADD COLUMN recorded_at timestamptz;
CREATE TRIGGER documents_recorded_at BEFORE INSERT ON documents
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();

ALTER TABLE visit_documents ADD COLUMN recorded_at timestamptz;
CREATE TRIGGER visit_documents_recorded_at BEFORE INSERT ON visit_documents
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();

ALTER TABLE audit_log ADD COLUMN recorded_at timestamptz;
CREATE TRIGGER audit_log_recorded_at BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();
-- The seal and the check read a site's audit log a day at a time, as they did
-- by occurred_at (audit_log_org_time).
CREATE INDEX audit_log_org_recorded ON audit_log (org_id, (coalesce(recorded_at, occurred_at)));

-- ── The day's evidence ──────────────────────────────────────────────────────
-- The body from 0039 with one change: each table's day comes from
-- recorded_at, or, for a row written before this migration, the time 0039
-- used. Each line, its columns and the order are unchanged.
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
    )
    -- Keys are uuids and zero-padded numbers: "C" order is byte order.
    SELECT encode(sha256(convert_to(
             coalesce(string_agg(line, E'\n' ORDER BY part, k1 COLLATE "C", k2 COLLATE "C"), ''),
             'UTF8')), 'hex'),
           count(*)::int
      FROM rows
  $$;
