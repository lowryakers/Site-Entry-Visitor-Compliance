-- The people a visitor can say they are here to see, and who is told when they
-- arrive (decision 0017). Not the same as staff accounts: the plant manager a
-- contractor asks for may never sign in to this app.
CREATE TABLE hosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  email text NOT NULL
    CHECK (email = lower(btrim(email)) AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' AND length(email) <= 254),
  -- The language their arrival emails are written in.
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'es')),
  -- Removed hosts stay, so past visits still name who was visited.
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE UNIQUE INDEX hosts_org_email ON hosts (org_id, email) WHERE active;
SELECT app.enable_tenant_rls('hosts');

-- Who the visitor chose. host_name stays the name as shown on the pass and in
-- the log, whether chosen from the list or typed.
ALTER TABLE visits
  ADD COLUMN host_id uuid,
  ADD FOREIGN KEY (org_id, host_id) REFERENCES hosts (org_id, id);
