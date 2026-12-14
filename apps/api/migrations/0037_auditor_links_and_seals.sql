-- Forward only, like every migration here.
--
-- Auditor links and the nightly records seal (decision 0078).

-- ── Who an audit entry is from ──────────────────────────────────────────────
-- An auditor opening a shared link is neither the site's user nor a visitor.
-- Its entries carry the link and what was opened, never a name or an address.
ALTER TABLE audit_log DROP CONSTRAINT audit_log_actor_type_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_actor_type_check
  CHECK (actor_type IN ('user', 'visitor', 'system', 'support', 'auditor'));

-- ── Auditor links ───────────────────────────────────────────────────────────
-- "Share with auditor": a read-only view of one date range of a site's
-- records, for a limited time. The URL carries a random token; only its
-- SHA-256 is stored, as for QR posters (decision 0005). Not evidence: a link
-- is revoked by setting revoked_at. Each opening is an audit entry.
CREATE TABLE auditor_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  from_date date NOT NULL,
  to_date date NOT NULL,
  expires_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, created_by) REFERENCES users (org_id, id),
  FOREIGN KEY (org_id, revoked_by) REFERENCES users (org_id, id),
  -- The same ranges an export takes (at most a year at a time).
  CHECK (from_date <= to_date AND to_date - from_date <= 366),
  -- 30 days at most, with a day's room for the site's own end of day.
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '31 days'),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX auditor_links_org ON auditor_links (org_id, created_at);
SELECT app.enable_tenant_rls('auditor_links');

-- ── The records seal ────────────────────────────────────────────────────────
-- Once a night, per site, a SHA-256 over that day's evidence, chained to the
-- previous day's seal. Rows are added, never changed (CLAUDE.md rule 2). The
-- chain is linear: each seal names the one before it, and no seal is named
-- twice. A seal is emailed to the site's owners, so a copy lives outside
-- Entrisa, and the newest is printed in every audit packet.
CREATE TABLE record_seals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  -- The day sealed, in the zone below (the site's first location's zone that
  -- night), so a later change of zone never moves a sealed day's boundaries.
  day date NOT NULL,
  timezone text NOT NULL,
  evidence_rows int NOT NULL CHECK (evidence_rows >= 0),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  previous_seal_id uuid,
  previous_hash text CHECK (previous_hash ~ '^[0-9a-f]{64}$'),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  sealed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, day),
  UNIQUE (org_id, previous_seal_id),
  FOREIGN KEY (org_id, previous_seal_id) REFERENCES record_seals (org_id, id),
  CHECK ((previous_seal_id IS NULL) = (previous_hash IS NULL))
);
SELECT app.enable_tenant_rls('record_seals');
SELECT app.make_append_only('record_seals');

-- One day's evidence for one site, as a digest and a row count. The rows are
-- the append-only evidence (CLAUDE.md rule 2) whose time falls in that day in
-- the given zone: agreement wording, signatures, signatures reused, documents,
-- documents on visits, and the audit log. Each row is written as a JSON array
-- of fixed columns (a column added to a table later does not change past
-- days), in a fixed order that sorts by ids, never by text collation. Runs as
-- its caller: under the site's row-level security from the API, across sites
-- for the nightly seal. Times print in UTC whatever the caller's session says.
CREATE FUNCTION app.evidence_digest(p_org uuid, p_day date, p_zone text)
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
       WHERE r.org_id = p_org AND r.created_at >= b.lo AND r.created_at < b.hi
      UNION ALL
      SELECT 2, s.id::text, '',
             jsonb_build_array('signatures', s.id, s.visit_id, s.agreement_revision_id,
                               s.language, s.signed_name, s.method, s.drawing_svg_path,
                               s.content_sha256, s.signed_at)::text
        FROM public.signatures s, bounds b
       WHERE s.org_id = p_org AND s.signed_at >= b.lo AND s.signed_at < b.hi
      UNION ALL
      SELECT 3, c.visit_id::text, c.agreement_revision_id::text,
             jsonb_build_array('signature_reuses', c.visit_id, c.agreement_revision_id,
                               c.signature_id, c.reuse_rule, c.reuse_months, c.created_at)::text
        FROM public.signature_reuses c, bounds b
       WHERE c.org_id = p_org AND c.created_at >= b.lo AND c.created_at < b.hi
      UNION ALL
      SELECT 4, d.id::text, '',
             jsonb_build_array('documents', d.id, d.person_id, d.kind, d.expires_on,
                               d.content_type, d.sha256, d.uploaded_at)::text
        FROM public.documents d, bounds b
       WHERE d.org_id = p_org AND d.uploaded_at >= b.lo AND d.uploaded_at < b.hi
      UNION ALL
      -- A document given at sign-in has no time of its own: the visit's.
      SELECT 5, vd.visit_id::text, vd.document_id::text,
             jsonb_build_array('visit_documents', vd.visit_id, vd.document_id, vd.current,
                               vd.source, vd.added_by, vd.added_at)::text
        FROM public.visit_documents vd
        JOIN public.visits v ON v.id = vd.visit_id AND v.org_id = vd.org_id, bounds b
       WHERE vd.org_id = p_org
         AND coalesce(vd.added_at, v.signed_in_at) >= b.lo
         AND coalesce(vd.added_at, v.signed_in_at) < b.hi
      UNION ALL
      SELECT 6, lpad(a.id::text, 20, '0'), '',
             jsonb_build_array('audit_log', a.id, a.occurred_at, a.actor_type, a.actor_id,
                               a.action, a.subject_type, a.subject_id, a.data)::text
        FROM public.audit_log a, bounds b
       WHERE a.org_id = p_org AND a.occurred_at >= b.lo AND a.occurred_at < b.hi
    )
    -- Keys are uuids and zero-padded numbers: "C" order is byte order.
    SELECT encode(sha256(convert_to(
             coalesce(string_agg(line, E'\n' ORDER BY part, k1 COLLATE "C", k2 COLLATE "C"), ''),
             'UTF8')), 'hex'),
           count(*)::int
      FROM rows
  $$;
REVOKE EXECUTE ON FUNCTION app.evidence_digest(uuid, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.evidence_digest(uuid, date, text) TO app_runtime, app_resolver;

-- A seal's own hash, from the seal before it and the day's digest. Written
-- out so anyone can check it: SHA-256 of the UTF-8 text
--   "<previous hash or empty>:<day>:<zone>:<rows>:<digest>"
CREATE FUNCTION app.seal_hash(p_previous text, p_day date, p_zone text, p_rows int, p_digest text)
  RETURNS text
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT encode(sha256(convert_to(
      coalesce(p_previous, '') || ':' || to_char(p_day, 'YYYY-MM-DD') || ':' || p_zone
        || ':' || p_rows::text || ':' || p_digest, 'UTF8')), 'hex')
  $$;
REVOKE EXECUTE ON FUNCTION app.seal_hash(text, date, text, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.seal_hash(text, date, text, int, text) TO app_runtime, app_resolver;

-- ── Resolving an auditor link ───────────────────────────────────────────────
-- Like app.resolve_entry_point (decision 0005): one question, answered across
-- sites before the site is known. Only a live link: not revoked, not past its
-- end. Everything after runs under the site's row-level security.
SET ROLE app_resolver;
CREATE FUNCTION app.resolve_auditor_link(p_token_hash text)
  RETURNS TABLE (org_id uuid, link_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT l.org_id, l.id
      FROM public.auditor_links l
     WHERE l.token_hash = p_token_hash AND l.revoked_at IS NULL AND l.expires_at > now()
  $$;
REVOKE EXECUTE ON FUNCTION app.resolve_auditor_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_auditor_link(text) TO app_runtime;
RESET ROLE;

-- ── The nightly seal ────────────────────────────────────────────────────────
-- Hourly (jobs.ts), so "nightly" holds through restarts. For each site but
-- the demo (its records are wiped every night, decision 0049), seals each
-- whole day not yet sealed, oldest first, from the day the site was created:
-- a day is sealed once it ended an hour ago in the site's zone, so a request
-- that began before midnight has finished. At most 400 days a site a run, so
-- a first run over a long history catches up over a few hours. It sends no
-- email: the owners get the week's seals in their weekly email (PR-P), from
-- app.seals_for_week below. Returns the number of seals made.
GRANT INSERT ON record_seals TO app_resolver;
SET ROLE app_resolver;
CREATE FUNCTION app.seal_records()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  o record;
  zone text;
  last record;
  d date;
  latest date;
  n int;
  made int := 0;
  e record;
  h text;
  seal_id uuid;
BEGIN
  -- Two API instances must not both seal the same night.
  PERFORM pg_advisory_xact_lock(hashtext('app.seal_records'));
  FOR o IN
    SELECT org.id, org.created_at
      FROM public.organizations org
     WHERE NOT org.is_demo
     ORDER BY org.id
  LOOP
    SELECT s.id, s.day, s.hash, s.timezone INTO last
      FROM public.record_seals s WHERE s.org_id = o.id
     ORDER BY s.day DESC LIMIT 1;
    SELECT coalesce((SELECT l.timezone FROM public.locations l WHERE l.org_id = o.id
                      ORDER BY l.created_at, l.id LIMIT 1), 'UTC') INTO zone;
    latest := ((now() - interval '1 hour') AT TIME ZONE zone)::date - 1;
    d := coalesce(last.day + 1, (o.created_at AT TIME ZONE zone)::date);
    n := 0;
    seal_id := NULL;
    WHILE d <= latest AND n < 400 LOOP
      SELECT * INTO e FROM app.evidence_digest(o.id, d, zone);
      h := app.seal_hash(last.hash, d, zone, e.evidence_rows, e.digest);
      INSERT INTO public.record_seals
        (org_id, day, timezone, evidence_rows, digest, previous_seal_id, previous_hash, hash)
      VALUES (o.id, d, zone, e.evidence_rows, e.digest, last.id, last.hash, h)
      RETURNING id INTO seal_id;
      SELECT seal_id AS id, d AS day, h AS hash, zone AS timezone INTO last;
      n := n + 1;
      d := d + 1;
    END LOOP;
    made := made + n;
  END LOOP;
  RETURN made;
END
$$;
REVOKE EXECUTE ON FUNCTION app.seal_records() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.seal_records() TO app_runtime;
RESET ROLE;

-- The seals of one site for the seven days from a week's first day, oldest
-- first: what the owners' weekly email lists (PR-P). Runs as its caller: under
-- the site's row-level security from the API, or from a definer function.
CREATE FUNCTION app.seals_for_week(p_org uuid, p_week_start date)
  RETURNS TABLE (day date, hash text)
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.day, s.hash
      FROM public.record_seals s
     WHERE s.org_id = p_org AND s.day >= p_week_start AND s.day < p_week_start + 7
     ORDER BY s.day
  $$;
REVOKE EXECUTE ON FUNCTION app.seals_for_week(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.seals_for_week(uuid, date) TO app_runtime, app_resolver;
