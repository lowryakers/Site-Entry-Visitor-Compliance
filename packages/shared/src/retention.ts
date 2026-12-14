// Why an owner is cancelling (decision 0038). Plain values with no validation
// library, so the web app can list the reasons; the request schema is
// CancelRequest in billing.ts.

/** In the order the cancel page lists them. */
export const RETENTION_REASONS = [
  'too_expensive',
  'not_using',
  'temporary',
  'missing_feature',
  'switching',
  'other',
] as const;
export type RetentionReason = (typeof RETENTION_REASONS)[number];

/** The reasons that ask "what's missing" and keep the owner's words. */
export const REASONS_WITH_NOTE: readonly RetentionReason[] = [
  'missing_feature',
  'switching',
  'other',
];

export const NOTE_MAX = 1000;

/**
 * Days a site whose plan has ended can still sign in and download its records,
 * before every row is deleted (decision 0021). The cancel page shows the date.
 */
export const EXPORT_WINDOW_DAYS = 30;
