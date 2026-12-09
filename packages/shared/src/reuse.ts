// How long one signature of an agreement covers a returning visitor's later
// visits (decision 0035). Plain values, so the web app can import them
// without zod: '@app/shared/reuse'.

/** Every visit (the default), once until the wording changes, or every N months. */
export const AGREEMENT_REUSE = ['every_visit', 'until_changed', 'months'] as const;
export type AgreementReuse = (typeof AGREEMENT_REUSE)[number];

/**
 * The longest a signature ever covers, whatever the rule: 'until_changed' too.
 * It bounds how long reuse keeps a signing visit past the site's retention.
 */
export const REUSE_MAX_MONTHS = 24;

/** The number of months offered first for "every N months". */
export const REUSE_DEFAULT_MONTHS = 12;

/** The months a rule covers for: null when nothing is reused. */
export function reuseMonths(rule: AgreementReuse, months: number | null): number | null {
  if (rule === 'every_visit') return null;
  if (rule === 'until_changed') return REUSE_MAX_MONTHS;
  return months === null ? null : Math.min(Math.max(months, 1), REUSE_MAX_MONTHS);
}
