-- Contractor certificate emails (decision 0099). When a contractor's
-- certificate of insurance is about to expire, the contractor is emailed too,
-- with a link to upload the new one. The owners' list (0007, 0022) is
-- unchanged: it keeps its own notice, so neither email can stop the other.
--
-- Forward only. To undo it, a later migration would drop the two tables, the
-- location column and app.contractor_certificates_due /
-- app.resolve_certificate_link, and narrow document_notices.notice again.

-- ── The setting ─────────────────────────────────────────────────────────────
-- Per location, on until an owner or admin turns it off. The owners' email
-- does not read it.
ALTER TABLE locations ADD COLUMN contractor_certificate_emails boolean NOT NULL DEFAULT true;

-- ── Once per certificate ────────────────────────────────────────────────────
-- The contractor's email is recorded apart from the owners' ('expiring').
ALTER TABLE document_notices DROP CONSTRAINT document_notices_notice_check;
ALTER TABLE document_notices ADD CONSTRAINT document_notices_notice_check
  CHECK (notice IN ('expiring', 'expiring_contractor'));

-- ── The upload link ─────────────────────────────────────────────────────────
-- One per emailed certificate. Two random tokens, stored only as hashes: one
-- uploads a new certificate of the same kind, once, until expires_at; the
-- other stops these emails at this location, with no expiry. Bookkeeping, not
-- evidence: the certificate uploaded through it is a document like any other.
-- Goes with the certificate it was sent about (retention removes documents).
CREATE TABLE certificate_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  person_id uuid NOT NULL,
  -- The certificate that is expiring.
  document_id uuid NOT NULL UNIQUE,
  -- Where the person last visited when the email was written: its name is
  -- the email's and the page's site name, and its setting and opt-outs apply.
  location_id uuid NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'es')),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  stop_token_hash text NOT NULL UNIQUE CHECK (stop_token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  -- Set once, when a certificate is uploaded through it.
  used_at timestamptz,
  new_document_id uuid,
  UNIQUE (org_id, id),
  CHECK ((used_at IS NULL) = (new_document_id IS NULL)),
  FOREIGN KEY (org_id, person_id) REFERENCES people (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, document_id) REFERENCES documents (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, new_document_id) REFERENCES documents (org_id, id)
    ON DELETE SET NULL (new_document_id)
);
CREATE INDEX certificate_links_new_document ON certificate_links (org_id, new_document_id);
SELECT app.enable_tenant_rls('certificate_links');

-- ── Opt-outs ────────────────────────────────────────────────────────────────
-- A person who asked for no more certificate emails from a location. Goes
-- with the person.
CREATE TABLE certificate_email_opt_outs (
  org_id uuid NOT NULL REFERENCES organizations (id),
  person_id uuid NOT NULL,
  location_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, person_id, location_id),
  FOREIGN KEY (org_id, person_id) REFERENCES people (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id) ON DELETE CASCADE
);
SELECT app.enable_tenant_rls('certificate_email_opt_outs');

-- ── Which certificates are due a contractor email ───────────────────────────
-- The owners' rule (0022): expiring within p_days, the person's latest of its
-- kind, a visit in the past year, not the demo; and not emailed to them
-- before. Then the location of their most recent visit: its setting on, and
-- no opt-out there. Every site at once, so it is a reviewed cross-tenant
-- function. Ids only: the email is written inside the site's own transaction.
GRANT SELECT (id, contractor_certificate_emails) ON locations TO app_resolver;
GRANT SELECT (person_id, location_id, signed_in_at) ON visits TO app_resolver;
GRANT SELECT ON certificate_email_opt_outs TO app_resolver;
GRANT SELECT (id, org_id, token_hash, stop_token_hash) ON certificate_links TO app_resolver;
SET ROLE app_resolver;
CREATE FUNCTION app.contractor_certificates_due(p_days int)
  RETURNS TABLE (org_id uuid, document_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT d.org_id, d.id
      FROM public.documents d
      CROSS JOIN LATERAL (
        SELECT v.location_id FROM public.visits v
         WHERE v.person_id = d.person_id
         ORDER BY v.signed_in_at DESC LIMIT 1) last_visit
      JOIN public.locations l ON l.id = last_visit.location_id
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
          WHERE n.document_id = d.id AND n.notice = 'expiring_contractor')
       AND l.contractor_certificate_emails
       AND NOT EXISTS (
         SELECT 1 FROM public.certificate_email_opt_outs o
          WHERE o.person_id = d.person_id AND o.location_id = l.id)
  $$;
REVOKE EXECUTE ON FUNCTION app.contractor_certificates_due(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.contractor_certificates_due(int) TO app_runtime;

-- A link from the email, opened before any org is known. One narrow question:
-- which link is this, and is the token the upload one or the stop one.
CREATE FUNCTION app.resolve_certificate_link(p_token_hash text)
  RETURNS TABLE (org_id uuid, link_id uuid, purpose text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT c.org_id, c.id, CASE WHEN c.token_hash = p_token_hash THEN 'upload' ELSE 'stop' END
      FROM public.certificate_links c
     WHERE c.token_hash = p_token_hash OR c.stop_token_hash = p_token_hash
  $$;
REVOKE EXECUTE ON FUNCTION app.resolve_certificate_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_certificate_link(text) TO app_runtime;
RESET ROLE;
