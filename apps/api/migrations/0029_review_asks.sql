-- The in-app request for a G2 review (decision 0064): one row per organization,
-- written the first time its owner answers the banner. No row: never answered.
--
-- "Not now" hides the banner for 60 days (hidden_until); a second "Not now" or
-- a click on "Leave a review" (clicked_at) ends it for good. Each answer is
-- also in the audit log. A row is a preference, not evidence, so it is an
-- ordinary tenant table, deleted with the organization like every other.
CREATE TABLE review_asks (
  org_id uuid PRIMARY KEY REFERENCES organizations (id),
  dismissals int NOT NULL DEFAULT 0 CHECK (dismissals BETWEEN 0 AND 2),
  hidden_until timestamptz,
  clicked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_rls('review_asks');
