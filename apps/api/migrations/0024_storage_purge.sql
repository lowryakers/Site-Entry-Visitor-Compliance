-- The purge functions list every bucket object they delete (decision 0058).
--
-- Each body is copied exactly from its latest version (purge_expired_records
-- from 0021, delete_organization from 0011, wipe_demo_data from 0022). The only
-- additions: a DELETE of documents or booking_files becomes
--   WITH gone AS (DELETE ... RETURNING storage_key) INSERT INTO storage.deletions
-- so the object goes on the list in the same statement as its row; and the
-- uploads still on their way to a visit or booking being removed
-- (pending_uploads, 0023) go first, since they refer to it. An attached
-- upload's object belongs to its document or file, so only that row lists it.
--
-- Forward only. To undo it, a later migration would restore those three bodies.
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

CREATE OR REPLACE FUNCTION app.delete_organization(p_org uuid)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t record;
  remaining int;
  pass int := 0;
BEGIN
  PERFORM set_config('app.retention_purge', 'on', true);
  LOOP
    pass := pass + 1;
    remaining := 0;
    FOR t IN
      SELECT c.relname,
             CASE WHEN c.relname = 'organizations' THEN 'id' ELSE 'org_id' END AS key,
             EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = c.oid AND a.attname = 'storage_key'
                        AND NOT a.attisdropped) AS has_key
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY (c.relname = 'organizations'), c.relname
    LOOP
      BEGIN
        IF t.has_key THEN
          -- 0058: a table that points at bucket objects lists them for deletion
          -- in the same statement, so a table added later is covered too.
          EXECUTE format(
            'WITH gone AS (DELETE FROM public.%I WHERE %I = $1 RETURNING storage_key)
             INSERT INTO storage.deletions (storage_key)
             SELECT storage_key FROM gone WHERE storage_key IS NOT NULL',
            t.relname, t.key) USING p_org;
        ELSE
          EXECUTE format('DELETE FROM public.%I WHERE %I = $1', t.relname, t.key) USING p_org;
        END IF;
      EXCEPTION WHEN foreign_key_violation THEN
        remaining := remaining + 1;
      END;
    END LOOP;
    EXIT WHEN remaining = 0;
    IF pass > 20 THEN
      RAISE EXCEPTION 'organization % could not be deleted: foreign keys still refer to it', p_org;
    END IF;
  END LOOP;
  PERFORM set_config('app.retention_purge', 'off', true);
END
$$;

CREATE OR REPLACE FUNCTION app.wipe_demo_data() RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  demo uuid;
  cutoff timestamptz;
  removed int;
BEGIN
  SELECT id INTO demo FROM public.organizations WHERE is_demo;
  IF demo IS NULL THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('app.retention'));
  PERFORM set_config('app.retention_purge', 'on', true);
  -- The most recent 03:00 in Denver.
  cutoff := (date_trunc('day', now() AT TIME ZONE 'America/Denver') + interval '3 hours')
            AT TIME ZONE 'America/Denver';
  IF cutoff > now() THEN
    cutoff := cutoff - interval '1 day';
  END IF;

  WITH gone AS (
    DELETE FROM public.booking_files f USING public.bookings b
     WHERE f.booking_id = b.id AND b.org_id = demo AND b.created_at < cutoff
    RETURNING f.storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  WITH gone AS (
    DELETE FROM public.pending_uploads p
     WHERE p.org_id = demo AND p.created_at < cutoff
    RETURNING CASE WHEN p.state = 'attached' THEN NULL ELSE p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  DELETE FROM public.bookings WHERE org_id = demo AND created_at < cutoff;
  DELETE FROM public.signature_reuses r USING public.visits v
   WHERE r.visit_id = v.id AND v.org_id = demo AND v.signed_in_at < cutoff;
  DELETE FROM public.roll_call_people rp USING public.visits v
   WHERE rp.visit_id = v.id AND v.org_id = demo AND v.signed_in_at < cutoff;
  DELETE FROM public.roll_call_people rp USING public.roll_calls rc
   WHERE rp.roll_call_id = rc.id AND rc.org_id = demo AND rc.started_at < cutoff;
  DELETE FROM public.roll_calls WHERE org_id = demo AND started_at < cutoff;
  DELETE FROM public.visit_documents vd USING public.visits v
   WHERE vd.visit_id = v.id AND v.org_id = demo AND v.signed_in_at < cutoff;
  -- A newer demo visit may reuse an old visit's signature: its reuse row goes
  -- with the signature (the newer visit stays).
  DELETE FROM public.signature_reuses r USING public.signatures s, public.visits v
   WHERE r.signature_id = s.id AND s.visit_id = v.id
     AND r.org_id = demo AND v.org_id = demo AND v.signed_in_at < cutoff;
  DELETE FROM public.signatures s USING public.visits v
   WHERE s.visit_id = v.id AND v.org_id = demo AND v.signed_in_at < cutoff;
  DELETE FROM public.visits WHERE org_id = demo AND signed_in_at < cutoff;
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM public.document_notices n USING public.documents d
   WHERE n.document_id = d.id AND d.org_id = demo AND d.uploaded_at < cutoff;
  WITH gone AS (
    DELETE FROM public.documents d
     WHERE d.org_id = demo AND d.uploaded_at < cutoff
       AND NOT EXISTS (SELECT 1 FROM public.visit_documents vd WHERE vd.document_id = d.id)
    RETURNING d.storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  DELETE FROM public.returning_tokens t
   WHERE t.org_id = demo AND t.created_at < cutoff
     AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.returning_token_id = t.id);
  DELETE FROM public.people p
   WHERE p.org_id = demo AND p.created_at < cutoff
     AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.person_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.documents d WHERE d.person_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.returning_tokens t WHERE t.person_id = p.id);
  DELETE FROM public.audit_log WHERE org_id = demo AND occurred_at < cutoff;
  DELETE FROM public.outbound_emails WHERE org_id = demo;

  PERFORM set_config('app.retention_purge', 'off', true);
  RETURN removed;
END
$$;

RESET ROLE;
