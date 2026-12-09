// The records an export is made from: every visit in a date range with what was
// asked, what was signed, and the exact wording of each agreement signed. One
// query per kind of row, whatever the number of visits.
import type {
  Language,
  LocalizedText,
  SignedOutMethod,
  VisitDetail,
  VisitDocument,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { visitDocuments } from '../domain/documents.ts';

/** More than a small site signs in in a year; past it, ask for a shorter range. */
export const EXPORT_MAX_VISITS = 5000;

export interface ExportVisit {
  id: string;
  firstName: string;
  lastName: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  visitorTypeName: LocalizedText;
  locationName: string;
  timezone: string;
  hostName: string | null;
  language: Language;
  answers: VisitDetail['answers'];
  signedInAt: Date;
  signedOutAt: Date | null;
  signedOutMethod: SignedOutMethod | null;
  signedOutBy: string | null;
  signatures: ExportSignature[];
  /** Agreements covered by an earlier signature instead of a new one (decision 0035). */
  covered: ExportCover[];
  documents: VisitDocument[];
}

/** The original signature a visit relied on, as it was made. */
export interface ExportCover {
  wordingKey: string;
  agreementTitle: string;
  revision: number;
  language: Language;
  signedName: string;
  contentSha256: string;
  signedAt: Date;
  /** The visit the signature was made in, which may be outside the range. */
  signedInVisitId: string;
}

export interface ExportSignature {
  wordingKey: string;
  agreementTitle: string;
  revision: number;
  language: Language;
  signedName: string;
  method: 'drawn' | 'typed';
  drawing: string | null;
  contentSha256: string;
  signedAt: Date;
}

/** One agreement revision in one language: the words a signature's hash is of. */
export interface ExportWording {
  key: string;
  title: string;
  body: string;
  revision: number;
  language: Language;
  contentSha256: string;
}

export interface ExportRecords {
  organizationName: string;
  /** The first location's zone: the time the packet itself was made is shown in it. */
  timezone: string;
  generatedBy: string;
  generatedAt: Date;
  from: string;
  to: string;
  visits: ExportVisit[];
  /**
   * Each wording signed in the range, once, in the order first signed, then
   * each wording a visit in the range was covered by, even if signed before it.
   */
  wordings: ExportWording[];
}

export class TooManyVisits extends Error {}

/**
 * The hash of what a visitor signed, computed the same way the database does
 * (app.revision_content_hash). The export recomputes it from the words it
 * prints, so a packet can never show wording other than what was signed.
 */
export function wordingHash(title: string, body: string): string {
  return createHash('sha256').update(`${title}\n\n${body}`, 'utf8').digest('hex');
}

export async function loadExport(
  tx: TenantTx,
  range: { from: string; to: string },
  user: { id: string },
): Promise<ExportRecords> {
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  const home = await tx
    .selectFrom('locations')
    .select('timezone')
    .orderBy('created_at')
    .executeTakeFirst();
  const staff = await tx
    .selectFrom('users')
    .select('name')
    .where('id', '=', user.id)
    .executeTakeFirstOrThrow();

  // A visit belongs to the day it began at its own location.
  const day = sql<string>`((v.signed_in_at AT TIME ZONE l.timezone)::date)`;
  const visits = await tx
    .selectFrom('visits as v')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .where(day, '>=', sql<string>`${range.from}::date`)
    .where(day, '<=', sql<string>`${range.to}::date`)
    .select([
      'v.id',
      'p.first_name',
      'p.last_name',
      'p.company',
      'p.email',
      'p.phone',
      't.name as type_name',
      'l.name as location_name',
      'l.timezone',
      'v.host_name',
      'v.language',
      'v.answers',
      'v.signed_in_at',
      'v.signed_out_at',
      'v.signed_out_method',
      'v.signed_out_by',
      'v.documents_required',
    ])
    .orderBy('v.signed_in_at')
    .orderBy('v.id')
    .limit(EXPORT_MAX_VISITS + 1)
    .execute();
  if (visits.length > EXPORT_MAX_VISITS) throw new TooManyVisits();

  const ids = visits.map((v) => v.id);
  const signatures = ids.length
    ? await tx
        .selectFrom('signatures as s')
        .innerJoin('agreement_revisions as r', 'r.id', 's.agreement_revision_id')
        .where('s.visit_id', 'in', ids)
        .select([
          's.visit_id',
          's.agreement_revision_id',
          's.language',
          's.signed_name',
          's.method',
          's.drawing_svg_path',
          's.content_sha256',
          's.signed_at',
          'r.title',
          'r.body',
          'r.revision',
        ])
        .orderBy('s.signed_at')
        .orderBy('s.id')
        .execute()
    : [];

  const wordings = new Map<string, ExportWording>();
  const byVisit = new Map<string, ExportSignature[]>();
  /** Adds a signature's wording, once, after checking it against the stored hash. */
  const addWording = (s: {
    agreement_revision_id: string;
    language: string;
    title: unknown;
    body: unknown;
    revision: number;
    content_sha256: string;
  }) => {
    const language = s.language as Language;
    const title = (s.title as Record<string, string>)[language] ?? '';
    const body = (s.body as Record<string, string>)[language] ?? '';
    const key = `${s.agreement_revision_id}:${language}`;
    if (!wordings.has(key)) {
      const computed = wordingHash(title, body);
      // The stored hash was set by the database from these same words; a
      // mismatch means the evidence was altered, and no packet is produced.
      if (computed !== s.content_sha256)
        throw new Error(`Wording of revision ${s.agreement_revision_id} does not match its hash`);
      wordings.set(key, {
        key,
        title,
        body,
        revision: s.revision,
        language,
        contentSha256: computed,
      });
    }
    return { key, title, language };
  };
  for (const s of signatures) {
    const { key, title, language } = addWording(s);
    const list = byVisit.get(s.visit_id) ?? [];
    list.push({
      wordingKey: key,
      agreementTitle: title,
      revision: s.revision,
      language,
      signedName: s.signed_name,
      method: s.method as 'drawn' | 'typed',
      drawing: s.drawing_svg_path,
      contentSha256: s.content_sha256,
      signedAt: s.signed_at,
    });
    byVisit.set(s.visit_id, list);
  }

  // Visits covered by an earlier signature: the original, wherever it was made.
  const covers = ids.length
    ? await tx
        .selectFrom('signature_reuses as c')
        .innerJoin('signatures as s', 's.id', 'c.signature_id')
        .innerJoin('agreement_revisions as r', 'r.id', 'c.agreement_revision_id')
        .where('c.visit_id', 'in', ids)
        .select([
          'c.visit_id',
          's.visit_id as signed_in_visit_id',
          's.agreement_revision_id',
          's.language',
          's.signed_name',
          's.content_sha256',
          's.signed_at',
          'r.title',
          'r.body',
          'r.revision',
        ])
        .orderBy('s.signed_at')
        .orderBy('s.id')
        .execute()
    : [];
  const coveredByVisit = new Map<string, ExportCover[]>();
  for (const c of covers) {
    const { key, title, language } = addWording(c);
    const list = coveredByVisit.get(c.visit_id) ?? [];
    list.push({
      wordingKey: key,
      agreementTitle: title,
      revision: c.revision,
      language,
      signedName: c.signed_name,
      contentSha256: c.content_sha256,
      signedAt: c.signed_at,
      signedInVisitId: c.signed_in_visit_id,
    });
    coveredByVisit.set(c.visit_id, list);
  }

  const documents = await visitDocuments(
    tx,
    visits.map((v) => ({ id: v.id, documentsRequired: v.documents_required })),
  );

  return {
    organizationName: org.name,
    timezone: home?.timezone ?? 'UTC',
    generatedBy: staff.name,
    generatedAt: new Date(),
    from: range.from,
    to: range.to,
    wordings: [...wordings.values()],
    visits: visits.map((v) => ({
      id: v.id,
      firstName: v.first_name,
      lastName: v.last_name,
      company: v.company,
      email: v.email,
      phone: v.phone,
      visitorTypeName: v.type_name as LocalizedText,
      locationName: v.location_name,
      timezone: v.timezone,
      hostName: v.host_name,
      language: v.language as Language,
      answers: v.answers as VisitDetail['answers'],
      signedInAt: v.signed_in_at,
      signedOutAt: v.signed_out_at,
      signedOutMethod: v.signed_out_method as SignedOutMethod | null,
      signedOutBy: v.signed_out_by,
      signatures: byVisit.get(v.id) ?? [],
      covered: coveredByVisit.get(v.id) ?? [],
      documents: documents.get(v.id) ?? [],
    })),
  };
}
