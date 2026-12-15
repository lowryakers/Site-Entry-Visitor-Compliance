// Auditor links and the records seal (decision 0082). An owner or admin shares
// one date range of the site's records with an auditor, for a limited time; the
// auditor reads, searches and checks them, and can change nothing.
import { z } from 'zod';
import { LocalizedText } from './content.ts';

const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

// The numbers (AUDITOR_LINK_DAYS, AUDITOR_LINK_MAX_DAYS) are in rules.ts,
// which the web app may import values from.

/** A link to make: the records' range (as an export takes it) and its last day. */
export const AuditorLinkRequest = z
  .strictObject({
    from: day,
    to: day,
    /** The link works through the end of this day, at the site. */
    until: day,
  })
  .refine((q) => q.from <= q.to, { error: '`from` must not be after `to`', path: ['to'] })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 366 * 86_400_000, {
    error: 'At most a year at a time',
    path: ['to'],
  });
export type AuditorLinkRequest = z.input<typeof AuditorLinkRequest>;

export const AuditorLink = z.object({
  id: z.uuid(),
  from: day,
  to: day,
  expiresAt: instant,
  createdBy: z.string(),
  createdAt: instant,
  /** How many times the auditor has opened it (each opening is in the audit log). */
  opened: z.number().int(),
});
export type AuditorLink = z.infer<typeof AuditorLink>;

/** The site's links still working, newest first. */
export const AuditorLinks = z.object({ links: z.array(AuditorLink) });
export type AuditorLinks = z.infer<typeof AuditorLinks>;

/** A new link: its address is shown this once; only its hash is kept. */
export const AuditorLinkCreated = z.object({ link: AuditorLink, url: z.url() });
export type AuditorLinkCreated = z.infer<typeof AuditorLinkCreated>;

/** One night's seal: a SHA-256 over that day's evidence, chained to the day before. */
export const RecordSeal = z.object({ day, hash: sha256 });
export type RecordSeal = z.infer<typeof RecordSeal>;

/** What the auditor's page opens with. */
export const AuditorView = z.object({
  organizationName: z.string(),
  from: day,
  to: day,
  expiresAt: instant,
  /** The site's zone, for times on the page. */
  timezone: z.string(),
  /** The newest seal, or null before the first night. */
  seal: RecordSeal.nullable(),
});
export type AuditorView = z.infer<typeof AuditorView>;

export const AuditorSearchQuery = z.strictObject({ q: z.string().max(100).default('') });

/** One visit as the search lists it: never a screening answer (decision 0021). */
export const AuditorVisit = z.object({
  id: z.uuid(),
  visitorName: z.string(),
  company: z.string().nullable(),
  visitorTypeName: LocalizedText,
  locationName: z.string(),
  signedInAt: instant,
  signedOutAt: instant.nullable(),
  signatures: z.number().int(),
});
export type AuditorVisit = z.infer<typeof AuditorVisit>;

/** At most this many visits a search; a narrower search finds the rest. */
export const AUDITOR_SEARCH_LIMIT = 50;
export const AuditorVisits = z.object({ visits: z.array(AuditorVisit), more: z.boolean() });
export type AuditorVisits = z.infer<typeof AuditorVisits>;

/** "Check this record": every wording against its fingerprint, every sealed day against its seal. */
export const AuditorCheck = z.object({
  wordings: z.array(
    z.object({
      title: z.string(),
      revision: z.number().int(),
      language: z.enum(['en', 'es']),
      fingerprint: sha256,
      signatures: z.number().int(),
      matches: z.boolean(),
    }),
  ),
  seals: z.object({
    /** Days in the range with a seal, each recomputed from today's records. */
    checked: z.number().int(),
    /** Days whose records or chain no longer match their seal. */
    broken: z.array(day),
    /** Days in the range not sealed yet (today, or before the site's first seal). */
    unsealed: z.number().int(),
    /** Sealed days before the site's record period: their records may have been removed by design. */
    pastPeriod: z.number().int(),
  }),
  /** Every wording matches and no sealed day is broken. */
  ok: z.boolean(),
});
export type AuditorCheck = z.infer<typeof AuditorCheck>;
