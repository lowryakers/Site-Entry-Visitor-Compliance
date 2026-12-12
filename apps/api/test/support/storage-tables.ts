// The bucket's bookkeeping, outside `public` (decision 0058): the objects to
// delete, the backfill's place, the nights the orphan sweep ran. Nobody's
// customer data, so not tenant tables. The invariants check the database
// against this list in both directions.
export const STORAGE_TABLES = [
  'storage.backfill_state',
  'storage.deletions',
  'storage.sweeps',
] as const;

/** What the API's role may do on each: no DELETE anywhere, no TRUNCATE. */
export const STORAGE_PRIVILEGES: Record<(typeof STORAGE_TABLES)[number], readonly string[]> = {
  'storage.backfill_state': ['INSERT', 'SELECT', 'UPDATE'],
  'storage.deletions': ['INSERT', 'SELECT', 'UPDATE'],
  'storage.sweeps': ['INSERT', 'SELECT', 'UPDATE'],
};
