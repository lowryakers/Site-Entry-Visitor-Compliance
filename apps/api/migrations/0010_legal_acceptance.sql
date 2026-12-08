-- Which Terms of Service and Privacy Policy each person accepted, and when
-- (decision 0020). Recorded at sign-up for the versions the form showed;
-- a new version is a new row. Evidence, so never edited.
CREATE TABLE legal_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  user_id uuid NOT NULL,
  document text NOT NULL CHECK (document IN ('terms', 'privacy', 'dpa')),
  version text NOT NULL CHECK (version ~ '^[0-9]{4}-[0-9]{2}(-[a-z0-9]+)?$'),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (user_id, document, version),
  FOREIGN KEY (org_id, user_id) REFERENCES users (org_id, id)
);
SELECT app.enable_tenant_rls('legal_acceptances');
SELECT app.make_append_only('legal_acceptances');
