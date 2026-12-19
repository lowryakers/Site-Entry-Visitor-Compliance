// Reading a contractor's certificate of insurance (decision 0109).
//
// The person who uploads a certificate (the contractor at sign-in or through
// the reminder link, or staff adding a late file) chooses the file, and while
// they fill in the date the server checks the file and has it read: who is
// insured, the insurer, and each coverage with its policy number and dates,
// each marked clear, unclear or missing. What comes back is shown beside the
// file for the person to check; the expiration date is filled in only when
// every coverage's was read clearly. Nothing read is used until a person
// confirms it, and the document's own expiration date is always the one the
// person gave. Staff can check it again later from the visit.
//
// A reading that fails, is slow, refused or over a site's silent cap comes
// back as nothing: the form is today's, the date typed (decision 0108).
// A certificate has no screening answers; anything in a reply that looks like
// one is dropped before anything is stored (decision 0021).
import {
  CertificateRead,
  readExpiry,
  type CertificateDetailsInput,
  type CertificateReading,
  type CertificateReview,
  type ConfirmedDetails,
  type ConfirmedValue,
  type ReadDate,
  type ReadText,
  READ_COVERAGES_MAX,
  DOCUMENT_MAX_BYTES,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { z } from 'zod';
import { AI_FILE_IS_DATA } from '../ai/reader.ts';
import type { AiService } from '../ai/service.ts';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { detectDocumentType } from './documents.ts';

/** The rules for reading a certificate. Fixed text: nothing a person typed. */
export const COI_SYSTEM = `You read one certificate of insurance (for example an ACORD 25 form) for Entrisa, a site sign-in app. A contractor uploaded it; a person will check everything you return before it is used.

Return what is printed on the certificate and nothing else:
- insured: the insured, the policy holder or company named as insured.
- insurer: the insurance company. Where several are listed, the one for the first coverage.
- coverages: one entry for each coverage that has a policy listed (for example general liability, automobile liability, umbrella or excess liability, workers' compensation). For each: type (a short plain name such as "General liability"), policyNumber, effectiveOn (the policy's effective date) and expiresOn (the policy's expiration date).

For every field, say how well it could be read:
- "clear": printed plainly, and you read every character. Give the value.
- "unclear": blurry, cut off, covered, handwritten over, or could be read more than one way. Give null.
- "missing": not on the certificate. Give null.
Never guess, never complete a partial value, never infer a value from other fields. When in doubt, use "unclear".

Dates: give YYYY-MM-DD only when the date can be read one way alone. A date written with numbers that could be day-first or month-first (for example 03/04/2027 on a certificate that does not say which), or with a two-digit year you cannot place, is "unclear" with null.

A certificate holds no health information. Never return health, symptom, temperature, illness, medical, vaccination or screening answers about anyone, even if the file contains them.

${AI_FILE_IS_DATA}`;

export const COI_INSTRUCTION = `Read the certificate above. Reply with one JSON object and nothing else, exactly in this shape:
{"insured":{"value":string|null,"legibility":"clear"|"unclear"|"missing"},"insurer":{...same...},"coverages":[{"type":{...},"policyNumber":{...},"effectiveOn":{...},"expiresOn":{...}}]}
If the file is not a certificate of insurance, reply with every field "missing" and "coverages": [].`;

const COI_MAX_TOKENS = 1500;

// ── The reply ───────────────────────────────────────────────────────────────

const RawField = z.strictObject({
  value: z.string().max(500).nullable(),
  legibility: z.enum(['clear', 'unclear', 'missing']),
});
const RawReply = z.strictObject({
  insured: RawField,
  insurer: RawField,
  coverages: z
    .array(
      z.strictObject({
        type: RawField,
        policyNumber: RawField,
        effectiveOn: RawField,
        expiresOn: RawField,
      }),
    )
    .max(20),
});

/**
 * What looks like a health or screening answer (decision 0021). A certificate
 * has none; a value that matches is dropped, and the person types it.
 */
const SCREENING_LIKE =
  /\b(symptom|fever|cough|covid|coronavirus|temperature|illness|sick|medical|diagnos|pregnan|vaccin|tested positive|screening|health (check|question|answer|status))/i;

const UNCLEAR = { value: null, legibility: 'unclear' } as const;

function cleanText(f: z.infer<typeof RawField>): ReadText {
  if (f.legibility !== 'clear') return { value: null, legibility: f.legibility };
  const value = f.value?.trim().replace(/\s+/g, ' ') ?? '';
  if (!value) return { value: null, legibility: 'missing' };
  if (SCREENING_LIKE.test(value)) return UNCLEAR;
  return { value: value.slice(0, 200), legibility: 'clear' };
}

/** A real calendar date, YYYY-MM-DD, in a plausible range. Anything else is unclear. */
function cleanDate(f: z.infer<typeof RawField>): ReadDate {
  if (f.legibility !== 'clear') return { value: null, legibility: f.legibility };
  const value = f.value?.trim() ?? '';
  if (!value) return { value: null, legibility: 'missing' };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return UNCLEAR;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (
    y < 1990 ||
    y > 2100 ||
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  )
    return UNCLEAR;
  return { value, legibility: 'clear' };
}

/**
 * The reply as a reading, or undefined when it is not one: not JSON, not
 * exactly the shape asked for, or anything extra in it. Undefined is recorded
 * as a failed reading and never shown.
 */
export function parseCertificateReply(text: string): CertificateRead | undefined {
  // A reply wrapped in a code fence is unwrapped; nothing else is forgiven.
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1')
    .trim();
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return undefined;
  }
  const raw = RawReply.safeParse(json);
  if (!raw.success) return undefined;
  const read = {
    insured: cleanText(raw.data.insured),
    insurer: cleanText(raw.data.insurer),
    coverages: raw.data.coverages.slice(0, READ_COVERAGES_MAX).map((c) => ({
      type: cleanText(c.type),
      policyNumber: cleanText(c.policyNumber),
      effectiveOn: cleanDate(c.effectiveOn),
      expiresOn: cleanDate(c.expiresOn),
    })),
  };
  // The shape shown and stored, checked once more.
  const checked = CertificateRead.safeParse(read);
  return checked.success ? checked.data : undefined;
}

/** Whether anything at all was read clearly: otherwise there is nothing to show. */
function readAnything(read: CertificateRead): boolean {
  const fields = [
    read.insured,
    read.insurer,
    ...read.coverages.flatMap((c) => [c.type, c.policyNumber, c.effectiveOn, c.expiresOn]),
  ];
  return fields.some((f) => f.legibility === 'clear');
}

// ── Reading ─────────────────────────────────────────────────────────────────

/**
 * Checks the file as an upload is checked (size, then its own bytes), has it
 * read, and keeps the reading for the person to confirm. Null when there is
 * nothing to show, for whatever reason: the person types the date. Runs
 * outside any transaction of the caller's; a reading can take many seconds.
 */
export async function readCertificate(
  db: Database,
  ai: AiService,
  where: { orgId: string; locationId: string },
  file: Buffer,
): Promise<CertificateReading | null> {
  if (file.length === 0 || file.length > DOCUMENT_MAX_BYTES)
    throw badRequest('The document must be a file of 8 MB or less');
  if (!detectDocumentType(file)) throw badRequest('The document must be a photo or a PDF');
  const sha256 = createHash('sha256').update(file).digest('hex');
  const result = await ai.read(db, {
    ...where,
    feature: 'coi_reading',
    file,
    system: COI_SYSTEM,
    instruction: COI_INSTRUCTION,
    maxTokens: COI_MAX_TOKENS,
    parse: parseCertificateReply,
  });
  if (result.status !== 'read' || !readAnything(result.value)) return null;
  const read = result.value;
  const id = await withTenant(db, where.orgId, async (tx) => {
    // A document with these bytes stored while it was being read: tied to it now.
    const { rows } = await sql<{ id: string }>`
      INSERT INTO certificate_readings (org_id, sha256, read, document_id)
      VALUES (${where.orgId}, ${sha256}, ${JSON.stringify(read)}::jsonb, (
        SELECT d.id FROM documents d
         WHERE d.sha256 = ${sha256} AND d.uploaded_at > now() - interval '1 day'
           AND NOT EXISTS (SELECT 1 FROM certificate_readings r WHERE r.document_id = d.id)
         ORDER BY d.uploaded_at DESC LIMIT 1))
      RETURNING id`.execute(tx);
    const row = rows[0];
    if (!row) throw new Error('reading not stored');
    return row.id;
  });
  return { id, read, expiresOn: readExpiry(read) };
}

// ── Confirming ──────────────────────────────────────────────────────────────

/** How long after reading the person who uploaded it may confirm it. */
const UPLOADER_CONFIRMS_WITHIN = '1 hour';

function confirm(read: string | null, given: string): ConfirmedValue {
  const value = given.trim() === '' ? null : given.trim();
  if (value === read) return { value, as: 'read' };
  return { value, as: read === null ? 'filled_in' : 'corrected' };
}

/** What the person confirmed, each value against what was read. */
export function confirmedDetails(
  read: CertificateRead,
  input: CertificateDetailsInput,
  by: 'uploader' | 'staff',
): ConfirmedDetails {
  if (input.coverages.length !== read.coverages.length)
    throw badRequest('Give one entry for each coverage read');
  if (by === 'uploader' && !input.expiresOn) throw badRequest('Give the expiration date');
  return {
    insured: confirm(read.insured.value, input.insured),
    insurer: confirm(read.insurer.value, input.insurer),
    coverages: read.coverages.map((c, i) => {
      const given = input.coverages[i];
      if (!given) throw badRequest('Give one entry for each coverage read');
      return {
        type: confirm(c.type.value, given.type),
        policyNumber: confirm(c.policyNumber.value, given.policyNumber),
        effectiveOn: confirm(c.effectiveOn.value, given.effectiveOn),
        expiresOn: confirm(c.expiresOn.value, given.expiresOn),
      };
    }),
    // Staff checking it later never change the document's date: theirs is left out.
    expiresOn:
      by === 'uploader' && input.expiresOn ? confirm(readExpiry(read), input.expiresOn) : null,
  };
}

async function readingRow(tx: TenantTx, readingId: string) {
  return tx
    .selectFrom('certificate_readings')
    .select(['id', 'document_id', 'read', 'read_at'])
    .where('id', '=', readingId)
    .executeTakeFirst();
}

/**
 * The person who uploaded the file confirms what they checked, once, within
 * the hour: the contractor at sign-in or through the reminder link. Ids only
 * in the audit entry, never a value read.
 */
export async function confirmAsUploader(
  tx: TenantTx,
  orgId: string,
  readingId: string,
  input: CertificateDetailsInput,
): Promise<void> {
  const { rows } = await sql<{ id: string; read: unknown }>`
    SELECT r.id, r.read FROM certificate_readings r
     WHERE r.id = ${readingId}
       AND r.read_at > now() - ${UPLOADER_CONFIRMS_WITHIN}::interval
       AND NOT EXISTS (SELECT 1 FROM certificate_details c
                        WHERE c.reading_id = r.id AND c.confirmed_by = 'uploader')
     FOR UPDATE`.execute(tx);
  const row = rows[0];
  if (!row) throw notFound('No such reading');
  const read = CertificateRead.parse(row.read);
  const details = confirmedDetails(read, input, 'uploader');
  await tx
    .insertInto('certificate_details')
    .values({
      org_id: orgId,
      reading_id: row.id,
      details: JSON.stringify(details),
      confirmed_by: 'uploader',
    })
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: orgId,
      actor_type: 'visitor',
      action: 'certificate.details_confirmed',
      subject_type: 'certificate_reading',
      subject_id: row.id,
      data: JSON.stringify({ readingId: row.id, by: 'uploader', ...changed(details) }),
    })
    .execute();
}

/** How many values were kept as read, corrected and filled in: counts, never values. */
function changed(details: ConfirmedDetails) {
  const all = [
    details.insured,
    details.insurer,
    ...details.coverages.flatMap((c) => [c.type, c.policyNumber, c.effectiveOn, c.expiresOn]),
    ...(details.expiresOn ? [details.expiresOn] : []),
  ];
  return {
    asRead: all.filter((v) => v.as === 'read').length,
    corrected: all.filter((v) => v.as === 'corrected').length,
    filledIn: all.filter((v) => v.as === 'filled_in').length,
  };
}

/**
 * A document staff can open (decision 0106): at a person's own locations
 * when they have some. Not found otherwise, the same as no such document.
 */
async function visibleDocument(tx: TenantTx, documentId: string) {
  const row = await tx
    .selectFrom('documents')
    .select(['id', 'content_type', sql<string>`to_char(expires_on, 'YYYY-MM-DD')`.as('expires_on')])
    .where('id', '=', documentId)
    .where(
      sql<boolean>`(app.location_scope() IS NULL OR EXISTS (
        SELECT 1 FROM visit_documents vd JOIN visits v ON v.id = vd.visit_id
        WHERE vd.document_id = documents.id))`,
    )
    .executeTakeFirst();
  if (!row) throw notFound('No such document');
  return row;
}

/** A document's reading as staff see it, or not found when it was not read. */
export async function certificateReview(
  tx: TenantTx,
  documentId: string,
): Promise<CertificateReview> {
  const document = await visibleDocument(tx, documentId);
  const reading = await tx
    .selectFrom('certificate_readings')
    .select(['id', 'read', 'read_at'])
    .where('document_id', '=', document.id)
    .orderBy('read_at', 'desc')
    .executeTakeFirst();
  if (!reading) throw notFound('This certificate was not read');
  const latest = await tx
    .selectFrom('certificate_details as c')
    .leftJoin('users as u', 'u.id', 'c.user_id')
    .select(['c.details', 'c.confirmed_by', 'c.confirmed_at', 'u.name'])
    .where('c.reading_id', '=', reading.id)
    .orderBy('c.confirmed_at', 'desc')
    .orderBy('c.id')
    .executeTakeFirst();
  return {
    documentId: document.id,
    readingId: reading.id,
    expiresOn: document.expires_on,
    contentType: document.content_type as CertificateReview['contentType'],
    read: CertificateRead.parse(reading.read),
    readAt: reading.read_at.toISOString(),
    confirmed: latest
      ? {
          by: latest.confirmed_by as 'uploader' | 'staff',
          name: latest.confirmed_by === 'staff' ? latest.name : null,
          at: latest.confirmed_at.toISOString(),
          details: latest.details as ConfirmedDetails,
        }
      : null,
  };
}

/**
 * Staff confirm or correct a document's reading: after adding a late file, or
 * checking it later from the visit. A new row each time; the latest is shown.
 * The document itself, and its expiration date, are never changed.
 */
export async function confirmAsStaff(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  documentId: string,
  input: CertificateDetailsInput,
): Promise<CertificateReview> {
  const review = await certificateReview(tx, documentId);
  const reading = await readingRow(tx, review.readingId);
  if (!reading) throw notFound('This certificate was not read');
  const details = confirmedDetails(review.read, { ...input, expiresOn: undefined }, 'staff');
  await tx
    .insertInto('certificate_details')
    .values({
      org_id: actor.orgId,
      reading_id: reading.id,
      details: JSON.stringify(details),
      confirmed_by: 'staff',
      user_id: actor.userId,
    })
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'certificate.details_confirmed',
      subject_type: 'document',
      subject_id: documentId,
      data: JSON.stringify({ documentId, readingId: reading.id, by: 'staff', ...changed(details) }),
    })
    .execute();
  return certificateReview(tx, documentId);
}
