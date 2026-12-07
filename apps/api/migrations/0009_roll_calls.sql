-- Evacuation roll call (decision 0018). Starting one takes a snapshot of who
-- is on site; staff mark each person accounted for, from one phone or several;
-- finishing it keeps the record, which is also a drill record for audits.
CREATE TABLE roll_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  started_at timestamptz NOT NULL DEFAULT now(),
  started_by uuid NOT NULL,
  finished_at timestamptz,
  finished_by uuid,
  UNIQUE (org_id, id),
  CHECK ((finished_at IS NULL) = (finished_by IS NULL)),
  CHECK (finished_at IS NULL OR finished_at >= started_at),
  FOREIGN KEY (org_id, started_by) REFERENCES users (org_id, id),
  FOREIGN KEY (org_id, finished_by) REFERENCES users (org_id, id)
);
-- One roll call at a time per site, so a second phone joins it instead of starting another.
CREATE UNIQUE INDEX roll_calls_one_open ON roll_calls (org_id) WHERE finished_at IS NULL;
SELECT app.enable_tenant_rls('roll_calls');

-- Who was on site when it started: the list it is called against.
CREATE TABLE roll_call_people (
  org_id uuid NOT NULL REFERENCES organizations (id),
  roll_call_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  -- Null until someone marks them accounted for. A mistaken tap can be undone
  -- while the roll call is open.
  accounted_at timestamptz,
  accounted_by uuid,
  PRIMARY KEY (roll_call_id, visit_id),
  CHECK ((accounted_at IS NULL) = (accounted_by IS NULL)),
  FOREIGN KEY (org_id, roll_call_id) REFERENCES roll_calls (org_id, id),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id),
  FOREIGN KEY (org_id, accounted_by) REFERENCES users (org_id, id)
);
SELECT app.enable_tenant_rls('roll_call_people');
