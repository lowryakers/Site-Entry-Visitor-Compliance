-- Forward only, like every migration here. To undo it, a later migration would
-- restore purge_expired_records from 0019; no code before this one reads it.
--
-- The nightly purge no longer fails on a reuse row (decision 0021, addendum of
-- December 12, 2026). Redefined from 0019's body, bookings included; only the
-- expired visits are worked out once, with new reuse rows held off, instead of
-- per statement.
-- The rule of what is kept (decision 0035) is unchanged.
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
  DELETE FROM public.booking_files f
   USING public.bookings b
   WHERE f.booking_id = b.id AND b.visit_id IS NULL
     AND b.starts_at < now() - interval '90 days';
  DELETE FROM public.bookings b
   WHERE b.visit_id IS NULL AND b.starts_at < now() - interval '90 days';
  DELETE FROM public.booking_files f
   USING public.bookings b, public.organizations o
   WHERE f.booking_id = b.id AND o.id = b.org_id AND b.visit_id IS NOT NULL
     AND b.starts_at < now() - make_interval(years => o.retention_years);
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
  DELETE FROM public.signatures s
   WHERE s.visit_id = ANY (expired);
  DELETE FROM public.visits v
   WHERE v.id = ANY (expired);
  GET DIAGNOSTICS removed = ROW_COUNT;

  -- Documents no remaining visit relied on, older than the site's period.
  DELETE FROM public.document_notices n
   WHERE n.document_id IN (SELECT id FROM app.stale_documents());
  DELETE FROM public.documents d
   WHERE d.id IN (SELECT id FROM app.stale_documents());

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
