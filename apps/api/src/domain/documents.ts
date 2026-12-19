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
import {
  lockOpenUpload,
  markAttached,
  retireUploadedObject,
  type Confirmation,
  type PendingRow,
} from './uploads.ts';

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

/** A file in the bucket, checked (decision 0058). */
export interface StoredFile {
  key: string;
  size: number;
  sha256: string;
  contentType: DocumentType;
}

/** A document checked and ready to record with the visit. */
type Given =
  | { kind: DocumentKind; expiresOn: string; current: boolean; existingId: string }
  | {
      kind: DocumentKind;
      expiresOn: string;
      current: boolean;
      upload: { data: Buffer; contentType: DocumentType; sha256: string };
    }
  // Sent to the bucket and checked before the transaction (decision 0058).
  | {
      kind: DocumentKind;
      expiresOn: string;
      current: boolean;
      uploadId: string;
      stored: StoredFile;
      /** The object the browser PUT to: retired once the copy is recorded. */
      uploadedKey: string;
    }
  // Sent to the bucket, not confirmed in time: recorded later by the verifier.
  // Not on file yet, so it counts as lacking.
  | { kind: DocumentKind; expiresOn: string; current: false; uploadId: string; waiting: true };

/** Uploads named in a sign-in, as checked in the bucket before the transaction. */
export type CheckedUploads = Map<string, { row: PendingRow; confirmation: Confirmation }>;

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
  uploads: CheckedUploads = new Map(),
): Promise<DocumentCheck> {
  const given: Given[] = [];
  const kinds = new Set<DocumentKind>();
  for (const d of documents) {
    if (!required.includes(d.kind)) throw badRequest('That document is not asked for here');
    if (kinds.has(d.kind)) throw badRequest('Each document is given once');
    kinds.add(d.kind);
    if ('uploadId' in d) {
      const checked = uploads.get(d.uploadId);
      if (!checked || checked.row.kind !== d.kind || !checked.row.expires_on)
        throw badRequest('That upload was already used or has expired. Choose the file again.');
      const expiresOn = checked.row.expires_on;
      if (checked.confirmation.result === 'verified') {
        given.push({
          kind: d.kind,
          expiresOn,
          current: expiresOn >= today,
          uploadId: d.uploadId,
          // The copy the server checked and hashed, never the uploaded object.
          stored: {
            key: checked.confirmation.stored.key,
            size: checked.row.size_bytes,
            sha256: checked.confirmation.stored.sha256,
            contentType: checked.row.content_type as DocumentType,
          },
          uploadedKey: checked.row.storage_key,
        });
      } else {
        given.push({
          kind: d.kind,
          expiresOn,
          current: false,
          uploadId: d.uploadId,
          waiting: true,
        });
      }
    } else if ('token' in d) {
      const row = await currentDocumentByToken(tx, d.token);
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

/**
 * Stores new uploads for the person and links every given document to the
 * visit. With no visit (an invite page, decision 0088) the documents are only
 * stored; the visit links them at the gate, by their tokens.
 */
export async function recordDocuments(
  tx: TenantTx,
  ids: { orgId: string; personId: string; visitId: string | null },
  check: DocumentCheck,
): Promise<(EntryDocument & { token: string })[]> {
  const issued: (EntryDocument & { token: string })[] = [];
  for (const g of check.given) {
    let documentId: string;
    if ('waiting' in g) {
      if (!ids.visitId) throw new Error('a waiting upload needs a visit to wait with');
      // Linked to the visit; the verifier records it once the bucket confirms it.
      await lockOpenUpload(tx, g.uploadId);
      const linked = await tx
        .updateTable('pending_uploads')
        .set({ visit_id: ids.visitId, next_check_at: new Date() })
        .where('id', '=', g.uploadId)
        .where('state', 'in', ['issued', 'uploaded'])
        .where('visit_id', 'is', null)
        .executeTakeFirst();
      if (Number(linked.numUpdatedRows) !== 1)
        throw badRequest('That upload was already used or has expired. Choose the file again.');
      continue;
    }
    if ('existingId' in g) {
      documentId = g.existingId;
    } else if ('stored' in g) {
      await lockOpenUpload(tx, g.uploadId, g.uploadedKey);
      const token = newToken();
      const row = await tx
        .insertInto('documents')
        .values({
          org_id: ids.orgId,
          person_id: ids.personId,
          kind: g.kind,
          expires_on: g.expiresOn,
          content_type: g.stored.contentType,
          storage_key: g.stored.key,
          size_bytes: g.stored.size,
          sha256: g.stored.sha256,
          token_hash: hashToken(token),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      documentId = row.id;
      // One upload never becomes two documents (a resent sign-in, a race).
      if (
        !(await markAttached(tx, g.uploadId, {
          documentId,
          ...(ids.visitId ? { visitId: ids.visitId } : {}),
        }))
      )
        throw badRequest('That upload was already used or has expired. Choose the file again.');
      await retireUploadedObject(tx, g.uploadedKey);
      issued.push({ kind: g.kind, expiresOn: g.expiresOn, token });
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
          size_bytes: g.upload.data.length,
          sha256: g.upload.sha256,
          token_hash: hashToken(token),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      documentId = row.id;
      issued.push({ kind: g.kind, expiresOn: g.expiresOn, token });
    }
    if (!ids.visitId) continue;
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
  const row = await currentDocumentByToken(tx, token);
  if (!row) throw notFound('No such document on file');
  return { kind: row.kind as DocumentKind, expiresOn: row.expires_on };
}

/**
 * The document a phone's token stands for: its own, or, where the person
 * replaced it through a certificate link, the replacement (and its own
 * replacement, and so on). So a certificate uploaded from the email is the
 * one offered at the next sign-in.
 */
export async function currentDocumentByToken(
  tx: TenantTx,
  token: string,
): Promise<{ id: string; kind: string; expires_on: string } | undefined> {
  const { rows } = await sql<{ id: string; kind: string; expires_on: string }>`
    WITH RECURSIVE chain AS (
      SELECT d.id, d.kind, d.expires_on, 0 AS depth
        FROM documents d WHERE d.token_hash = ${hashToken(token)}
      UNION ALL
      SELECT n.id, n.kind, n.expires_on, chain.depth + 1
        FROM chain
        JOIN certificate_links c ON c.document_id = chain.id AND c.new_document_id IS NOT NULL
        JOIN documents n ON n.id = c.new_document_id
       WHERE chain.depth < 20
    )
    SELECT id, kind, to_char(expires_on, 'YYYY-MM-DD') AS expires_on
      FROM chain ORDER BY depth DESC LIMIT 1`.execute(tx);
  return rows[0];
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
  // Files sent to the bucket and not recorded (yet): waiting, or not received.
  const pending = ids.length
    ? await tx
        .selectFrom('pending_uploads')
        .select(['visit_id', 'kind', 'state', 'created_at'])
        .where('visit_id', 'in', ids)
        .where('state', 'in', ['issued', 'uploaded', 'failed'])
        .orderBy('created_at', 'desc')
        .execute()
    : [];
  // Certificates read (decision 0109): whether a person checked what was read.
  const readings = await readingStates(
    tx,
    rows.map((r) => r.id),
  );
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
        const sent = pending.find((p) => p.visit_id === v.id && p.kind === kind);
        const upload = shown
          ? sent || ofKind.length
            ? ('received' as const)
            : null
          : sent
            ? sent.state === 'failed'
              ? ('not_received' as const)
              : ('waiting' as const)
            : null;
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
          upload,
          reading: shown ? (readings.get(shown.id) ?? null) : null,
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
/** A late file may be added: the visit exists, asks for this kind, and lacks a current one. */
export async function lateDocumentVisit(
  tx: TenantTx,
  visitId: string,
  kind: DocumentKind,
): Promise<{ id: string; person_id: string; location_id: string }> {
  const visit = await tx
    .selectFrom('visits')
    .select(['id', 'person_id', 'location_id', 'documents_required'])
    .where('id', '=', visitId)
    .executeTakeFirst();
  if (!visit) throw notFound('No such visit');
  if (!visit.documents_required.includes(kind))
    throw badRequest('That document is not asked for on this visit');
  // Only while the document is missing or expired (decision 0045), judged by
  // the same rule the visit page shows: the newest late file, else sign-in.
  const documents = await visitDocuments(tx, [
    { id: visit.id, documentsRequired: visit.documents_required },
  ]);
  // In the order asked for, so the kind's place in that list finds it.
  const shown = documents.get(visit.id)?.[visit.documents_required.indexOf(kind)];
  if (shown?.status === 'current') throw badRequest('That document is already on file and current');
  return visit;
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
  const visit = await lateDocumentVisit(tx, input.visitId, input.kind);
  // The same checks as at sign-in: size, then the file's own bytes.
  if (input.file.length === 0 || input.file.length > DOCUMENT_MAX_BYTES)
    throw badRequest('The document must be a file of 8 MB or less');
  const contentType = detectDocumentType(input.file);
  if (!contentType) throw badRequest('The document must be a photo or a PDF');
  await insertLateDocument(tx, actor, visit, input.kind, input.expiresOn, {
    data: input.file,
    contentType,
    sha256: createHash('sha256').update(input.file).digest('hex'),
  });
}

/** The rows a late document is: the file (bytes or a bucket key), its link, the audit entry. */
export async function insertLateDocument(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  visit: { id: string; person_id: string; location_id: string },
  kind: DocumentKind,
  expiresOn: string,
  file: { data: Buffer; contentType: DocumentType; sha256: string } | { stored: StoredFile },
): Promise<string> {
  const signIn = await tx
    .selectFrom('visit_documents as vd')
    .innerJoin('documents as d', 'd.id', 'vd.document_id')
    .select('vd.current')
    .where('vd.visit_id', '=', visit.id)
    .where('vd.source', '=', 'sign_in')
    .where('d.kind', '=', kind)
    .executeTakeFirst();
  const atSignIn = signIn ? (signIn.current ? 'current' : 'expired') : 'missing';
  const today = await siteToday(tx, visit.location_id);
  const sha256 = 'stored' in file ? file.stored.sha256 : file.sha256;

  const document = await tx
    .insertInto('documents')
    .values({
      org_id: actor.orgId,
      person_id: visit.person_id,
      kind,
      expires_on: expiresOn,
      ...('stored' in file
        ? {
            content_type: file.stored.contentType,
            storage_key: file.stored.key,
            size_bytes: file.stored.size,
          }
        : { content_type: file.contentType, data: file.data, size_bytes: file.data.length }),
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
      current: expiresOn >= today,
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
        kind,
        documentId: document.id,
        expiresOn,
        sha256,
        atSignIn,
        note: 'added by staff after sign-in',
      }),
    })
    .execute();
  return document.id;
}

export async function documentFile(tx: TenantTx, documentId: string) {
  const row = await tx
    .selectFrom('documents')
    .select(['content_type', 'data', 'kind', 'storage_key'])
    .where('id', '=', documentId)
    // A person with some of the locations (decision 0106): a file on a visit
    // they can see, at one of their locations. Otherwise it is not found.
    .where(
      sql<boolean>`(app.location_scope() IS NULL OR EXISTS (
        SELECT 1 FROM visit_documents vd JOIN visits v ON v.id = vd.visit_id
        WHERE vd.document_id = documents.id))`,
    )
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
      -- Files issued a signed upload and not yet recorded (decision 0058):
      -- counted from the moment they may be sent, so the cap holds for the
      -- bucket too. Once recorded they count above instead, never twice.
      + (SELECT count(*) FROM pending_uploads p, day
        WHERE p.state IN ('issued', 'uploaded')
          AND (p.created_at AT TIME ZONE day.timezone)::date = day.today)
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

/** For the visit page: which of these documents were read, and whether a person checked it. */
async function readingStates(
  tx: TenantTx,
  documentIds: readonly string[],
): Promise<Map<string, 'unchecked' | 'checked'>> {
  if (documentIds.length === 0) return new Map();
  const rows = await tx
    .selectFrom('certificate_readings as r')
    .select([
      'r.document_id',
      sql<boolean>`EXISTS (SELECT 1 FROM certificate_details c WHERE c.reading_id = r.id)`.as(
        'checked',
      ),
    ])
    .where('r.document_id', 'in', [...documentIds])
    .execute();
  const states = new Map<string, 'unchecked' | 'checked'>();
  for (const r of rows) {
    if (!r.document_id) continue;
    if (r.checked || !states.has(r.document_id))
      states.set(r.document_id, r.checked ? 'checked' : 'unchecked');
  }
  return states;
}
