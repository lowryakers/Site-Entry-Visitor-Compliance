-- A site's logo, shown to visitors and printed on its QR poster. Small, stored
-- in the database (no file storage needed yet), and only raster formats: an
-- SVG can carry script, so it is never accepted.
CREATE TABLE org_logos (
  org_id uuid PRIMARY KEY REFERENCES organizations (id),
  content_type text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 307200),
  -- Identifies this exact image, so browsers can cache it until it changes.
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_rls('org_logos');
