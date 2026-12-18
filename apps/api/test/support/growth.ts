// Clinker's own lead data, outside `public` (decision 0023). Not a customer's,
// so not a tenant table. The invariants check the database against this list
// in both directions, so a table cannot be added or dropped without review.
export const GROWTH_TABLES = [
  'growth.lead_events',
  'growth.leads',
  'growth.site_link_clicks',
  'growth.suppressions',
  'growth.touches',
] as const;

/** The lead tables that are an append-only record. */
export const GROWTH_APPEND_ONLY = ['growth.lead_events'] as const;

/** Counts only ever added to and read, never deleted (decision 0097). */
export const GROWTH_COUNTERS = ['growth.site_link_clicks'] as const;
