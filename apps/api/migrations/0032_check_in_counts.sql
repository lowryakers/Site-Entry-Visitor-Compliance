-- Our own check-in record (decision 0069): per site, per day (UTC), how many
-- check-ins were started, how many finished and how many answers to a
-- visitor's phone were a server error. Counts and nothing else: no names, no answers, no
-- visit ids. The API adds to a row in memory and writes the sum about once a
-- minute (one upsert per site per day), so nothing here is on a check-in's own
-- path. The demo site (decision 0049) is never counted.
--
-- A count is not evidence: a row is added to, so it is an ordinary tenant
-- table, deleted with its organization like every other.
CREATE TABLE check_in_counts (
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  day date NOT NULL,
  started int NOT NULL DEFAULT 0 CHECK (started >= 0),
  finished int NOT NULL DEFAULT 0 CHECK (finished >= 0),
  errors int NOT NULL DEFAULT 0 CHECK (errors >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, location_id, day),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id)
);
SELECT app.enable_tenant_rls('check_in_counts');

-- The public page (/record) reads this and nothing else: the sum over every
-- site for the 30 days ending p_through, and how many sites had a check-in
-- in them (for the page's own minimum, never shown). No row, no site and no
-- single day comes back. The demo site is left out.
CREATE FUNCTION app.check_in_record(p_through date)
  RETURNS TABLE (started bigint, finished bigint, errors bigint, sites int)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT coalesce(sum(c.started), 0)::bigint,
           coalesce(sum(c.finished), 0)::bigint,
           coalesce(sum(c.errors), 0)::bigint,
           (count(DISTINCT c.location_id) FILTER (WHERE c.started > 0))::int
      FROM public.check_in_counts c
      JOIN public.organizations o ON o.id = c.org_id
     WHERE NOT o.is_demo
       AND c.day BETWEEN p_through - 29 AND p_through
  $$;

REVOKE EXECUTE ON FUNCTION app.check_in_record(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_in_record(date) TO app_runtime;
ALTER FUNCTION app.check_in_record(date) OWNER TO app_resolver;
