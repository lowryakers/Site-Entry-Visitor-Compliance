-- Site safety video (decision 0089). An owner uploads one MP4 per site, kept
-- in the private bucket and played through short-lived signed links, with
-- optional English and Spanish captions. A visitor watches it on the invite
-- page before arriving, or at the gate while the site allows it. A watch counts
-- for the video's current version only: a replaced video needs a fresh watch.
--
-- Forward only. To undo it, a later migration would drop the four tables, the
-- location column and app.resolve_video_ticket, put back the upload checks
-- from 0043, and restore evidence_digest from 0046 and purge_expired_records
-- from 0043.

-- ── The video ───────────────────────────────────────────────────────────────
-- Not evidence: setup. One current version a site. Replacing it writes a new
-- row with the next version and marks the old one replaced; the old file is
-- listed for deletion in the same statement, and the row keeps its version,
-- size and SHA-256, so a watch of version N still says what N was.
CREATE TABLE safety_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  version int NOT NULL CHECK (version >= 1),
  content_type text NOT NULL CHECK (content_type = 'video/mp4'),
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 209715200),
  -- Worked out by the server over the stored bytes, never the browser's.
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- The bucket object, or (no bucket: development, tests, CI) the bytes.
  storage_key text UNIQUE CHECK (
    storage_key IS NULL OR storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  data bytea,
  -- WebVTT text, checked by the API. Dropped when the video is replaced.
  captions_en text CHECK (captions_en IS NULL OR octet_length(captions_en) <= 262144),
  captions_es text CHECK (captions_es IS NULL OR octet_length(captions_es) <= 262144),
  uploaded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (location_id, version),
  -- A current video has its file; a replaced one has none.
  CHECK (num_nonnulls(storage_key, data) = CASE WHEN replaced_at IS NULL THEN 1 ELSE 0 END),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, uploaded_by) REFERENCES users (org_id, id)
);
CREATE UNIQUE INDEX safety_videos_current ON safety_videos (location_id) WHERE replaced_at IS NULL;
SELECT app.enable_tenant_rls('safety_videos');

-- "Visitors can also watch it at the gate" (default on). Off: a visitor who
-- has not watched it is told to watch it on their phone before signing in.
ALTER TABLE locations ADD COLUMN video_at_gate boolean NOT NULL DEFAULT true;

-- ── Watches before arriving ─────────────────────────────────────────────────
-- Evidence, never edited. Like invite_signatures: an unused invite's rows go
-- 90 days after its date (with the invite), and a used invite's watch is
-- copied into the visit's own watch at the gate, which is sealed.
CREATE TABLE invite_video_watches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  invite_id uuid NOT NULL,
  video_id uuid NOT NULL,
  video_version int NOT NULL CHECK (video_version >= 1),
  watched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (invite_id, video_id),
  FOREIGN KEY (org_id, invite_id) REFERENCES invites (org_id, id),
  FOREIGN KEY (org_id, video_id) REFERENCES safety_videos (org_id, id)
);
SELECT app.enable_tenant_rls('invite_video_watches');
SELECT app.make_append_only('invite_video_watches');

-- ── The visit's watch ───────────────────────────────────────────────────────
-- One a visit, written at sign-in with the visit, never edited: the video and
-- version, when it was watched, and where (on the invite page or at the
-- gate). A watch from the invite or from an earlier visit signed in with the
-- same phone is copied here with its own time, marked earlier_visit for the
-- latter, as invite signatures are copied into signatures.
CREATE TABLE visit_video_watches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  visit_id uuid NOT NULL,
  video_id uuid NOT NULL,
  video_version int NOT NULL CHECK (video_version >= 1),
  watched_at timestamptz NOT NULL,
  -- invite: on the invite page; gate: at the gate's step; phone: on the
  -- visitor's own phone from the gate's code, where the site does not show it
  -- at the gate (a watch ticket, below).
  place text NOT NULL CHECK (place IN ('invite', 'gate', 'phone')),
  earlier_visit boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (visit_id),
  CHECK (watched_at <= created_at),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id),
  FOREIGN KEY (org_id, video_id) REFERENCES safety_videos (org_id, id)
);
CREATE INDEX visit_video_watches_video ON visit_video_watches (org_id, video_id);
SELECT app.enable_tenant_rls('visit_video_watches');
SELECT app.make_append_only('visit_video_watches');
-- Sealed: the time the server wrote it, whatever the insert says (0046).
ALTER TABLE visit_video_watches ADD COLUMN recorded_at timestamptz;
CREATE TRIGGER visit_video_watches_recorded_at BEFORE INSERT ON visit_video_watches
  FOR EACH ROW EXECUTE FUNCTION app.stamp_recorded_at();
-- Sealed, so the app's role can only read and add (0048): no UPDATE or DELETE.
-- Retention removes rows through app_resolver's own grants.
REVOKE UPDATE, DELETE ON visit_video_watches FROM app_runtime;

-- ── Watching it on one's own phone, from the gate ───────────────────────────
-- Where the site does not show the video at the gate, the gate (a visitor's
-- phone or the kiosk) shows a code and a short link: a ticket. The visitor
-- opens it on their own phone and plays the video to the end; the gate sees
-- the ticket watched, and the sign-in takes it once, as the visit's watch
-- ('phone'). Not evidence: its state moves; the visit's watch is the record.
-- Only a hash of the link's token is kept. A ticket works an hour to watch,
-- and two hours from when it was made to sign in with.
CREATE TABLE video_watch_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  entry_point_id uuid NOT NULL,
  video_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  watched_at timestamptz,
  -- Taken by a sign-in: then it covers nothing else. Ids only, no key: the
  -- visit may be purged long after this row.
  used_at timestamptz,
  visit_id uuid,
  UNIQUE (org_id, id),
  CHECK (used_at IS NULL OR watched_at IS NOT NULL),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, entry_point_id) REFERENCES entry_points (org_id, id),
  FOREIGN KEY (org_id, video_id) REFERENCES safety_videos (org_id, id)
);
CREATE INDEX video_watch_tickets_age ON video_watch_tickets (created_at);
SELECT app.enable_tenant_rls('video_watch_tickets');

-- The link is opened before any org is known, like an invite link: one
-- narrow question, which ticket is this, and is it still open to watch.
GRANT SELECT (id, org_id, token_hash, created_at) ON video_watch_tickets TO app_resolver;
SET ROLE app_resolver;
CREATE FUNCTION app.resolve_video_ticket(p_token_hash text)
  RETURNS TABLE (org_id uuid, ticket_id uuid, open boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT t.org_id, t.id, t.created_at > now() - interval '1 hour'
      FROM public.video_watch_tickets t
     WHERE t.token_hash = p_token_hash
  $$;
REVOKE EXECUTE ON FUNCTION app.resolve_video_ticket(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_video_ticket(text) TO app_runtime;
RESET ROLE;

-- ── The MP4 goes through pending_uploads like every other file (0027) ───────
-- Scope and kind 'video', no visit, booking or expiry date; up to 200 MB. The
-- browser declares no hash: the server works one out over the stored copy.
ALTER TABLE pending_uploads ADD COLUMN safety_video_id uuid;
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_scope_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_scope_check
  CHECK (scope IN ('entry', 'late', 'booking', 'setup', 'paper_form', 'invite', 'video'));
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_kind_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_kind_check
  CHECK (kind IN ('insurance', 'bill_of_lading', 'setup_form', 'paper_form', 'safety_video'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_video_kind
  CHECK ((scope = 'video') = (kind = 'safety_video'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_video_by
  CHECK (scope <> 'video' OR added_by IS NOT NULL);
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_content_type_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_content_type_check
  CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'video/mp4'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_video_type
  CHECK ((scope = 'video') = (content_type = 'video/mp4'));
-- 8 MB for a photo or PDF, as before; 200 MB for the video.
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_size_bytes_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_size_bytes_check
  CHECK (size_bytes BETWEEN 1 AND CASE WHEN scope = 'video' THEN 209715200 ELSE 8388608 END);
ALTER TABLE pending_uploads ALTER COLUMN sha256 DROP NOT NULL;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_declared_hash
  CHECK ((scope = 'video') = (sha256 IS NULL));
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_expiry;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_expiry
  CHECK (scope IN ('booking', 'setup', 'paper_form', 'video') OR expires_on IS NOT NULL);
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_attached_to;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_attached_to
  CHECK (state <> 'attached'
         OR num_nonnulls(document_id, booking_file_id, setup_form_id, paper_form_draft_id,
                         safety_video_id) = 1);

-- ── The records seal (decision 0082, addendum of December 15, 2026) ────────
-- The body from 0046, every table it covers unchanged, plus a seventh part:
-- the visit's watch, on the day the server wrote it (recorded_at, stamped by
-- app.stamp_recorded_at as on every sealed table), never the earlier
-- watched_at. Days before this migration have no such rows: their digests
-- stay byte for byte what they were.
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
    )
    -- Keys are uuids and zero-padded numbers: "C" order is byte order.
    SELECT encode(sha256(convert_to(
             coalesce(string_agg(line, E'\n' ORDER BY part, k1 COLLATE "C", k2 COLLATE "C"), ''),
             'UTF8')), 'hex'),
           count(*)::int
      FROM rows
  $$;

-- ── Retention (decisions 0021, 0088, 0089) ──────────────────────────────────
-- The body from 0043 plus three steps: a visit's watch goes with its visit,
-- an invite's watch with its invite, each just before; and watch tickets two
-- days after they were made. The demo site never
-- has a video (the API refuses one), so wipe_demo_data is unchanged.
SET ROLE app_resolver;

CREATE OR REPLACE FUNCTION app.purge_expired_records()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  removed int;
  expired uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app.retention'));
  PERFORM set_config('app.retention_purge', 'on', true);

  -- Bookings (decision 0047), before the visits: one that never became a visit
  -- (canceled, no-show, never arrived) goes 90 days after its slot; one that
  -- did goes with the site's period. Their bills of lading go first.
  WITH gone AS (
    DELETE FROM public.booking_files f
     USING public.bookings b
     WHERE f.booking_id = b.id AND b.visit_id IS NULL
       AND b.starts_at < now() - interval '90 days'
    RETURNING f.storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  -- 0058: uploads still on their way to these bookings (an attached one's
  -- object belongs to its booking file, enqueued above).
  WITH gone AS (
    DELETE FROM public.pending_uploads p
     USING public.bookings b
     WHERE p.booking_id = b.id AND b.visit_id IS NULL
       AND b.starts_at < now() - interval '90 days'
    RETURNING CASE WHEN p.state = 'attached' THEN NULL ELSE p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  DELETE FROM public.bookings b
   WHERE b.visit_id IS NULL AND b.starts_at < now() - interval '90 days';
  WITH gone AS (
    DELETE FROM public.booking_files f
     USING public.bookings b, public.organizations o
     WHERE f.booking_id = b.id AND o.id = b.org_id AND b.visit_id IS NOT NULL
       AND b.starts_at < now() - make_interval(years => o.retention_years)
    RETURNING f.storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  WITH gone AS (
    DELETE FROM public.pending_uploads p
     USING public.bookings b, public.organizations o
     WHERE p.booking_id = b.id AND o.id = b.org_id AND b.visit_id IS NOT NULL
       AND b.starts_at < now() - make_interval(years => o.retention_years)
    RETURNING CASE WHEN p.state = 'attached' THEN NULL ELSE p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  DELETE FROM public.bookings b
   USING public.organizations o
   WHERE o.id = b.org_id AND b.visit_id IS NOT NULL
     AND b.starts_at < now() - make_interval(years => o.retention_years);

  -- Closed visits older than their site's period, unless a kept visit still
  -- relies on one of their signatures (decisions 0021, 0035). Worked out once
  -- and used by every delete below: recomputed per statement, as before 0021's
  -- addendum, a visit turning past mid-run (a sign-out, a shorter period) joined
  -- the set after its reuse rows had been kept, and the signature delete failed.
  -- New reuse rows wait until this commits (a sign-in covered by an earlier
  -- signature waits a moment, then goes ahead), so nothing can come to rely on
  -- a visit in the set while it is removed. Coverage rows go first, then what
  -- they point at.
  LOCK TABLE public.signature_reuses IN SHARE MODE;
  expired := ARRAY(SELECT id FROM app.expired_visits());
  DELETE FROM public.signature_reuses r
   WHERE r.visit_id = ANY (expired);
  DELETE FROM public.roll_call_people rp
   WHERE rp.visit_id = ANY (expired);
  DELETE FROM public.visit_documents vd
   WHERE vd.visit_id = ANY (expired);
  WITH gone AS (
    DELETE FROM public.pending_uploads p
     WHERE p.visit_id = ANY (expired)
    RETURNING CASE WHEN p.state = 'attached' THEN NULL ELSE p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  DELETE FROM public.signatures s
   WHERE s.visit_id = ANY (expired);
  DELETE FROM public.visit_video_watches w
   WHERE w.visit_id = ANY (expired);
  DELETE FROM public.visits v
   WHERE v.id = ANY (expired);
  GET DIAGNOSTICS removed = ROW_COUNT;

  -- Invites (decision 0088), after the visits: one that never became a visit
  -- (canceled, or nobody came), or whose visit is gone, goes 90 days after its
  -- date. What was signed through it goes first. A certificate added through
  -- it is a document of the person, kept and purged like any other.
  DELETE FROM public.invite_signatures s
   USING public.invites i
   WHERE s.invite_id = i.id AND i.visit_id IS NULL
     AND i.visit_on < (now() - interval '90 days')::date;
  DELETE FROM public.invite_video_watches w
   USING public.invites i
   WHERE w.invite_id = i.id AND i.visit_id IS NULL
     AND i.visit_on < (now() - interval '90 days')::date;
  DELETE FROM public.invites i
   WHERE i.visit_id IS NULL AND i.visit_on < (now() - interval '90 days')::date;

  -- Documents no remaining visit relied on, older than the site's period.
  DELETE FROM public.document_notices n
   WHERE n.document_id IN (SELECT id FROM app.stale_documents());
  WITH gone AS (
    DELETE FROM public.documents d
     WHERE d.id IN (SELECT id FROM app.stale_documents())
    RETURNING d.storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;

  -- Returning tokens no remaining visit was signed in with, older than the
  -- site's period. A phone still holding one simply signs as a new visitor.
  DELETE FROM public.returning_tokens t
   USING public.organizations o
   WHERE o.id = t.org_id
     AND t.created_at < now() - make_interval(years => o.retention_years)
     AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.returning_token_id = t.id);

  -- People with nothing left: no visits, no documents, no returning tokens.
  DELETE FROM public.people p
   WHERE NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.person_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.documents d WHERE d.person_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.returning_tokens t WHERE t.person_id = p.id);

  -- Roll calls past the period (their lists are gone with the visits).
  DELETE FROM public.roll_call_people rp
   USING public.roll_calls r, public.organizations o
   WHERE rp.roll_call_id = r.id AND o.id = r.org_id
     AND r.started_at < now() - make_interval(years => o.retention_years);
  DELETE FROM public.roll_calls r
   USING public.organizations o
   WHERE o.id = r.org_id AND r.finished_at IS NOT NULL
     AND r.started_at < now() - make_interval(years => o.retention_years);

  -- Audit entries made by visitors (they carry names) and by staff (exports,
  -- setting changes) expire with the site's period. System entries stay.
  DELETE FROM public.audit_log a
   USING public.organizations o
   WHERE o.id = a.org_id AND a.actor_type IN ('visitor', 'user')
     AND a.occurred_at < now() - make_interval(years => o.retention_years);

  -- Sent or failed emails are kept 90 days for troubleshooting, then go.
  DELETE FROM public.outbound_emails
   WHERE (sent_at IS NOT NULL OR failed_at IS NOT NULL)
     AND created_at < now() - interval '90 days';

  -- Watch tickets (decision 0089) two days on: a used one's watch is the
  -- visit's own row by then.
  DELETE FROM public.video_watch_tickets t WHERE t.created_at < now() - interval '2 days';

  PERFORM set_config('app.retention_purge', 'off', true);
  RETURN removed;
END
$$;

RESET ROLE;
