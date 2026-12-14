-- What a visitor is told when the check-in page cannot load or send within
-- 8 seconds (decision 0069): the site's own sentence, in English and Spanish,
-- and a phone number to call. Kept with the site's other look settings,
-- edited under Setup -> Site look.
--
-- Both optional. No sentence means the default ("Please write your name on
-- the paper sheet at the front desk. We will add you."), which the visitor's
-- page carries itself; no phone means no Call button.
--
-- No row still means "every default". The check now allows a row that just
-- holds a sentence or a phone.
ALTER TABLE org_branding
  ADD COLUMN fallback jsonb CHECK (
    fallback IS NULL OR (
      app.is_localized_text(fallback)
      AND char_length(fallback ->> 'en') <= 200
      AND (NOT fallback ? 'es' OR char_length(fallback ->> 'es') <= 200)
    )
  ),
  -- As typed (trimmed); the API checks it has 7 to 15 digits (decision 0044).
  ADD COLUMN fallback_phone text CHECK (
    fallback_phone IS NULL OR char_length(fallback_phone) BETWEEN 7 AND 40
  );

ALTER TABLE org_branding DROP CONSTRAINT org_branding_check;
ALTER TABLE org_branding ADD CONSTRAINT org_branding_check
  CHECK (
    brand_color IS NOT NULL
    OR welcome IS NOT NULL
    OR NOT show_entrisa_link
    OR fallback IS NOT NULL
    OR fallback_phone IS NOT NULL
  );
