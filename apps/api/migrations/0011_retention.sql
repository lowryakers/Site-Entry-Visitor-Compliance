-- Data retention (decision 0021): each site keeps visit records and signed
-- agreements for 1 to 7 years (2 by default), purged nightly; screening
-- answers are kept as "passed" only; a cancelled site's data is deleted 30 days
-- after its subscription ends.

ALTER TABLE organizations
  ADD COLUMN retention_years int NOT NULL DEFAULT 2 CHECK (retention_years BETWEEN 1 AND 7);

-- When the subscription ended (cancelled or expired), for the 30-day export
-- window. Cleared if the site subscribes again.
ALTER TABLE subscriptions ADD COLUMN ended_at timestamptz;

-- Which version of the visitor type's questions a visitor answered: a
-- fingerprint of the questions as asked, so "passed" means something exact.
ALTER TABLE visits ADD COLUMN questions_sha256 text
  CHECK (questions_sha256 IS NULL OR questions_sha256 ~ '^[0-9a-f]{64}$');

-- ── Screening answers already stored become "passed" ───────────────────────
-- A screening question (yes/no with a required answer) of a stored visit was
-- necessarily answered the allowed way, or the visit would not exist. The
-- answer itself can be health information, so it is replaced by the result.
-- The visit guard allows only sign-out changes; this one-time rewrite is the
-- reviewed exception.
ALTER TABLE visits DISABLE TRIGGER visits_guard;
UPDATE visits v
   SET answers = (
     SELECT jsonb_agg(
              CASE WHEN s.key IS NOT NULL
                   THEN (a - 'answer' - 'answerLabel') || '{"answer": null, "screening": "passed"}'::jsonb
                   ELSE a END
              ORDER BY ord)
       FROM jsonb_array_elements(v.answers) WITH ORDINALITY AS e(a, ord)
       LEFT JOIN LATERAL (
         SELECT q ->> 'key' AS key
           FROM visitor_types t, jsonb_array_elements(t.questions) q
          WHERE t.id = v.visitor_type_id
            AND q ->> 'type' = 'yes_no' AND q ? 'allowedAnswer'
            AND q ->> 'key' = a ->> 'key'
       ) s ON true)
 WHERE jsonb_array_length(v.answers) > 0;
ALTER TABLE visits ENABLE TRIGGER visits_guard;

-- ── The one way evidence is ever deleted ────────────────────────────────────
-- Append-only tables refuse UPDATE, DELETE and TRUNCATE. The only exception is
-- a DELETE run by the retention functions below: they run as app_resolver and
-- switch on app.retention_purge for their own transaction. The API's role is
-- never app_resolver, so setting the flag itself changes nothing.
CREATE OR REPLACE FUNCTION app.forbid_mutation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND current_user = 'app_resolver'
     AND current_setting('app.retention_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'SEA01';
END
$$;

-- What the purge removes, as functions so each delete recomputes the same set.
-- Owned by app_resolver like the purge, so they see every site.
CREATE FUNCTION app.expired_visits() RETURNS TABLE (id uuid)
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $f$
    SELECT v.id
      FROM public.visits v
      JOIN public.organizations o ON o.id = v.org_id
     WHERE v.signed_in_at < now() - make_interval(years => o.retention_years)
       AND v.signed_out_at IS NOT NULL
  $f$;

CREATE FUNCTION app.stale_documents() RETURNS TABLE (id uuid)
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $f$
    SELECT d.id
      FROM public.documents d
      JOIN public.organizations o ON o.id = d.org_id
     WHERE d.uploaded_at < now() - make_interval(years => o.retention_years)
       AND NOT EXISTS (SELECT 1 FROM public.visit_documents vd WHERE vd.document_id = d.id)
  $f$;

-- Deletes records past each site's retention period. Returns how many visits
-- it removed. Idempotent: run it as often as you like.
CREATE FUNCTION app.purge_expired_records()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  removed int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app.retention'));
  PERFORM set_config('app.retention_purge', 'on', true);

  -- Closed visits older than their site's period. Recomputed per statement:
  -- every delete below is idempotent.
  DELETE FROM public.roll_call_people rp
   WHERE rp.visit_id IN (SELECT id FROM app.expired_visits());
  DELETE FROM public.visit_documents vd
   WHERE vd.visit_id IN (SELECT id FROM app.expired_visits());
  DELETE FROM public.signatures s
   WHERE s.visit_id IN (SELECT id FROM app.expired_visits());
  DELETE FROM public.visits v
   WHERE v.id IN (SELECT id FROM app.expired_visits());
  GET DIAGNOSTICS removed = ROW_COUNT;

  -- Documents no remaining visit relied on, older than the site's period.
  DELETE FROM public.document_notices n
   WHERE n.document_id IN (SELECT id FROM app.stale_documents());
  DELETE FROM public.documents d
   WHERE d.id IN (SELECT id FROM app.stale_documents());

  -- People with nothing left: no visits, no documents.
  DELETE FROM public.people p
   WHERE NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.person_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.documents d WHERE d.person_id = p.id);

  -- Roll calls past the period (their lists are gone with the visits).
  DELETE FROM public.roll_call_people rp
   USING public.roll_calls r, public.organizations o
   WHERE rp.roll_call_id = r.id AND o.id = r.org_id
     AND r.started_at < now() - make_interval(years => o.retention_years);
  DELETE FROM public.roll_calls r
   USING public.organizations o
   WHERE o.id = r.org_id AND r.finished_at IS NOT NULL
     AND r.started_at < now() - make_interval(years => o.retention_years);

  -- Audit entries made by visitors carry their names; they go with the visits.
  DELETE FROM public.audit_log a
   USING public.organizations o
   WHERE o.id = a.org_id AND a.actor_type = 'visitor'
     AND a.occurred_at < now() - make_interval(years => o.retention_years);

  -- Sent or failed emails are kept 90 days for troubleshooting, then go.
  DELETE FROM public.outbound_emails
   WHERE (sent_at IS NOT NULL OR failed_at IS NOT NULL)
     AND created_at < now() - interval '90 days';

  PERFORM set_config('app.retention_purge', 'off', true);
  RETURN removed;
END
$$;

-- Deletes every row of one organization, in whatever order its foreign keys
-- need: repeated passes over every table in public, so a table added later is
-- covered without changing this function (the tenancy suite proves it).
CREATE FUNCTION app.delete_organization(p_org uuid)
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
             CASE WHEN c.relname = 'organizations' THEN 'id' ELSE 'org_id' END AS key
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY (c.relname = 'organizations'), c.relname
    LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE %I = $1', t.relname, t.key) USING p_org;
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

-- Organizations whose subscription ended more than 30 days ago: the export
-- window has closed. Returns how many were deleted.
CREATE FUNCTION app.delete_ended_organizations()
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
  LOOP
    PERFORM app.delete_organization(o.org_id);
    deleted := deleted + 1;
  END LOOP;
  RETURN deleted;
END
$$;

-- app_resolver may now delete (and read what a delete's conditions need) in
-- every table, now and for tables migrations add later. The functions above
-- are the only code that uses it for evidence; the trigger checks.
GRANT SELECT, DELETE ON ALL TABLES IN SCHEMA public TO app_resolver;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, DELETE ON TABLES TO app_resolver;

-- Grants first: once ownership moves, this role can no longer change them.
-- The API runs the two nightly jobs; deleting one organization on demand is
-- reachable only through them.
REVOKE EXECUTE ON FUNCTION app.expired_visits() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.stale_documents() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.delete_organization(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.purge_expired_records() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.delete_ended_organizations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_expired_records() TO app_runtime;
GRANT EXECUTE ON FUNCTION app.delete_ended_organizations() TO app_runtime;
ALTER FUNCTION app.expired_visits() OWNER TO app_resolver;
ALTER FUNCTION app.stale_documents() OWNER TO app_resolver;
ALTER FUNCTION app.delete_organization(uuid) OWNER TO app_resolver;
ALTER FUNCTION app.purge_expired_records() OWNER TO app_resolver;
ALTER FUNCTION app.delete_ended_organizations() OWNER TO app_resolver;
