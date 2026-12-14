-- Which pack, and which version of it, a site's content started from (decision
-- 0072), and the site's own words for two visitor details fields.
--
-- A site's visitor types, questions and agreements are copied from an
-- industry pack at sign-up and are the site's own from then on. To offer a
-- later version of the pack, Setup compares the content the site was given
-- with the pack as it is now. That needs the content as it was given: the
-- pack files keep their latest version and no other.
--
-- One row each time pack content reaches a site: at sign-up, and each time an
-- owner or admin applies an update. The newest row is what the site's content
-- is compared with. Rows are added, never changed (CLAUDE.md rule 2): the
-- history of what was applied, and when, is part of the record.
--
-- pack_version, setup and content are null when they were not recorded: sites
-- set up before this migration. For those, the audit log's "pack.applied"
-- entry names the pack and its version; the content they were given, and
-- whether it was the lean or full setup, were never stored. The pack files'
-- history shows content changing without the version changing (the general
-- pack stayed at version 1 through three content changes), so neither can be
-- worked out from the version either. Such a site is "unknown": Setup offers
-- it no pack update, rather than guess which differences are the site's own
-- edits.
CREATE TABLE pack_baselines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  pack_id text NOT NULL CHECK (pack_id ~ '^[a-z][a-z0-9_]{0,39}$'),
  pack_version int CHECK (pack_version >= 1),
  setup text CHECK (setup IN ('lean', 'full')),
  content jsonb,
  reason text NOT NULL CHECK (reason IN ('sign_up', 'update', 'backfill')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Content is recorded with its version and setup, or not at all.
  CHECK ((content IS NULL) = (setup IS NULL) AND (content IS NULL OR pack_version IS NOT NULL)),
  -- A backfilled row never claims content it does not have.
  CHECK (reason <> 'backfill' OR content IS NULL),
  UNIQUE (org_id, id)
);
CREATE INDEX pack_baselines_org_time ON pack_baselines (org_id, created_at DESC);
SELECT app.enable_tenant_rls('pack_baselines');
SELECT app.make_append_only('pack_baselines');

-- Existing sites: the pack and version from their first "pack.applied" audit
-- entry, content unknown. A site with no such entry gets no row, and is
-- unknown too. The version is taken when it is a plain positive number, else
-- left empty.
ALTER TABLE audit_log NO FORCE ROW LEVEL SECURITY;
ALTER TABLE pack_baselines NO FORCE ROW LEVEL SECURITY;

INSERT INTO pack_baselines (org_id, pack_id, pack_version, reason, created_at)
SELECT DISTINCT ON (a.org_id)
       a.org_id,
       a.subject_id,
       CASE WHEN a.data ->> 'version' ~ '^[1-9][0-9]{0,8}$'
            THEN (a.data ->> 'version')::int END,
       'backfill',
       a.occurred_at
  FROM audit_log a
 WHERE a.action = 'pack.applied'
   AND a.subject_id ~ '^[a-z][a-z0-9_]{0,39}$'
 ORDER BY a.org_id, a.occurred_at, a.id;

ALTER TABLE pack_baselines FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;

-- The site's own words for the visitor's "Company" and "Who are you here to
-- see?" fields, by field: {"company": {"en": ..., "es": ...}}. Empty: the
-- app's wording. A setting, not evidence: a visit records what was typed,
-- never the label.
ALTER TABLE organizations
  ADD COLUMN field_labels jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(field_labels) = 'object');
