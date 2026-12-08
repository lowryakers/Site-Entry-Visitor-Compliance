-- A site's own brand color and welcome line for its visitor check-in.
-- Both optional; no row means "Entrisa default", exactly as before.
--
-- Numbered 0014, after the retention follow-up (0012, PR #13) and lead
-- follow-up (0013, PR #12), both merged first.
CREATE TABLE org_branding (
  org_id uuid PRIMARY KEY REFERENCES organizations (id),
  brand_color text CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-F]{6}$'),
  -- {"en": "...", "es": "..."}: customer-written, English required, Spanish optional.
  welcome jsonb CHECK (
    welcome IS NULL OR (
      app.is_localized_text(welcome)
      AND char_length(welcome ->> 'en') <= 140
      AND (NOT welcome ? 'es' OR char_length(welcome ->> 'es') <= 140)
    )
  ),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- No row stands for "neither set"; a row with neither is not kept.
  CHECK (brand_color IS NOT NULL OR welcome IS NOT NULL)
);
SELECT app.enable_tenant_rls('org_branding');
