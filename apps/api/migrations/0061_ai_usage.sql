-- AI reading's usage record (decision 0108). One row per reading a feature
-- asked for: certificates of insurance (coi_reading) and old paper sign-in
-- sheets (paper_sheet_reading). It is our own record, for the silent
-- per-location caps and our internal cost reporting; no screen a customer
-- sees reads it. AI reading is part of the flat price per location: nothing
-- here is billed.
--
-- It holds counts and nothing else: which feature, which location, which
-- model, how it ended (read, failed, or capped: over a cap, so never sent),
-- tokens in and out, an estimated cost in US dollars, and how long it took.
-- Never the file, the reply, a file name, a person's name or any value read.
--
-- A count is not evidence: an ordinary tenant table, deleted with its
-- organization like every other. Each row belongs to one location, so a
-- person given some locations (decision 0106) sees only theirs.
--
-- Forward only. To undo it, a later migration drops the table.
CREATE TABLE ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  feature text NOT NULL CHECK (feature IN ('coi_reading', 'paper_sheet_reading')),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 100),
  input_tokens int NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens int NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  estimated_cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  outcome text NOT NULL CHECK (outcome IN ('read', 'failed', 'capped')),
  duration_ms int NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id)
);
-- The caps count a location's readings of one feature this day and month.
CREATE INDEX ai_usage_caps ON ai_usage (org_id, location_id, feature, created_at);
SELECT app.enable_tenant_rls('ai_usage');

CREATE POLICY location_scope ON ai_usage AS RESTRICTIVE
  USING (app.in_location_scope(location_id));
