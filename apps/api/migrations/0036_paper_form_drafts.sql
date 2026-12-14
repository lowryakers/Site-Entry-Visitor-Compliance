-- Forward only, like every migration here.
--
-- Draft a setup from the paper form (decision 0076). Behind PAPER_FORM_DRAFTS,
-- off by default. The form an owner or admin sends (a photo, a PDF or pasted
-- text) and the draft read from it live in one row, deleted, row and bucket
-- object, within 24 hours of sending. Nothing here is evidence: a visitor type
-- the owner approves is copied into the site's own content (visitor_types,
-- agreements, agreement_revisions), which keeps its own rules and audit.

CREATE TABLE paper_form_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- ── The form as sent ──
  -- 'text/plain' for pasted text; never the file's name (it may carry a person's).
  content_type text NOT NULL
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain')),
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- One of the three: bytes (no bucket), a bucket key, or the pasted text.
  data bytea CHECK (data IS NULL OR octet_length(data) = size_bytes),
  storage_key text UNIQUE CHECK (
    storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  source_text text CHECK (length(source_text) BETWEEN 1 AND 20000),
  CHECK (num_nonnulls(data, storage_key, source_text) = 1),
  CHECK ((content_type = 'text/plain') = (source_text IS NOT NULL)),
  -- ── The reading ──
  state text NOT NULL DEFAULT 'reading' CHECK (state IN ('reading', 'ready', 'failed')),
  failure text CHECK (failure IN ('unreadable', 'invalid', 'unavailable')),
  -- Agreements, visitor types and unsure notes, as checked by the Pack schema.
  content jsonb,
  CHECK ((state = 'ready') = (content IS NOT NULL)),
  CHECK ((state = 'failed') = (failure IS NOT NULL)),
  read_at timestamptz,
  -- ── The owner's review ──
  -- Draft visitor-type keys previewed, and those approved (key → visitor_types.id).
  previewed text[] NOT NULL DEFAULT '{}',
  approved jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(approved) = 'object'),
  -- Agreements already added from this draft (draft key → agreements.id), so
  -- two visitor types that share one get the same agreement.
  added_agreements jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(added_agreements) = 'object'),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, created_by) REFERENCES users (org_id, id)
);
CREATE INDEX paper_form_drafts_age ON paper_form_drafts (created_at);
SELECT app.enable_tenant_rls('paper_form_drafts');

-- A photo or PDF sent straight to the bucket goes through pending_uploads like
-- every other file (0027, 0034): scope and kind 'paper_form', no visit, booking
-- or expiry date. The verifier never leases one (it has no visit or booking).
ALTER TABLE pending_uploads ADD COLUMN paper_form_draft_id uuid;
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_scope_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_scope_check
  CHECK (scope IN ('entry', 'late', 'booking', 'setup', 'paper_form'));
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_kind_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_kind_check
  CHECK (kind IN ('insurance', 'bill_of_lading', 'setup_form', 'paper_form'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_paper_form_kind
  CHECK ((scope = 'paper_form') = (kind = 'paper_form'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_paper_form_by
  CHECK (scope <> 'paper_form' OR added_by IS NOT NULL);
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_expiry;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_expiry
  CHECK (scope IN ('booking', 'setup', 'paper_form') OR expires_on IS NOT NULL);
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_attached_to;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_attached_to
  CHECK (state <> 'attached'
         OR num_nonnulls(document_id, booking_file_id, setup_form_id, paper_form_draft_id) = 1);

-- ── The job ─────────────────────────────────────────────────────────────────
-- Hourly (jobs.ts). Deletes every draft 23 hours after its form was sent, so
-- with an hourly run nothing is kept past 24: the row, its pasted text or
-- bytes, its bucket object (listed in storage.deletions in the same
-- statement), and the uploads that carried it. Its own function, so a later
-- redefinition of another job never drops it. app_resolver already reads and
-- deletes every table (default privileges) and adds to storage.deletions.
SET ROLE app_resolver;
CREATE FUNCTION app.delete_paper_form_drafts()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  deleted int;
BEGIN
  WITH gone AS (
    DELETE FROM public.paper_form_drafts d
     WHERE d.created_at <= now() - interval '23 hours'
    RETURNING d.storage_key),
  listed AS (
    INSERT INTO storage.deletions (storage_key)
    SELECT storage_key FROM gone WHERE storage_key IS NOT NULL
    RETURNING 1)
  SELECT count(*) INTO deleted FROM gone;
  -- An attached upload's object was listed when it was copied; an open one's here.
  WITH gone AS (
    DELETE FROM public.pending_uploads p
     WHERE p.scope = 'paper_form' AND p.created_at <= now() - interval '23 hours'
    RETURNING CASE WHEN p.state IN ('issued', 'uploaded') THEN p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key)
  SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;
  RETURN deleted;
END
$$;
REVOKE EXECUTE ON FUNCTION app.delete_paper_form_drafts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.delete_paper_form_drafts() TO app_runtime;
RESET ROLE;
