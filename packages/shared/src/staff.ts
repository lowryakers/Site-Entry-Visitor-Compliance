// Contracts for the site's own screens: who is on site, the visit log, one
// visit in full, and the QR codes the site has.
import { VisitVideoWatch } from './safety-video.ts';
import { z } from 'zod';
import { DocumentKind, Language, LocalizedText } from './content.ts';
import { FEATURE_REQUEST_MAX, FEATURE_REQUEST_PAGE_MAX } from './feature-request.ts';
import { UploadStatus } from './uploads.ts';

const instant = z.iso.datetime({ offset: true });

export const SignedOutMethod = z.enum(['self', 'host', 'replaced', 'auto']);
export type SignedOutMethod = z.infer<typeof SignedOutMethod>;

/**
 * A document a visit was asked for, and how it stood when the person came in:
 * on file and current, on file but expired, or not given.
 */
export const VisitDocument = z.object({
  kind: DocumentKind,
  /** How the visit stands now: a file staff added later counts (decision 0045). */
  status: z.enum(['current', 'expired', 'missing']),
  expiresOn: z.iso.date().nullable(),
  /** The file, for staff to open; null when none was given. */
  documentId: z.uuid().nullable(),
  /** Where the file shown came from: the visitor at sign-in, or staff afterwards. */
  source: z.enum(['sign_in', 'staff_later']),
  /** Who added it later, and when; null for a file given at sign-in or none. */
  addedByName: z.string().nullable(),
  addedAt: instant.nullable(),
  /** How it stood at sign-in, which a later file never changes. */
  atSignIn: z.enum(['current', 'expired', 'missing']),
  /** The expiry of the file given at sign-in, if one was. */
  atSignInExpiresOn: z.iso.date().nullable(),
  /**
   * The visitor had one but the site would not store it that day (its daily
   * upload limit): staff check it in person or add it later (decision 0048).
   */
  notStored: z.boolean(),
  /**
   * For a file sent to the bucket (decision 0058): received, still waiting to
   * be confirmed, or not received in time. Null when no file was sent.
   */
  upload: UploadStatus.nullable(),
  /**
   * The file was read (decision 0109): 'unchecked' until a person confirms
   * what was read, 'checked' after. Null when it was not read.
   */
  reading: z.enum(['unchecked', 'checked']).nullable().default(null),
});
export type VisitDocument = z.infer<typeof VisitDocument>;

export const VisitSummary = z.object({
  id: z.uuid(),
  visitorName: z.string(),
  company: z.string().nullable(),
  visitorTypeName: LocalizedText,
  locationName: z.string(),
  hostName: z.string().nullable(),
  signedInAt: instant,
  signedOutAt: instant.nullable(),
  signedOutMethod: SignedOutMethod.nullable(),
  /** The staff member who signed the visitor out, when one did. */
  signedOutBy: z.string().nullable(),
  documents: z.array(VisitDocument),
  /** The booked time, when the visit came from a booking (decision 0047). */
  bookingStartsAt: instant.nullable(),
  /**
   * The email telling the host this visitor arrived did not go through: the
   * provider refused it, and it is being retried or was given up on
   * (decision 0085). False when nobody was alerted.
   */
  hostAlertFailed: z.boolean(),
  /**
   * The site's safety video was not watched, and why (decision 0090): only
   * 'offline', a kiosk sign-in kept with no signal. Null otherwise.
   */
  videoNotWatched: z.enum(['offline']).nullable().default(null),
});
export type VisitSummary = z.infer<typeof VisitSummary>;
export const VisitSummaries = z.array(VisitSummary);

export const VisitLogQuery = z.strictObject({
  /** Visits signed in on or after this instant. */
  from: instant.optional(),
  /** Visits signed in before this instant. */
  to: instant.optional(),
  /**
   * Matches first name, last name, company, host or email, anywhere in the
   * text, ignoring case and accents: "lop" finds "López" (decision 0076).
   */
  q: z.string().trim().max(100).optional(),
  /**
   * A fixed view (decision 0076): visits with an expired or missing document,
   * or visits still open. "This week" is a `from`; refusals are their own list.
   */
  show: z.enum(['documents', 'on_site']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type VisitLogQuery = z.input<typeof VisitLogQuery>;

/** Refused sign-ins, searched like the log: by name or email (decision 0076). */
export const RefusalQuery = VisitLogQuery.omit({ show: true });
export type RefusalQuery = z.input<typeof RefusalQuery>;

/**
 * A sign-in that was stopped at the gate. Never a visit, and never why: no
 * question, answer or document is in it, so a screening refusal cannot be
 * told apart from any other (decisions 0021 and 0076).
 */
export const RefusedSignIn = z.strictObject({
  id: z.string(),
  visitorName: z.string(),
  visitorTypeName: LocalizedText,
  refusedAt: instant,
});
export type RefusedSignIn = z.infer<typeof RefusedSignIn>;
export const RefusedSignIns = z.array(RefusedSignIn);

export const VisitDetail = VisitSummary.extend({
  email: z.string().nullable(),
  phone: z.string().nullable(),
  language: Language,
  answers: z.array(
    z.object({
      key: z.string(),
      label: LocalizedText,
      answer: z.string().nullable(),
      /** For a choice: the option's wording as shown. Absent for visits recorded before this was kept. */
      answerLabel: LocalizedText.optional(),
      /**
       * A screening question: only the result is kept, never the answer, which
       * can be health information (decision 0021).
       */
      screening: z.literal('passed').optional(),
    }),
  ),
  signatures: z.array(
    z.object({
      agreementTitle: LocalizedText,
      revision: z.int(),
      language: Language,
      signedName: z.string(),
      method: z.enum(['drawn', 'typed']),
      drawing: z.string().nullable(),
      contentSha256: z.string(),
      signedAt: instant,
      /** Signed on the visitor's invite page, before they arrived (decision 0088). */
      beforeArrival: z.boolean().default(false),
    }),
  ),
  /**
   * Agreements this visit relied on an earlier signature for, instead of a new
   * one (decision 0035): the original signature, as it was made.
   */
  covered: z.array(
    z.object({
      agreementTitle: LocalizedText,
      revision: z.int(),
      language: Language,
      signedName: z.string(),
      contentSha256: z.string(),
      signedAt: instant,
      /** The visit the signature was made in. */
      signedInVisitId: z.uuid(),
    }),
  ),
  /** The site's safety video watch the visit was signed in with (decision 0089). */
  safetyVideo: VisitVideoWatch.nullable().default(null),
});
export type VisitDetail = z.infer<typeof VisitDetail>;

export const EntryPointInfo = z.object({
  id: z.uuid(),
  label: z.string(),
  /** A printed QR poster, or a tablet at the door that resets after every visitor. */
  kind: z.enum(['qr', 'kiosk']),
  locationName: z.string(),
  /** The QR code's link, or null for an entry point created before links were kept. */
  url: z.string().nullable(),
});
export const EntryPointInfos = z.array(EntryPointInfo);

export const BrandColor = z.string().regex(/^#[0-9A-F]{6}$/);
export const Branding = z.object({
  logoUrl: z.string().nullable(),
  /** The site's own color for its visitor check-in; null: Entrisa's default. */
  brandColor: BrandColor.nullable(),
  /** A short greeting on the first visitor screen; customer text, never HTML. */
  welcome: LocalizedText.nullable(),
  /** "Visitor sign-in by Entrisa" at the bottom of the visitor screens (decision 0055). On unless turned off. */
  showEntrisaLink: z.boolean(),
  /**
   * Said when the check-in page cannot load or send within 8 seconds (decision
   * 0072); null: the default sentence about the paper sheet. Customer text.
   */
  fallback: LocalizedText.nullable(),
  /** A number the visitor can call from that screen; null: no Call button. */
  fallbackPhone: z.string().nullable(),
});
/**
 * Saving branding. A field left out is left as it is; null resets it. The
 * server checks the color's contrast and the welcome line's plain text.
 */
export const BrandingUpdate = z.strictObject({
  brandColor: z.string().max(32).nullable().optional(),
  welcome: z
    .strictObject({ en: z.string().max(1000), es: z.string().max(1000).optional() })
    .nullable()
    .optional(),
  showEntrisaLink: z.boolean().optional(),
  fallback: z
    .strictObject({ en: z.string().max(1000), es: z.string().max(1000).optional() })
    .nullable()
    .optional(),
  fallbackPhone: z.string().max(100).nullable().optional(),
});
export type BrandingUpdate = z.input<typeof BrandingUpdate>;
export type Branding = z.infer<typeof Branding>;
export type EntryPointInfo = z.infer<typeof EntryPointInfo>;

/**
 * A date range of visits to export, as calendar days at the site: a visit is
 * in range when the day it began, in its location's time zone, falls between
 * `from` and `to` inclusive. A year at most, so one request stays bounded.
 */
export const ExportQuery = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    /** The language of the headings; each agreement is shown in the language it was signed in. */
    language: Language.default('en'),
  })
  .refine((q) => q.from <= q.to, { error: '`from` must not be after `to`', path: ['to'] })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 366 * 86_400_000, {
    error: 'At most a year at a time',
    path: ['to'],
  });
export type ExportQuery = z.input<typeof ExportQuery>;

/**
 * "Download everything now" (decision 0069): the site's whole kept history, as
 * the fewest ranges ExportQuery accepts, newest first. Each is downloaded
 * through the same two export routes. Empty when there is nothing to download.
 */
export const ExportHistory = z.object({
  ranges: z.array(z.object({ from: z.iso.date(), to: z.iso.date() })),
});
export type ExportHistory = z.infer<typeof ExportHistory>;

// ── Evacuation roll call (decision 0018) ─────────────────────────────────────

export const RollCallPerson = z.object({
  visitId: z.uuid(),
  visitorName: z.string(),
  company: z.string().nullable(),
  visitorTypeName: LocalizedText,
  accountedAt: instant.nullable(),
  /** The staff member who marked them. */
  accountedBy: z.string().nullable(),
});
export type RollCallPerson = z.infer<typeof RollCallPerson>;

export const RollCall = z.object({
  id: z.uuid(),
  startedAt: instant,
  startedBy: z.string(),
  finishedAt: instant.nullable(),
  finishedBy: z.string().nullable(),
  /** Everyone on site when it started, in name order. */
  people: z.array(RollCallPerson),
});
export type RollCall = z.infer<typeof RollCall>;

export const RollCallSummary = z.object({
  id: z.uuid(),
  startedAt: instant,
  startedBy: z.string(),
  finishedAt: instant.nullable(),
  total: z.int(),
  accounted: z.int(),
});
export const RollCallSummaries = z.array(RollCallSummary);
export type RollCallSummary = z.infer<typeof RollCallSummary>;

/**
 * Starting a roll call (decision 0071). The phone makes the id, so a start sent
 * twice (a lost answer, a phone back from no signal) is one roll call. A start
 * time is sent only by a phone that started it with no signal; otherwise the
 * server's clock is the start.
 */
export const RollCallStart = z
  .strictObject({ id: z.uuid().optional(), startedAt: instant.optional() })
  .refine((s) => !s.startedAt || s.id, {
    error: 'A start time comes with the id the phone made',
    path: ['id'],
  });
export type RollCallStart = z.infer<typeof RollCallStart>;

/** Marking someone accounted for, or undoing a mistaken tap. */
export const RollCallMark = z.strictObject({ visitId: z.uuid(), accounted: z.boolean() });
export type RollCallMark = z.infer<typeof RollCallMark>;

/** What the visitor-entry procedure text is filled from (decision 0031): names and settings only. */
export const ProcedureInfo = z.object({
  organizationName: z.string(),
  locationName: z.string(),
  today: z.string(),
  visitorTypes: z.array(
    z.object({
      name: z.string(),
      agreementTitles: z.array(z.string()),
      questionCount: z.int(),
      screeningCount: z.int(),
      asksInsurance: z.boolean(),
    }),
  ),
  hostCount: z.int(),
  retentionYears: z.int(),
  expiredDocuments: z.enum(['warn', 'block']),
  autoSignOutHours: z.int(),
  hasTablet: z.boolean(),
  agreementCount: z.int(),
  agreementsWithSpanish: z.int(),
});
export type ProcedureInfo = z.infer<typeof ProcedureInfo>;

// ── Records from a site's previous system (decision 0060) ───────────────────

/** The largest previous-system file a site can upload: 25 MB. */
export const PREVIOUS_RECORD_MAX_BYTES = 25 * 1024 * 1024;

/**
 * Uploading a previous-system file: the file is the raw request body
 * (application/octet-stream); its name and the dates it covers come here.
 * The dates are optional, both or neither.
 */
export const PreviousRecordUpload = z
  .strictObject({
    filename: z.string().trim().min(1).max(255),
    coveredFrom: z.iso.date().optional(),
    coveredTo: z.iso.date().optional(),
    /**
     * Made by the browser once per file and sent again with Try again
     * (decision 0125): a resend is answered with the record already stored.
     */
    clientId: z.uuid().optional(),
  })
  .refine((q) => (q.coveredFrom === undefined) === (q.coveredTo === undefined), {
    error: 'Give both dates or neither',
    path: ['coveredTo'],
  })
  .refine((q) => !q.coveredFrom || !q.coveredTo || q.coveredFrom <= q.coveredTo, {
    error: '`coveredFrom` must not be after `coveredTo`',
    path: ['coveredTo'],
  });
export type PreviousRecordUpload = z.input<typeof PreviousRecordUpload>;

export const PreviousRecord = z.object({
  id: z.uuid(),
  filename: z.string(),
  contentType: z.enum(['text/csv', 'application/pdf']),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  uploadedBy: z.string(),
  uploadedAt: instant,
  coveredFrom: z.iso.date().nullable(),
  coveredTo: z.iso.date().nullable(),
});
export type PreviousRecord = z.infer<typeof PreviousRecord>;

export const PreviousRecords = z.array(PreviousRecord);
export type PreviousRecords = z.infer<typeof PreviousRecords>;

/**
 * "Request a feature" (decision 0101). The text is checked by the route, so a
 * request that is empty or too long gets a plain message, not a schema error;
 * this bound only keeps a runaway body out.
 */
export const FeatureRequest = z.strictObject({
  text: z.string().max(FEATURE_REQUEST_MAX * 4),
  page: z.string().max(FEATURE_REQUEST_PAGE_MAX),
});
export type FeatureRequest = z.infer<typeof FeatureRequest>;
export const FeatureRequestSent = z.object({ sent: z.literal(true) });
export type FeatureRequestSent = z.infer<typeof FeatureRequestSent>;
