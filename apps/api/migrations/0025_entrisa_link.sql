-- "Visitor sign-in by Entrisa" at the bottom of a site's visitor screens
-- (decision 0055): on by default, and an owner or admin can turn it off in
-- Setup -> Site look. Kept with the site's other look settings.
--
-- No row still means "every default", so the link is on for every site that
-- never saved a look. A row whose every setting is back at its default is not
-- kept (saveBranding deletes it), and the check now allows a row that only
-- turns the link off.
--
-- Numbered 0025: 0023 and 0024 are reserved for the document storage PR.
ALTER TABLE org_branding ADD COLUMN show_entrisa_link boolean NOT NULL DEFAULT true;

ALTER TABLE org_branding DROP CONSTRAINT org_branding_check;
ALTER TABLE org_branding ADD CONSTRAINT org_branding_check
  CHECK (brand_color IS NOT NULL OR welcome IS NOT NULL OR NOT show_entrisa_link);
