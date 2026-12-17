-- Adding a location after sign-up (decision 0093). The browser sends a key
-- with "Add location"; a double tap or a retry with the same key finds the
-- location the first one made instead of adding a second one (and raising
-- the plan twice). NULL for the location made at sign-up and for any made
-- before this.
--
-- Forward only. To undo it, a later migration would drop the index and the
-- column.

ALTER TABLE locations ADD COLUMN add_key uuid;

CREATE UNIQUE INDEX locations_add_key ON locations (org_id, add_key) WHERE add_key IS NOT NULL;
