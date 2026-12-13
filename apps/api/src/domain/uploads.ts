// Files sent from the browser straight to the private bucket (decision 0058).
//
// Every flow has the same shape, so no database connection waits on the bucket:
//   1. a short transaction checks the rules and writes a pending_uploads row;
//   2. outside it, a signed PUT is made (local math) and the browser sends the file;
//   3. when the file is named again (sign-in, a late document, a booking), the
//      object is checked in the bucket BEFORE any transaction opens (HEAD, then
//      the first 4 KB, within 3 seconds);
//   4. a short transaction then only inserts rows and marks the upload attached.
// If the bucket is slow, the upload stays pending, linked to its visit or
// booking, and the verifier job (jobs.ts) finishes step 3 and 4 later.
import type { UploadContentType, UploadTicket } from '@app/shared';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { newObjectKey } from '../storage/keys.ts';
import { StorageUnavailable, type Storage } from '../storage/index.ts';
import { detectDocumentType } from './documents.ts';

/** A signed PUT works this long. */
export const PUT_TTL_SECONDS = 600;
/** How long the whole check at sign-in (or a late document, or a booking) may take. */
export const CONFIRM_BUDGET_MS = 3_000;
/** The first bytes read back to learn what the file really is. */
const SNIFF_BYTES = 4096;

export type PendingRow = {
  id: string;
  org_id: string;
  location_id: string;
  scope: string;
  kind: string;
  storage_key: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  expires_on: string | null;
  visit_id: string | null;
  booking_id: string | null;
  added_by: string | null;
  state: string;
};

/** Every column a check or an attach needs, the expiry day as text. */
export const pendingColumns = [
  'id',
  'org_id',
  'location_id',
  'scope',
  'kind',
  'storage_key',
  'content_type',
  'size_bytes',
  'sha256',
  'visit_id',
  'booking_id',
  'added_by',
  'state',
] as const;

export async function readPending(tx: TenantTx, ids: string[]): Promise<PendingRow[]> {
  if (!ids.length) return [];
  return tx
    .selectFrom('pending_uploads')
    .select([
      ...pendingColumns,
      sql<string | null>`to_char(expires_on, 'YYYY-MM-DD')`.as('expires_on'),
    ])
    .where('id', 'in', ids)
    .execute();
}

/** Still usable: not attached, failed or expired, and its time not run out. */
export async function openPending(tx: TenantTx, ids: string[]): Promise<PendingRow[]> {
  if (!ids.length) return [];
  return tx
    .selectFrom('pending_uploads')
    .select([
      ...pendingColumns,
      sql<string | null>`to_char(expires_on, 'YYYY-MM-DD')`.as('expires_on'),
    ])
    .where('id', 'in', ids)
    .where('state', 'in', ['issued', 'uploaded'])
    .where(sql<boolean>`expires_at > now() - interval '15 minutes'`)
    .execute();
}

export interface NewUpload {
  orgId: string;
  locationId: string;
  scope: 'entry' | 'late' | 'booking';
  kind: string;
  contentType: UploadContentType;
  size: number;
  sha256: string;
  expiresOn?: string | null;
  visitId?: string | null;
  bookingId?: string | null;
  addedBy?: string | null;
}

/** Step 1, inside the caller's short transaction: the row, with a fresh key. */
export async function insertPending(
  tx: TenantTx,
  u: NewUpload,
): Promise<{ id: string; key: string }> {
  const key = newObjectKey(u.orgId);
  const row = await tx
    .insertInto('pending_uploads')
    .values({
      org_id: u.orgId,
      location_id: u.locationId,
      scope: u.scope,
      kind: u.kind,
      storage_key: key,
      content_type: u.contentType,
      size_bytes: u.size,
      sha256: u.sha256,
      expires_on: u.expiresOn ?? null,
      visit_id: u.visitId ?? null,
      booking_id: u.bookingId ?? null,
      added_by: u.addedBy ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { id: row.id, key };
}

/** Step 2, after the transaction: the signed PUT. Local math, no network. */
export async function ticketFor(
  storage: Storage,
  pending: { id: string; key: string; contentType: string; size: number },
): Promise<UploadTicket> {
  const put = await storage.presignPut(
    pending.key,
    { contentType: pending.contentType, size: pending.size },
    PUT_TTL_SECONDS,
  );
  return {
    uploadId: pending.id,
    url: put.url,
    method: 'PUT',
    headers: put.headers,
    expiresAt: put.expiresAt.toISOString(),
  };
}

/** Refuses when the server sends files inline (no bucket): the browser uses the older path. */
export function requireDirect(storage: Storage): void {
  if (storage.mode !== 'direct')
    throw new HttpError(404, 'not_found', 'Files are sent with the form here, not separately.');
}

/**
 * A retry from the same page: a new signed PUT for the same slot (same key),
 * its time moved on. Only while the upload is still open.
 */
export async function retryUpload(
  db: Database,
  storage: Storage,
  orgId: string,
  uploadId: string,
  allowed: (row: PendingRow) => boolean,
): Promise<UploadTicket> {
  requireDirect(storage);
  const row = await withTenant(db, orgId, async (tx) => {
    const [found] = await openPending(tx, [uploadId]);
    if (!found || !allowed(found))
      throw badRequest('That upload can no longer be sent. Choose the file again.');
    await tx
      .updateTable('pending_uploads')
      .set({ expires_at: sql<Date>`now() + interval '15 minutes'`, next_check_at: new Date() })
      .where('id', '=', found.id)
      .execute();
    return found;
  });
  return ticketFor(storage, {
    id: row.id,
    key: row.storage_key,
    contentType: row.content_type,
    size: row.size_bytes,
  });
}

export type Confirmation =
  | { result: 'verified' }
  /** Not there yet, or the bucket did not answer in time: check again later. */
  | { result: 'waiting'; reason: 'missing' | 'unavailable' }
  /** There, but not what was declared, or not a photo or PDF. The object is deleted. */
  | { result: 'refused'; reason: string };

/**
 * Step 3, outside any transaction: is the object there, the declared size and
 * type, and do its own first bytes say photo or PDF of that type? Never more
 * than `budgetMs` in all.
 */
export async function confirmUpload(
  storage: Storage,
  row: Pick<PendingRow, 'storage_key' | 'size_bytes' | 'content_type'>,
  budgetMs = CONFIRM_BUDGET_MS,
): Promise<Confirmation> {
  const check = async (): Promise<Confirmation> => {
    const head = await storage.head(row.storage_key);
    if (!head) return { result: 'waiting', reason: 'missing' };
    if (head.size !== row.size_bytes || head.size < 1 || head.size > 8 * 1024 * 1024)
      return { result: 'refused', reason: 'size' };
    if ((head.contentType ?? '').split(';')[0]?.trim().toLowerCase() !== row.content_type)
      return { result: 'refused', reason: 'content_type' };
    const first = await storage.readRange(row.storage_key, 0, SNIFF_BYTES - 1);
    const detected = detectDocumentType(first);
    if (!detected || detected !== row.content_type) return { result: 'refused', reason: 'bytes' };
    return { result: 'verified' };
  };
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<Confirmation>((resolve) => {
    timer = setTimeout(() => {
      resolve({ result: 'waiting', reason: 'unavailable' });
    }, budgetMs);
  });
  try {
    return await Promise.race([
      check().catch((err: unknown): Confirmation => {
        if (err instanceof StorageUnavailable) return { result: 'waiting', reason: 'unavailable' };
        throw err;
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Checks several at once, within one shared budget. */
export async function confirmAll(
  storage: Storage,
  rows: PendingRow[],
  budgetMs = CONFIRM_BUDGET_MS,
): Promise<Map<string, Confirmation>> {
  const results = await Promise.all(rows.map((r) => confirmUpload(storage, r, budgetMs)));
  return new Map(
    rows.map((r, i) => [r.id, results[i] ?? { result: 'waiting', reason: 'unavailable' }]),
  );
}

/**
 * A refused file: its row is marked failed (short transaction) and its object
 * deleted (after, best effort; the orphan sweep catches a miss).
 */
export async function refuse(
  db: Database,
  storage: Storage,
  rows: PendingRow[],
  log?: { warn: (o: object, m: string) => void },
): Promise<void> {
  if (!rows.length) return;
  const byOrg = new Map<string, PendingRow[]>();
  for (const r of rows) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r]);
  for (const [orgId, list] of byOrg)
    await withTenant(db, orgId, (tx) =>
      tx
        .updateTable('pending_uploads')
        .set({ state: 'failed', settled_at: new Date() })
        .where(
          'id',
          'in',
          list.map((r) => r.id),
        )
        .where('state', 'in', ['issued', 'uploaded'])
        .execute(),
    );
  for (const r of rows)
    await storage.delete(r.storage_key).catch((err: unknown) => {
      log?.warn({ err: (err as Error).name, uploadId: r.id }, 'refused upload: delete failed');
    });
}

/**
 * Step 4 begins here, inside the caller's transaction: takes the upload's row
 * lock and checks it is still open, before any row is written. A second
 * request naming the same upload waits for the first to commit, then finds it
 * attached and is refused with a 400 (never a unique-key 500).
 */
export async function lockOpenUpload(tx: TenantTx, uploadId: string): Promise<void> {
  const row = await tx
    .selectFrom('pending_uploads')
    .select('id')
    .where('id', '=', uploadId)
    .where('state', 'in', ['issued', 'uploaded'])
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw UPLOAD_USED();
}

/**
 * Step 4, inside the caller's transaction: marks the upload attached to what
 * it became. Refuses (returns false) if another request attached it first, so
 * one upload never becomes two records.
 */
export async function markAttached(
  tx: TenantTx,
  uploadId: string,
  to: { documentId?: string; bookingFileId?: string; visitId?: string },
): Promise<boolean> {
  const r = await tx
    .updateTable('pending_uploads')
    .set({
      state: 'attached',
      settled_at: new Date(),
      document_id: to.documentId ?? null,
      booking_file_id: to.bookingFileId ?? null,
      ...(to.visitId ? { visit_id: to.visitId } : {}),
    })
    .where('id', '=', uploadId)
    .where('state', 'in', ['issued', 'uploaded'])
    .executeTakeFirst();
  return Number(r.numUpdatedRows) === 1;
}

export const UPLOAD_USED = () =>
  badRequest('That upload was already used or has expired. Choose the file again.');
