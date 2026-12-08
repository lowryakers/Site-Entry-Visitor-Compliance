-- Retention follow-ups (decision 0021, owner's decisions of December 7, 2026):
-- staff audit entries expire with the site's period, and a site that never
-- started a trial is deleted 90 days after it was created.
--
-- The retention functions belong to app_resolver, so they are replaced as that
-- role (the migration owner may act as it, without inheriting its rights).
SET ROLE app_resolver;

CREATE OR REPLACE FUNCTION app.purge_expired_records()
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

-- Sites whose subscription ended more than 30 days ago (the export window has
-- closed) and, where billing is on, sites created more than 90 days ago that
-- never started a trial. Where billing is off (development, staging) no site
-- has a subscription, so only the ended ones are considered.
DROP FUNCTION app.delete_ended_organizations();
CREATE FUNCTION app.delete_ended_organizations(p_billing_enabled boolean)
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
       AND g.created_at < now() - interval '90 days'
       AND NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.org_id = g.id)
  LOOP
    PERFORM app.delete_organization(o.org_id);
    deleted := deleted + 1;
  END LOOP;
  RETURN deleted;
END
$$;
REVOKE EXECUTE ON FUNCTION app.delete_ended_organizations(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.delete_ended_organizations(boolean) TO app_runtime;

RESET ROLE;
