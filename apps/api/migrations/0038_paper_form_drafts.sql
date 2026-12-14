-- Forward only, like every migration here.
--
-- Draft a setup from the paper form (decision 0080). On wherever the server has
-- the model's key. The blank form an owner or admin sends (a photo, a PDF or
-- pasted text) is held only while it is read: the moment the draft is made, or
-- the reading fails, its bytes, text or bucket key are cleared in the same
-- statement that records the result (a check below makes any other state
-- impossible). The draft itself is deleted within 24 hours of sending.
-- Nothing here is evidence: a visitor type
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
  -- The form: bytes (no bucket), a bucket key, or the pasted text. Exactly one
  -- while it is being read, none once it has been (see the check below).
  data bytea CHECK (data IS NULL OR octet_length(data) = size_bytes),
  storage_key text UNIQUE CHECK (
    storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  source_text text CHECK (length(source_text) BETWEEN 1 AND 20000),
  CHECK (num_nonnulls(data, storage_key, source_text) <= 1),
  CHECK (source_text IS NULL OR content_type = 'text/plain'),
  CHECK (data IS NULL AND storage_key IS NULL OR content_type <> 'text/plain'),
  -- ── The reading ──
  state text NOT NULL DEFAULT 'reading' CHECK (state IN ('reading', 'ready', 'failed')),
  failure text CHECK (failure IN ('unreadable', 'filled_in', 'invalid', 'unavailable')),
  -- Agreements, visitor types and unsure notes, as checked by the Pack schema.
  content jsonb,
  CHECK ((state = 'ready') = (content IS NOT NULL)),
  CHECK ((state = 'failed') = (failure IS NOT NULL)),
  -- The form is held while it is read, and never after: a draft made or failed
  -- has no bytes, text or key.
  CHECK ((state = 'reading') = (num_nonnulls(data, storage_key, source_text) = 1)),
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

-- ── The backstop ───────────────────────────────────────────────────────────
-- Every 10 minutes (jobs.ts), for what a request left behind (a restart while a
-- form was being read, a photo sent to the bucket and never named):
--   1. a form still held 15 minutes after sending (a reading gets 5) is
--      cleared, its bucket object listed for deletion in the same statement,
--      and the draft marked failed ('unavailable');
--   2. uploads that carried a form, or were never named, 15 minutes on (a
--      signed PUT works 10), go, an open one's object listed;
--   3. every draft 23 hours after sending is deleted, so nothing outlives 24.
-- Its own function, so a later redefinition of another job never drops it.
-- app_resolver already reads and deletes every table (default privileges) and
-- adds to storage.deletions; it may also clear a held form, nothing else.
GRANT UPDATE (data, storage_key, source_text, state, failure, read_at)
  ON paper_form_drafts TO app_resolver;
SET ROLE app_resolver;
CREATE FUNCTION app.delete_paper_form_drafts()
  RETURNS TABLE (forms_cleared int, drafts_deleted int)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  cleared int;
  deleted int;
BEGIN
  WITH held AS (
    SELECT d.id, d.storage_key FROM public.paper_form_drafts d
     WHERE d.state = 'reading' AND d.created_at <= now() - interval '15 minutes'
       FOR UPDATE),
  done AS (
    UPDATE public.paper_form_drafts d
       SET data = NULL, storage_key = NULL, source_text = NULL,
           state = 'failed', failure = 'unavailable', read_at = now()
      FROM held h WHERE d.id = h.id
    RETURNING h.storage_key),
  listed AS (
    INSERT INTO storage.deletions (storage_key)
    SELECT storage_key FROM done WHERE storage_key IS NOT NULL
    RETURNING 1)
  SELECT count(*) INTO cleared FROM done;

  WITH gone AS (
    DELETE FROM public.pending_uploads p
     WHERE p.scope = 'paper_form' AND p.created_at <= now() - interval '15 minutes'
    RETURNING CASE WHEN p.state IN ('issued', 'uploaded') THEN p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key)
  SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;

  -- A draft this old holds no form (step 1 cleared any); a key is listed anyway.
  WITH gone AS (
    DELETE FROM public.paper_form_drafts d
     WHERE d.created_at <= now() - interval '23 hours'
    RETURNING d.storage_key),
  listed AS (
    INSERT INTO storage.deletions (storage_key)
    SELECT storage_key FROM gone WHERE storage_key IS NOT NULL
    RETURNING 1)
  SELECT count(*) INTO deleted FROM gone;

  forms_cleared := cleared;
  drafts_deleted := deleted;
  RETURN NEXT;
END
$$;
REVOKE EXECUTE ON FUNCTION app.delete_paper_form_drafts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.delete_paper_form_drafts() TO app_runtime;
RESET ROLE;
