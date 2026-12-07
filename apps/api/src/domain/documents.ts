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
import { badRequest, notFound } from '../http/http-error.ts';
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

/** How each visit stood on the documents it was asked for. One query for any number of visits. */
export async function visitDocuments(
  tx: TenantTx,
  visits: { id: string; documentsRequired: readonly string[] }[],
): Promise<Map<string, VisitDocument[]>> {
  const ids = visits.filter((v) => v.documentsRequired.length).map((v) => v.id);
  const rows = ids.length
    ? await tx
        .selectFrom('visit_documents as vd')
        .innerJoin('documents as d', 'd.id', 'vd.document_id')
        .where('vd.visit_id', 'in', ids)
        .select([
          'vd.visit_id',
          'vd.current',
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
        const r = rows.find((x) => x.visit_id === v.id && x.kind === kind);
        return r
          ? {
              kind: kind as DocumentKind,
              status: r.current ? ('current' as const) : ('expired' as const),
              expiresOn: r.expires_on,
              documentId: r.id,
            }
          : {
              kind: kind as DocumentKind,
              status: 'missing' as const,
              expiresOn: null,
              documentId: null,
            };
      }),
    );
  }
  return result;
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
