-- Returning visitors do not re-sign an agreement they already signed
-- (decision 0035). Off by default: every agreement is signed on every visit,
-- as before, until a site chooses otherwise for that agreement.

-- How long one signature of an agreement's current wording covers later
-- visits. 'until_changed' still stops at 24 months (REUSE_MAX_MONTHS), so a
-- signing visit is never kept alive by reuse for longer than that.
ALTER TABLE agreements
  ADD COLUMN reuse text NOT NULL DEFAULT 'every_visit'
    CHECK (reuse IN ('every_visit', 'until_changed', 'months')),
  ADD COLUMN reuse_months int
    CHECK (reuse_months IS NULL OR reuse_months BETWEEN 1 AND 24),
  ADD CONSTRAINT agreements_reuse_months_set CHECK ((reuse = 'months') = (reuse_months IS NOT NULL));

-- The credential a visitor's own phone holds: issued at a sign-in from a QR
-- poster (never a kiosk), presented on the next visit. Only a hash is stored;
-- the token is shown once. Not evidence, so not append-only; nothing updates it.
CREATE TABLE returning_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  person_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, person_id) REFERENCES people (org_id, id)
);
CREATE INDEX returning_tokens_person ON returning_tokens (org_id, person_id);
SELECT app.enable_tenant_rls('returning_tokens');

-- Which phone a visit was signed in on. Set when the visit is created and
-- never changed (the visit guard already refuses other changes).
ALTER TABLE visits
  ADD COLUMN returning_token_id uuid,
  ADD CONSTRAINT visits_returning_token
    FOREIGN KEY (org_id, returning_token_id) REFERENCES returning_tokens (org_id, id);
CREATE INDEX visits_returning_token ON visits (returning_token_id)
  WHERE returning_token_id IS NOT NULL;

-- Evidence that a visit was covered by an earlier signature instead of a new
-- one. Points at the original signature, never at another coverage row, so
-- the exact words, language, name, mark, time and fingerprint stay provable
-- from one row, and the validity window always counts from a real signature.
-- The rule in force that day is kept with it.
CREATE TABLE signature_reuses (
  org_id uuid NOT NULL REFERENCES organizations (id),
  visit_id uuid NOT NULL,
  signature_id uuid NOT NULL,
  agreement_revision_id uuid NOT NULL,
  reuse_rule text NOT NULL CHECK (reuse_rule IN ('until_changed', 'months')),
  reuse_months int CHECK (reuse_months IS NULL OR reuse_months BETWEEN 1 AND 24),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (visit_id, agreement_revision_id),
  CHECK ((reuse_rule = 'months') = (reuse_months IS NOT NULL)),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id),
  FOREIGN KEY (org_id, signature_id) REFERENCES signatures (org_id, id),
  FOREIGN KEY (org_id, agreement_revision_id) REFERENCES agreement_revisions (org_id, id)
);
CREATE INDEX signature_reuses_signature ON signature_reuses (signature_id);
SELECT app.enable_tenant_rls('signature_reuses');
SELECT app.make_append_only('signature_reuses');

-- ── Retention (decision 0021) ───────────────────────────────────────────────
-- A signing visit is kept while a kept visit relies on one of its
-- signatures, directly or through other kept visits. How long that lasts is
-- bounded by the person's own continued visits: each link in a chain is a real
-- signature made within its agreement's period (24 months at most) of the
-- visit relying on it.
SET ROLE app_resolver;

CREATE OR REPLACE FUNCTION app.expired_visits() RETURNS TABLE (id uuid)
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $f$
    WITH RECURSIVE past AS (
      SELECT v.id
        FROM public.visits v
        JOIN public.organizations o ON o.id = v.org_id
       WHERE v.signed_in_at < now() - make_interval(years => o.retention_years)
         AND v.signed_out_at IS NOT NULL
    ),
    -- Visits a kept visit relies on, directly or through other kept visits:
    -- a visit inside its period relies on Z's signature through A's, so A
    -- and Z are both kept until it goes.
    kept(id) AS (
      SELECT s.visit_id
        FROM public.signature_reuses r
        JOIN public.signatures s ON s.id = r.signature_id
       WHERE r.visit_id NOT IN (SELECT id FROM past)
      UNION
      SELECT s.visit_id
        FROM kept k
        JOIN public.signature_reuses r ON r.visit_id = k.id
        JOIN public.signatures s ON s.id = r.signature_id
    )
    SELECT p.id FROM past p WHERE p.id NOT IN (SELECT id FROM kept)
  $f$;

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

  -- Closed visits older than their site's period, unless a kept visit still
  -- relies on one of their signatures. Recomputed per statement: every delete
  -- below is idempotent. Coverage rows go first, then what they point at.
  DELETE FROM public.signature_reuses r
   WHERE r.visit_id IN (SELECT id FROM app.expired_visits());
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
