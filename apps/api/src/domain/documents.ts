// Documents a visitor brings, such as a contractor's certificate of insurance
// (decision 0016). A document is evidence: stored once, never edited, linked to
// each visit that relied on it with whether it was current that day.
import {
  DOCUMENT_MAX_BYTES,
  type DocumentKind,
  type EntryDocument,
  type ExpiredDocuments,
  type SignInData,
  type VisitDocument,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { detectImageType } from './logo.ts';
import { hashToken, newToken } from './tokens.ts';

export type DocumentType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

/** The file's type from its own first bytes. Anything but a raster image or a PDF is refused. */
export function detectDocumentType(data: Buffer): DocumentType | null {
  if (data.length >= 5 && data.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return detectImageType(data);
}

/** The calendar date now at a location, in its own time zone. */
export async function siteToday(tx: TenantTx, locationId: string): Promise<string> {
  const { rows } = await sql<{ today: string }>`
    SELECT to_char((now() AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS today
    FROM locations WHERE id = ${locationId}`.execute(tx);
  const today = rows[0]?.today;
  if (!today) throw new Error('location not found');
  return today;
}

/** A document checked and ready to record with the visit. */
type Given =
  | { kind: DocumentKind; expiresOn: string; current: boolean; existingId: string }
  | {
      kind: DocumentKind;
      expiresOn: string;
      current: boolean;
      upload: { data: Buffer; contentType: DocumentType; sha256: string };
    };

export interface DocumentCheck {
  given: Given[];
  /** The kinds asked for that were not given, or were given but had expired. */
  lacking: DocumentKind[];
}

/**
 * Checks what a visitor gave against what their visitor type asks for, before
 * anything is written. Files are read and typed from their bytes; a document
 * offered by token must be one this site holds.
 */
export async function checkDocuments(
  tx: TenantTx,
  required: readonly DocumentKind[],
  documents: SignInData['documents'],
  today: string,
): Promise<DocumentCheck> {
  const given: Given[] = [];
  const kinds = new Set<DocumentKind>();
  for (const d of documents) {
    if (!required.includes(d.kind)) throw badRequest('That document is not asked for here');
    if (kinds.has(d.kind)) throw badRequest('Each document is given once');
    kinds.add(d.kind);
    if ('token' in d) {
      const row = await tx
        .selectFrom('documents')
        .select(['id', 'kind', sql<string>`to_char(expires_on, 'YYYY-MM-DD')`.as('expires_on')])
        .where('token_hash', '=', hashToken(d.token))
        .executeTakeFirst();
      if (!row || row.kind !== d.kind) throw badRequest('That document is no longer on file');
      given.push({
        kind: d.kind,
        expiresOn: row.expires_on,
        current: row.expires_on >= today,
        existingId: row.id,
      });
    } else {
      const data = Buffer.from(d.data, 'base64');
      if (data.length === 0 || data.length > DOCUMENT_MAX_BYTES)
        throw badRequest('The document must be a file of 8 MB or less');
      const contentType = detectDocumentType(data);
      if (!contentType) throw badRequest('The document must be a photo or a PDF');
      given.push({
        kind: d.kind,
        expiresOn: d.expiresOn,
        current: d.expiresOn >= today,
        upload: { data, contentType, sha256: createHash('sha256').update(data).digest('hex') },
      });
    }
  }
  const current = new Set(given.filter((g) => g.current).map((g) => g.kind));
  const lacking = required.filter((k) => !current.has(k));
  return { given, lacking };
}

/** Stores new uploads for the person and links every given document to the visit. */
export async function recordDocuments(
  tx: TenantTx,
  ids: { orgId: string; personId: string; visitId: string },
  check: DocumentCheck,
): Promise<(EntryDocument & { token: string })[]> {
  const issued: (EntryDocument & { token: string })[] = [];
  for (const g of check.given) {
    let documentId: string;
    if ('existingId' in g) {
      documentId = g.existingId;
    } else {
      const token = newToken();
      const row = await tx
        .insertInto('documents')
        .values({
          org_id: ids.orgId,
          person_id: ids.personId,
          kind: g.kind,
          expires_on: g.expiresOn,
          content_type: g.upload.contentType,
          data: g.upload.data,
          sha256: g.upload.sha256,
          token_hash: hashToken(token),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      documentId = row.id;
      issued.push({ kind: g.kind, expiresOn: g.expiresOn, token });
    }
    await tx
      .insertInto('visit_documents')
      .values({
        org_id: ids.orgId,
        visit_id: ids.visitId,
        document_id: documentId,
        current: g.current,
      })
      .execute();
  }
  return issued;
}

export async function expiredDocumentsPolicy(tx: TenantTx): Promise<ExpiredDocuments> {
  const org = await tx
    .selectFrom('organizations')
    .select('expired_documents')
    .executeTakeFirstOrThrow();
  return org.expired_documents as ExpiredDocuments;
}

/** A document on file, as the phone that uploaded it is shown it before offering it again. */
export async function documentOnFile(tx: TenantTx, token: string): Promise<EntryDocument> {
  const row = await tx
    .selectFrom('documents')
    .select(['kind', sql<string>`to_char(expires_on, 'YYYY-MM-DD')`.as('expires_on')])
    .where('token_hash', '=', hashToken(token))
    .executeTakeFirst();
  if (!row) throw notFound('No such document on file');
  return { kind: row.kind as DocumentKind, expiresOn: row.expires_on };
}

/**
 * How each visit stood on the documents it was asked for. One query for any
 * number of visits. For each kind, the newest file staff added later wins over
 * the one given at sign-in (decision 0045), and how it stood at sign-in is
 * reported alongside, so the original state is always shown.
 */
export async function visitDocuments(
  tx: TenantTx,
  visits: {
    id: string;
    documentsRequired: readonly string[];
    /** Kinds the site would not store at sign-in (decision 0048). */
    uploadsRefused?: readonly string[];
  }[],
): Promise<Map<string, VisitDocument[]>> {
  const ids = visits.filter((v) => v.documentsRequired.length).map((v) => v.id);
  const rows = ids.length
    ? await tx
        .selectFrom('visit_documents as vd')
        .innerJoin('documents as d', 'd.id', 'vd.document_id')
        .leftJoin('users as u', 'u.id', 'vd.added_by')
        .where('vd.visit_id', 'in', ids)
        .select([
          'vd.visit_id',
          'vd.current',
          'vd.source',
          'vd.added_at',
          'u.name as added_by_name',
          'd.id',
          'd.kind',
          sql<string>`to_char(d.expires_on, 'YYYY-MM-DD')`.as('expires_on'),
        ])
        .execute()
    : [];
  const result = new Map<string, VisitDocument[]>();
  for (const v of visits) {
    result.set(
      v.id,
      v.documentsRequired.map((kind) => {
        const ofKind = rows.filter((x) => x.visit_id === v.id && x.kind === kind);
        const atSignIn = ofKind.find((x) => x.source === 'sign_in');
        const later = ofKind
          .filter((x) => x.source === 'staff_later' && x.added_at)
          .sort((a, b) => (b.added_at?.getTime() ?? 0) - (a.added_at?.getTime() ?? 0))[0];
        const shown = later ?? atSignIn;
        const signInState = atSignIn
          ? atSignIn.current
            ? ('current' as const)
            : ('expired' as const)
          : ('missing' as const);
        return {
          kind: kind as DocumentKind,
          status: shown ? (shown.current ? ('current' as const) : ('expired' as const)) : 'missing',
          expiresOn: shown?.expires_on ?? null,
          documentId: shown?.id ?? null,
          source: later ? ('staff_later' as const) : ('sign_in' as const),
          addedByName: later?.added_by_name ?? null,
          addedAt: later?.added_at ? later.added_at.toISOString() : null,
          atSignIn: signInState,
          atSignInExpiresOn: atSignIn?.expires_on ?? null,
          notStored: (v.uploadsRefused ?? []).includes(kind),
        };
      }),
    );
  }
  return result;
}

/**
 * A file staff add to a visit after sign-in (decision 0045): the visitor sent
 * the certificate later. Written as new rows, never an edit: the sign-in link
 * stays as it was. The file is never offered to the visitor's phone (its token
 * is made and thrown away). Owners and admins only; the route checks the role.
 */
export async function addLateDocument(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  input: { visitId: string; kind: DocumentKind; expiresOn: string; file: Buffer },
): Promise<void> {
  const visit = await tx
    .selectFrom('visits')
    .select(['id', 'person_id', 'location_id', 'documents_required'])
    .where('id', '=', input.visitId)
    .executeTakeFirst();
  if (!visit) throw notFound('No such visit');
  if (!visit.documents_required.includes(input.kind))
    throw badRequest('That document is not asked for on this visit');
  // Only while the document is missing or expired (decision 0045), judged by
  // the same rule the visit page shows: the newest late file, else sign-in.
  const documents = await visitDocuments(tx, [
    { id: visit.id, documentsRequired: visit.documents_required },
  ]);
  // In the order asked for, so the kind's place in that list finds it.
  const shown = documents.get(visit.id)?.[visit.documents_required.indexOf(input.kind)];
  if (shown?.status === 'current') throw badRequest('That document is already on file and current');
  // The same checks as at sign-in: size, then the file's own bytes.
  if (input.file.length === 0 || input.file.length > DOCUMENT_MAX_BYTES)
    throw badRequest('The document must be a file of 8 MB or less');
  const contentType = detectDocumentType(input.file);
  if (!contentType) throw badRequest('The document must be a photo or a PDF');

  const signIn = await tx
    .selectFrom('visit_documents as vd')
    .innerJoin('documents as d', 'd.id', 'vd.document_id')
    .select('vd.current')
    .where('vd.visit_id', '=', visit.id)
    .where('vd.source', '=', 'sign_in')
    .where('d.kind', '=', input.kind)
    .executeTakeFirst();
  const atSignIn = signIn ? (signIn.current ? 'current' : 'expired') : 'missing';
  const today = await siteToday(tx, visit.location_id);
  const sha256 = createHash('sha256').update(input.file).digest('hex');

  const document = await tx
    .insertInto('documents')
    .values({
      org_id: actor.orgId,
      person_id: visit.person_id,
      kind: input.kind,
      expires_on: input.expiresOn,
      content_type: contentType,
      data: input.file,
      sha256,
      // A token is required, but this one is never given out or kept: the
      // visitor's phone can never offer this file.
      token_hash: hashToken(newToken()),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('visit_documents')
    .values({
      org_id: actor.orgId,
      visit_id: visit.id,
      document_id: document.id,
      current: input.expiresOn >= today,
      source: 'staff_later',
      added_by: actor.userId,
      added_at: sql<Date>`now()`,
    })
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'visit.document_added_later',
      subject_type: 'visit',
      subject_id: visit.id,
      // Ids and a hash only: no visitor name.
      data: JSON.stringify({
        visitId: visit.id,
        kind: input.kind,
        documentId: document.id,
        expiresOn: input.expiresOn,
        sha256,
        atSignIn,
        note: 'added by staff after sign-in',
      }),
    })
    .execute();
}

export async function documentFile(tx: TenantTx, documentId: string) {
  const row = await tx
    .selectFrom('documents')
    .select(['content_type', 'data', 'kind'])
    .where('id', '=', documentId)
    .executeTakeFirst();
  if (!row) throw notFound('No such document');
  return row;
}

/**
 * The day's uploads at this customer, by the site's own calendar day: every
 * document, whoever added it (a late one staff attached counts too, decision
 * 0045), and every bill of lading a booking received (decision 0047). Only the
 * public paths are capped: a visitor's sign-in and a booking's details link.
 * Staff adding a file never are.
 */
/** Files the site has taken today, in its own time zone: documents and bills of lading. */
export async function uploadsToday(tx: TenantTx, locationId: string): Promise<number> {
  const { rows } = await sql<{ n: number }>`
    WITH day AS (
      SELECT (now() AT TIME ZONE l.timezone)::date AS today, l.timezone
      FROM locations l WHERE l.id = ${locationId}
    )
    SELECT (
      (SELECT count(*) FROM documents d, day
        WHERE (d.uploaded_at AT TIME ZONE day.timezone)::date = day.today)
      + (SELECT count(*) FROM booking_files f, day
        WHERE (f.uploaded_at AT TIME ZONE day.timezone)::date = day.today)
    )::int AS n`.execute(tx);
  return rows[0]?.n ?? 0;
}

export async function enforceUploadCap(
  tx: TenantTx,
  locationId: string,
  newUploads: number,
  max: number,
  /** Whether the visitor may go on without the file (decision 0048); omitted elsewhere. */
  canContinue?: boolean,
): Promise<void> {
  if (newUploads === 0) return;
  if ((await uploadsToday(tx, locationId)) + newUploads > max)
    throw new HttpError(
      429,
      'too_many_uploads',
      'This site has taken all the documents it can today. Sign in without it, or come back tomorrow.',
      canContinue === undefined ? {} : { canContinue },
    );
}
