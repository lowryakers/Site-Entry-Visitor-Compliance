-- Forward only, like every migration here. To undo it, a later migration would
-- drop the column, the triggers and the demo functions, and restore the three
-- functions redefined below from 0003, 0007 and 0012; no code before this one
-- reads them.
--
-- The live "try a check-in" demo (decision 0049): one made-up site, marked
-- is_demo, that nobody can sign in to, that never sends an email, that billing,
-- deletion, reminders and leads pass over, and whose visits are wiped nightly.

ALTER TABLE organizations ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
-- At most one demo site.
CREATE UNIQUE INDEX organizations_one_demo ON organizations ((true)) WHERE is_demo;

-- Only the definer function below may set or clear it: the API's own role has
-- table-wide UPDATE on organizations, so a column grant cannot stop it; a
-- trigger can. Inside app.mark_demo_organization the current user is its owner.
CREATE FUNCTION app.guard_is_demo() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.is_demo IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.is_demo ELSE false END)
     AND current_user <> 'app_resolver' THEN
    RAISE EXCEPTION 'organizations.is_demo is set only by app.mark_demo_organization'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER organizations_guard_is_demo
  BEFORE INSERT OR UPDATE OF is_demo ON organizations
  FOR EACH ROW EXECUTE FUNCTION app.guard_is_demo();

-- Whether an organization is the demo, from any role: the triggers below run as
-- whoever inserts, under row-level security.
CREATE FUNCTION app.is_demo_organization(p_org uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT coalesce((SELECT is_demo FROM public.organizations WHERE id = p_org), false) $$;

-- Nobody signs in to the demo: no user row can belong to it.
CREATE FUNCTION app.refuse_demo_user() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF app.is_demo_organization(NEW.org_id) THEN
    RAISE EXCEPTION 'the demo site has no users' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER users_refuse_demo
  BEFORE INSERT OR UPDATE OF org_id ON users
  FOR EACH ROW EXECUTE FUNCTION app.refuse_demo_user();

-- The demo never sends an email: a row for it is dropped before it is stored.
-- (No caller inserts with RETURNING, so dropping, not raising, keeps a demo
-- check-in with a host chosen working while nothing is queued.)
CREATE FUNCTION app.drop_demo_email() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF app.is_demo_organization(NEW.org_id) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER outbound_emails_drop_demo
  BEFORE INSERT ON outbound_emails
  FOR EACH ROW EXECUTE FUNCTION app.drop_demo_email();

SET ROLE app_resolver;

-- Marks the demo site. Called once by the API's ensure step at start-up.
CREATE FUNCTION app.mark_demo_organization(p_org uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    -- Only a site nobody can sign in to: one with users is never the demo.
    UPDATE public.organizations SET is_demo = true
     WHERE id = p_org
       AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.org_id = p_org)
  $$;

-- The demo site, if there is one: the ensure step and the abuse cap look it up
-- before any organization is known.
CREATE FUNCTION app.demo_organization() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT id FROM public.organizations WHERE is_demo $$;

-- Demo visits signed in today (America/Denver), for the global daily cap.
CREATE FUNCTION app.demo_visits_today() RETURNS int
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT count(*)::int FROM public.visits v
      JOIN public.organizations o ON o.id = v.org_id
     WHERE o.is_demo
       AND v.signed_in_at >= (date_trunc('day', now() AT TIME ZONE 'America/Denver')
                              AT TIME ZONE 'America/Denver')
  $$;

-- Belt and braces: never hand a demo email to the sender (0003, plus the filter).
CREATE OR REPLACE FUNCTION app.claim_outbound_emails(p_limit int)
  RETURNS SETOF public.outbound_emails
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.outbound_emails e
       SET attempts = e.attempts + 1,
           next_attempt_at = now() + make_interval(mins => power(2, e.attempts)::int)
     WHERE e.id IN (
       SELECT id FROM public.outbound_emails
        WHERE sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now()
          AND NOT app.is_demo_organization(org_id)
        ORDER BY next_attempt_at
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED)
    RETURNING e.*
  $$;

-- Ended and never-started sites are deleted (0012); the demo has no
-- subscription by design and is never one of them.
CREATE OR REPLACE FUNCTION app.delete_ended_organizations(p_billing_enabled boolean)
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  o record;
  deleted int := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app.retention'));
  FOR o IN
    SELECT s.org_id FROM public.subscriptions s
     WHERE s.ended_at IS NOT NULL AND s.ended_at < now() - interval '30 days'
       AND s.status IN ('canceled', 'incomplete_expired')
    UNION
    SELECT g.id FROM public.organizations g
     WHERE p_billing_enabled
       AND NOT g.is_demo
       AND g.created_at < now() - interval '90 days'
       AND NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.org_id = g.id)
  LOOP
    PERFORM app.delete_organization(o.org_id);
    deleted := deleted + 1;
  END LOOP;
  RETURN deleted;
END
$$;

-- Document reminders (0007), passing over the demo.
CREATE OR REPLACE FUNCTION app.queue_document_reminders(p_days int)
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  reminded int;
BEGIN
  -- Two API instances must not both remind about the same documents.
  PERFORM pg_advisory_xact_lock(hashtext('app.queue_document_reminders'));
  WITH due AS (
    SELECT d.org_id, d.id, d.expires_on, p.first_name, p.last_name, p.company
      FROM public.documents d
      JOIN public.people p ON p.id = d.person_id
     WHERE d.expires_on BETWEEN current_date AND current_date + p_days
       AND NOT app.is_demo_organization(d.org_id)
       AND NOT EXISTS (
         SELECT 1 FROM public.documents newer
          WHERE newer.person_id = d.person_id AND newer.kind = d.kind
            AND newer.expires_on > d.expires_on)
       AND EXISTS (
         SELECT 1 FROM public.visits v
          WHERE v.person_id = d.person_id AND v.signed_in_at > now() - interval '365 days')
       AND NOT EXISTS (
         SELECT 1 FROM public.document_notices n
          WHERE n.document_id = d.id AND n.notice = 'expiring')
  ), noted AS (
    INSERT INTO public.document_notices (org_id, document_id, notice)
    SELECT org_id, id, 'expiring' FROM due
    RETURNING 1
  ), lists AS (
    SELECT org_id,
           jsonb_agg(jsonb_build_object(
             'name', first_name || ' ' || last_name,
             'company', company,
             'expiresOn', to_char(expires_on, 'YYYY-MM-DD'))
             ORDER BY expires_on, last_name, first_name) AS documents
      FROM due GROUP BY org_id
  ), queued AS (
    INSERT INTO public.outbound_emails (org_id, to_address, template, language, data)
    SELECT u.org_id, u.email, 'documents_expiring', 'en',
           jsonb_build_object('organizationName', o.name, 'documents', l.documents)
      FROM lists l
      JOIN public.organizations o ON o.id = l.org_id
      JOIN public.users u ON u.org_id = l.org_id
     WHERE u.role IN ('owner', 'admin') AND u.deactivated_at IS NULL
    RETURNING 1
  )
  SELECT count(*) INTO reminded FROM noted;
  RETURN reminded;
END
$$;

-- The nightly wipe: every visit-side row of the demo site made before the most
-- recent 03:00 America/Denver, and only of the demo site. Run hourly, so a
-- restart never misses a night and a second run finds nothing. Under the same
-- lock and setting as the purge, which the append-only triggers allow. The
-- site's own set-up stays: the organization, location, entry point, content,
-- hosts and booking settings.
CREATE FUNCTION app.wipe_demo_data() RETURNS int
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

  DELETE FROM public.booking_files f USING public.bookings b
   WHERE f.booking_id = b.id AND b.org_id = demo AND b.created_at < cutoff;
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
  DELETE FROM public.documents d
   WHERE d.org_id = demo AND d.uploaded_at < cutoff
     AND NOT EXISTS (SELECT 1 FROM public.visit_documents vd WHERE vd.document_id = d.id);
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

-- Granted by their owner: a grant by anyone else does nothing.
REVOKE EXECUTE ON FUNCTION app.mark_demo_organization(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.demo_organization() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.demo_visits_today() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.wipe_demo_data() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.mark_demo_organization(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.demo_organization() TO app_runtime;
GRANT EXECUTE ON FUNCTION app.demo_visits_today() TO app_runtime;
GRANT EXECUTE ON FUNCTION app.wipe_demo_data() TO app_runtime;

RESET ROLE;

GRANT UPDATE (is_demo) ON organizations TO app_resolver;
REVOKE EXECUTE ON FUNCTION app.is_demo_organization(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_demo_organization(uuid) TO app_runtime, app_resolver;
ALTER FUNCTION app.is_demo_organization(uuid) OWNER TO app_resolver;
