// Reading a contractor's certificate of insurance (decision 0109): what was
// read off the file, for a person to check, and the details a person
// confirmed. Nothing read is ever used until a person confirms it, and the
// document's own expiration date is always the one the person gave.
import { z } from 'zod';
import { DOCUMENT_MAX_BYTES } from './entry.ts';

const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();

/** How well a field could be read. Anything but 'clear' comes with no value. */
export const Legibility = z.enum(['clear', 'unclear', 'missing']);
export type Legibility = z.infer<typeof Legibility>;

/** A text field as read: a value only when it was read clearly. */
export const ReadText = z.object({
  value: z.string().min(1).max(200).nullable(),
  legibility: Legibility,
});
export type ReadText = z.infer<typeof ReadText>;

/** A date as read: YYYY-MM-DD only when it could be read one way alone. */
export const ReadDate = z.object({ value: day.nullable(), legibility: Legibility });
export type ReadDate = z.infer<typeof ReadDate>;

export const ReadCoverage = z.object({
  /** For example general liability, auto, workers' compensation, umbrella. */
  type: ReadText,
  policyNumber: ReadText,
  effectiveOn: ReadDate,
  expiresOn: ReadDate,
});
export type ReadCoverage = z.infer<typeof ReadCoverage>;

/** The most coverages kept from one certificate. */
export const READ_COVERAGES_MAX = 8;

/** Everything read off one certificate. */
export const CertificateRead = z.object({
  insured: ReadText,
  insurer: ReadText,
  coverages: z.array(ReadCoverage).max(READ_COVERAGES_MAX),
});
export type CertificateRead = z.infer<typeof CertificateRead>;

/** The person who uploads the file asks for it to be read while they fill in the date. */
export const CertificateReadingRequest = z.strictObject({
  /** The file exactly as it is sent with the upload, base64-encoded. */
  data: z
    .string()
    .max(Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export type CertificateReadingRequest = z.infer<typeof CertificateReadingRequest>;

export const CertificateReading = z.object({
  id: z.uuid(),
  read: CertificateRead,
  /**
   * The expiration date to fill in: the earliest coverage's, only when every
   * coverage's was read clearly. Null: the person types it, as without reading.
   */
  expiresOn: day.nullable(),
});
export type CertificateReading = z.infer<typeof CertificateReading>;

/** null: nothing to show, exactly as if reading were off (never says why). */
export const CertificateReadingResponse = z.object({ reading: CertificateReading.nullable() });
export type CertificateReadingResponse = z.infer<typeof CertificateReadingResponse>;

const text = z.string().trim().max(200);
const optionalDay = z.union([day, z.literal('')]);

/** What a person confirms: each field as read, corrected, or left blank. */
export const CertificateDetailsInput = z.strictObject({
  insured: text,
  insurer: text,
  /** One per coverage read, in the same order. */
  coverages: z
    .array(
      z.strictObject({
        type: text,
        policyNumber: text,
        effectiveOn: optionalDay,
        expiresOn: optionalDay,
      }),
    )
    .max(READ_COVERAGES_MAX),
  /**
   * The person who uploads it: the expiration date they gave with the file.
   * Staff checking it later leave it out: the document's own date stays.
   */
  expiresOn: day.optional(),
});
export type CertificateDetailsInput = z.infer<typeof CertificateDetailsInput>;

/** A confirmed value, and whether it was kept as read, corrected, or filled in where nothing was read. */
export const ConfirmedValue = z.object({
  value: z.string().nullable(),
  as: z.enum(['read', 'corrected', 'filled_in']),
});
export type ConfirmedValue = z.infer<typeof ConfirmedValue>;

export const ConfirmedDetails = z.object({
  insured: ConfirmedValue,
  insurer: ConfirmedValue,
  coverages: z.array(
    z.object({
      type: ConfirmedValue,
      policyNumber: ConfirmedValue,
      effectiveOn: ConfirmedValue,
      expiresOn: ConfirmedValue,
    }),
  ),
  expiresOn: ConfirmedValue.nullable(),
});
export type ConfirmedDetails = z.infer<typeof ConfirmedDetails>;

/** A certificate's reading, as staff see it from the visit. */
export const CertificateReview = z.object({
  documentId: z.uuid(),
  readingId: z.uuid(),
  /** The document's own expiration date: what the visit goes by. */
  expiresOn: day,
  /** Whether the file is a photo (shown beside the fields) or a PDF (opened in its own tab). */
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  read: CertificateRead,
  readAt: instant,
  /** The latest confirmation, or null: "Read by AI, not checked yet". */
  confirmed: z
    .object({
      by: z.enum(['uploader', 'staff']),
      /** The staff member's name; null for the person who uploaded it. */
      name: z.string().nullable(),
      at: instant,
      details: ConfirmedDetails,
    })
    .nullable(),
});
export type CertificateReview = z.infer<typeof CertificateReview>;

export const CertificateDetailsSaved = z.object({ saved: z.literal(true) });
export type CertificateDetailsSaved = z.infer<typeof CertificateDetailsSaved>;

/**
 * The expiration date a reading may fill in: the earliest coverage's, and only
 * when there is at least one coverage and every coverage's date was read
 * clearly. Otherwise null, and the person types it.
 */
export function readExpiry(read: CertificateRead): string | null {
  if (read.coverages.length === 0) return null;
  let earliest: string | null = null;
  for (const c of read.coverages) {
    if (c.expiresOn.legibility !== 'clear' || !c.expiresOn.value) return null;
    if (earliest === null || c.expiresOn.value < earliest) earliest = c.expiresOn.value;
  }
  return earliest;
}
