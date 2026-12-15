-- Pre-registration invites (decision 0088). Staff invite a visitor by name,
-- email, visitor type and date. The visitor opens the emailed link, gives
-- their details, signs the agreements and adds a certificate before arriving.
-- At the gate they scan the poster, answer the screening questions fresh, and
-- the visit takes the invite's signatures. The invite ends the day after its date.
--
-- Forward only. To undo it, a later migration would drop the two tables, the
-- column on signatures and the resolver, put back the upload scopes from
-- 0040, and restore purge_expired_records from 0028.

-- ── Invites ─────────────────────────────────────────────────────────────────
-- Not evidence: its state moves (details given, canceled, arrived). What the
-- visitor signed is in invite_signatures, which never changes.
CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  visitor_type_id uuid NOT NULL,
  first_name text NOT NULL CHECK (length(btrim(first_name)) BETWEEN 1 AND 80),
  last_name text NOT NULL CHECK (length(btrim(last_name)) BETWEEN 1 AND 80),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  -- The day they are expected, in the site's time zone. The link works until
  -- the end of the next day there.
  visit_on date NOT NULL,
  host_id uuid,
  host_name text CHECK (host_name IS NULL OR length(host_name) <= 120),
  -- The email's language.
  language text NOT NULL CHECK (language IN ('en', 'es')),
  -- Only a hash: the link is shown once, in the email.
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- What the visitor gave on the invite page, and when.
  phone text CHECK (phone IS NULL OR length(phone) <= 40),
  company text CHECK (company IS NULL OR length(company) <= 160),
  ready_at timestamptz,
  canceled_at timestamptz,
  -- The visit it became at the gate. Visits never change (guard_visit_update),
  -- so the link lives here, as with bookings. When the visit is purged, only
  -- this column empties.
  visit_id uuid,
  arrived_at timestamptz,
  UNIQUE (org_id, id),
  CHECK (visit_id IS NULL OR arrived_at IS NOT NULL),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, visitor_type_id) REFERENCES visitor_types (org_id, id),
  FOREIGN KEY (org_id, host_id) REFERENCES hosts (org_id, id),
  FOREIGN KEY (org_id, invited_by) REFERENCES users (org_id, id),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id) ON DELETE SET NULL (visit_id)
);
CREATE INDEX invites_day ON invites (org_id, location_id, visit_on);
CREATE UNIQUE INDEX invites_visit ON invites (org_id, visit_id) WHERE visit_id IS NOT NULL;
SELECT app.enable_tenant_rls('invites');

-- ── What the visitor signed before arriving ─────────────────────────────────
-- The same shape and rules as signatures: against a revision's exact words
-- (the hash is set by the same trigger), typed or drawn, never edited. At the
-- gate each one still current becomes the visit's signature, marked
-- signed_before_arrival, with this row's time.
CREATE TABLE invite_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  invite_id uuid NOT NULL,
  agreement_revision_id uuid NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'es')),
  content_sha256 text NOT NULL DEFAULT '' CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  signed_name text NOT NULL CHECK (length(btrim(signed_name)) BETWEEN 1 AND 160),
  method text NOT NULL CHECK (method IN ('drawn', 'typed')),
  drawing_svg_path text CHECK (drawing_svg_path IS NULL OR length(drawing_svg_path) <= 100000),
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (invite_id, agreement_revision_id),
  CHECK ((method = 'drawn') = (drawing_svg_path IS NOT NULL)),
  FOREIGN KEY (org_id, invite_id) REFERENCES invites (org_id, id),
  FOREIGN KEY (org_id, agreement_revision_id) REFERENCES agreement_revisions (org_id, id)
);
CREATE INDEX invite_signatures_invite ON invite_signatures (org_id, invite_id);
SELECT app.enable_tenant_rls('invite_signatures');
SELECT app.make_append_only('invite_signatures');
CREATE TRIGGER invite_signatures_hash BEFORE INSERT ON invite_signatures
  FOR EACH ROW EXECUTE FUNCTION app.set_signature_hash();

-- A visit's signature made through its invite, before the visitor arrived.
-- Set when the row is written, like every column of an append-only row.
ALTER TABLE signatures
  ADD COLUMN signed_before_arrival boolean NOT NULL DEFAULT false;

-- A certificate added on the invite page goes the same way as one added at
-- the gate (decision 0058): a pending upload, then a document of the person.
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_scope_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_scope_check
  CHECK (scope IN ('entry', 'late', 'booking', 'setup', 'paper_form', 'invite'));

-- ── Opening an invite link ──────────────────────────────────────────────────
-- Before any org is known, like a QR code. Answers one narrow question: which
-- invite is this, and is it still open (not canceled, not used, and not past
-- the end of the day after its date, at the site)?
GRANT SELECT (id, org_id, location_id, token_hash, visit_on, canceled_at, arrived_at)
  ON invites TO app_resolver;
GRANT SELECT (id, timezone) ON locations TO app_resolver;

CREATE FUNCTION app.resolve_invite_token(p_token_hash text)
  RETURNS TABLE (org_id uuid, invite_id uuid, open boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT i.org_id, i.id,
           i.canceled_at IS NULL AND i.arrived_at IS NULL
             AND (now() AT TIME ZONE l.timezone)::date <= i.visit_on + 1
    FROM public.invites i
    JOIN public.locations l ON l.id = i.location_id
    WHERE i.token_hash = p_token_hash
  $$;
-- Grants first: once ownership moves, this role can no longer change them.
REVOKE EXECUTE ON FUNCTION app.resolve_invite_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_invite_token(text) TO app_runtime;
ALTER FUNCTION app.resolve_invite_token(text) OWNER TO app_resolver;

-- ── Retention (decisions 0021, 0088) ────────────────────────────────────────
-- The body from 0028, unchanged, plus the invites after the visits.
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

  PERFORM set_config('app.retention_purge', 'off', true);
  RETURN removed;
END
$$;

RESET ROLE;
