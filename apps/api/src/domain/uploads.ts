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
import { SAFETY_VIDEO_MAX_BYTES } from '@app/shared';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { newObjectKey } from '../storage/keys.ts';
import { retireUploadedObject } from '../storage/retire.ts';
export { retireUploadedObject };
import { StorageNotFound, StorageUnavailable, type Storage } from '../storage/index.ts';
import { detectDocumentType } from './documents.ts';
import { isMp4, largeObjectBudgetMs } from './safety-video.ts';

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
  sha256: string | null;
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
  scope: 'entry' | 'late' | 'booking' | 'setup' | 'paper_form' | 'invite' | 'video' | 'paper_sheet';
  kind: string;
  contentType: UploadContentType | 'video/mp4';
  size: number;
  /** The browser's, for a photo or PDF; none for the video (the server works one out). */
  sha256: string | null;
  expiresOn?: string | null;
  visitId?: string | null;
  bookingId?: string | null;
  addedBy?: string | null;
  /**
   * Held this many days before an unused upload is swept, instead of 15
   * minutes: a kiosk tablet may keep the sign-in that names it until the
   * signal is back (decision 0090).
   */
  heldDays?: number;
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
      // The video's upload may take long on a slow line: its slot stays open an hour.
      ...(u.scope === 'video' ? { expires_at: sql<Date>`now() + interval '1 hour'` } : {}),
      visit_id: u.visitId ?? null,
      booking_id: u.bookingId ?? null,
      added_by: u.addedBy ?? null,
      ...(u.heldDays
        ? { expires_at: sql<Date>`now() + make_interval(days => ${u.heldDays})` }
        : {}),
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

const RETRY_REFUSED = () => badRequest('That upload can no longer be sent. Choose the file again.');

/**
 * A retry from the same page: a new signed PUT for the same slot (same key),
 * its time moved on. Only for an upload that has not been submitted.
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
    if (!found || !allowed(found)) throw RETRY_REFUSED();
    // Only an upload nobody has submitted yet: never one attached, verified,
    // or named by a sign-in, a late document or a booking and waiting to be
    // attached. One statement, so a submission racing it either wins (and
    // this is refused) or waits for it.
    const moved = await tx
      .updateTable('pending_uploads')
      // Never shorter than it was: a kiosk's upload is held for days (decision 0090).
      .set({
        expires_at: sql<Date>`greatest(expires_at, now() + interval '15 minutes')`,
        next_check_at: new Date(),
      })
      .where('id', '=', found.id)
      .where('state', '=', 'issued')
      .where('submitted_at', 'is', null)
      .executeTakeFirst();
    if (Number(moved.numUpdatedRows) !== 1) throw RETRY_REFUSED();
    return found;
  });
  return ticketFor(storage, {
    id: row.id,
    key: row.storage_key,
    contentType: row.content_type,
    size: row.size_bytes,
  });
}

/** Retries from a visitor's pass after sign-in: at most this many a visit in an hour. */
export const PASS_RETRIES_PER_HOUR = 5;

/**
 * A retry from the visitor's own pass, after sign-in, for a document upload of
 * that visit still pending (not confirmed, not verified, not attached). Each
 * retry gives the slot a NEW object key, in one statement under the row's lock,
 * and lists the superseded key for deletion: a late PUT to it changes nothing,
 * since only the newest key is ever confirmed (lockOpenUpload checks it).
 */
export async function retryAfterSignIn(
  db: Database,
  storage: Storage,
  orgId: string,
  visitId: string,
  uploadId: string,
): Promise<UploadTicket> {
  requireDirect(storage);
  const row = await withTenant(db, orgId, async (tx) => {
    const found = await tx
      .selectFrom('pending_uploads')
      .select(['id', 'org_id', 'storage_key', 'content_type', 'size_bytes', 'state', 'visit_id'])
      .where('id', '=', uploadId)
      .where('scope', '=', 'entry')
      .where('visit_id', '=', visitId)
      .forUpdate()
      .executeTakeFirst();
    // Another visit's upload, or none: as if it did not exist.
    if (!found) throw new HttpError(404, 'not_found', 'Not found');
    if (found.state === 'attached') throw ALREADY_RECEIVED();
    if (found.state !== 'issued' && found.state !== 'uploaded') throw RETRY_REFUSED();
    // At most PASS_RETRIES_PER_HOUR a visit in any hour's window.
    const { rows } = await sql<{ n: number }>`
      SELECT coalesce(sum(retries_in_window), 0)::int AS n FROM pending_uploads
       WHERE visit_id = ${visitId}
         AND retry_window_started_at > now() - interval '1 hour'`.execute(tx);
    if ((rows[0]?.n ?? 0) >= PASS_RETRIES_PER_HOUR)
      throw new HttpError(429, 'rate_limited', 'Too many tries. Wait a while, then try again.');
    const key = newObjectKey(orgId);
    await tx
      .updateTable('pending_uploads')
      .set({
        storage_key: key,
        expires_at: sql<Date>`now() + interval '15 minutes'`,
        next_check_at: new Date(),
        retries_in_window: sql<number>`CASE WHEN retry_window_started_at > now() - interval '1 hour'
          THEN retries_in_window + 1 ELSE 1 END`,
        retry_window_started_at: sql<Date>`CASE WHEN retry_window_started_at > now() - interval '1 hour'
          THEN retry_window_started_at ELSE now() END`,
      })
      .where('id', '=', found.id)
      .execute();
    await retireUploadedObject(tx, found.storage_key);
    return { ...found, storage_key: key };
  });
  return ticketFor(storage, {
    id: row.id,
    key: row.storage_key,
    contentType: row.content_type,
    size: row.size_bytes,
  });
}

/** The site already has this upload's file (decision 0058). */
export const ALREADY_RECEIVED = () =>
  new HttpError(409, 'upload_received', 'This file was already received.');

/**
 * Where a verified file now lives: a copy under a new key, which no signed PUT
 * names, so nothing can change it after it was checked; and the SHA-256 the
 * server worked out over that copy's bytes (never the browser's).
 */
export interface StoredCopy {
  key: string;
  sha256: string;
}

export type Confirmation =
  | { result: 'verified'; stored: StoredCopy }
  /** Not there yet, or the bucket did not answer in time: check again later. */
  | { result: 'waiting'; reason: 'missing' | 'unavailable' }
  /** There, but not what was declared, or not a photo or PDF. The object is deleted. */
  | { result: 'refused'; reason: string };

/** The largest object an upload of this kind may be: 8 MB, or 200 MB for the safety video. */
export const uploadMaxBytes = (row: Pick<PendingRow, 'kind'>) =>
  row.kind === 'safety_video' ? SAFETY_VIDEO_MAX_BYTES : 8 * 1024 * 1024;

/** What its own first bytes say the file is: a photo or PDF, or (video slots only) an MP4. */
function detectedType(row: Pick<PendingRow, 'kind'>, first: Buffer): string | null {
  if (row.kind === 'safety_video') return isMp4(first) ? 'video/mp4' : null;
  return detectDocumentType(first);
}

/** Is this object the declared size and type, by its own first bytes? */
async function checkObject(
  storage: Storage,
  key: string,
  row: Pick<PendingRow, 'size_bytes' | 'content_type' | 'kind'>,
): Promise<'ok' | 'missing' | 'size' | 'content_type' | 'bytes'> {
  const head = await storage.head(key);
  if (!head) return 'missing';
  if (head.size !== row.size_bytes || head.size < 1 || head.size > uploadMaxBytes(row))
    return 'size';
  if ((head.contentType ?? '').split(';')[0]?.trim().toLowerCase() !== row.content_type)
    return 'content_type';
  const first = await storage.readRange(key, 0, SNIFF_BYTES - 1);
  const detected = detectedType(row, first);
  if (!detected || detected !== row.content_type) return 'bytes';
  return 'ok';
}

/**
 * Step 3, outside any transaction, never more than `budgetMs` in all:
 *   a. the uploaded object is there, the declared size and type, and its own
 *      first bytes say photo or PDF of that type;
 *   b. the bucket copies it to a new key (<org_id>/<new uuid v4>) that no
 *      signed PUT names, so the 10-minute PUT can no longer change what is kept;
 *   c. the copy is checked the same way, and its SHA-256 worked out from its
 *      bytes on the server.
 * Only the copy is ever recorded. A copy or hash that fails or runs out of time
 * leaves the upload waiting (the verifier job finishes it); a copy that is not
 * what was checked (the file was swapped meanwhile) is refused.
 */
export async function confirmUpload(
  storage: Storage,
  row: Pick<PendingRow, 'org_id' | 'storage_key' | 'size_bytes' | 'content_type' | 'kind'>,
  budgetMs = CONFIRM_BUDGET_MS,
): Promise<Confirmation> {
  // The copy and the hash of a large object (the safety video, never a
  // visitor's file) get time in proportion to its size (decision 0089).
  const transferMs = row.kind === 'safety_video' ? largeObjectBudgetMs(row.size_bytes) : undefined;
  const check = async (): Promise<Confirmation> => {
    const uploaded = await checkObject(storage, row.storage_key, row);
    if (uploaded === 'missing') return { result: 'waiting', reason: 'missing' };
    if (uploaded !== 'ok') return { result: 'refused', reason: uploaded };
    const key = newObjectKey(row.org_id);
    try {
      await storage.copy(row.storage_key, key, transferMs);
    } catch (err) {
      if (err instanceof StorageNotFound) return { result: 'waiting', reason: 'missing' };
      throw err;
    }
    const copied = await checkObject(storage, key, row);
    if (copied !== 'ok') {
      await storage.delete(key).catch(() => undefined);
      return copied === 'missing'
        ? { result: 'waiting', reason: 'unavailable' }
        : { result: 'refused', reason: copied };
    }
    const sha256 = await storage.sha256(key, transferMs);
    return { result: 'verified', stored: { key, sha256 } };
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
 * A refused file: its slot is marked failed, but only while the slot still
 * holds the key that was checked (one statement, id and key together). A
 * retry from the pass may have moved the slot to a newer key meanwhile: then
 * the slot is left open for the newest key, and nothing about it changes.
 * Only the checked key's object is deleted (after, best effort; the orphan
 * sweep catches a miss), never a newer one. Returns the ids actually failed.
 */
export async function refuse(
  db: Database,
  storage: Storage,
  rows: PendingRow[],
  log?: { warn: (o: object, m: string) => void },
): Promise<Set<string>> {
  const failed = new Set<string>();
  if (!rows.length) return failed;
  const byOrg = new Map<string, PendingRow[]>();
  for (const r of rows) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r]);
  for (const [orgId, list] of byOrg) {
    const done = await withTenant(db, orgId, (tx) =>
      tx
        .updateTable('pending_uploads')
        .set({ state: 'failed', settled_at: new Date() })
        .where((eb) =>
          eb.or(
            list.map((r) => eb.and([eb('id', '=', r.id), eb('storage_key', '=', r.storage_key)])),
          ),
        )
        .where('state', 'in', ['issued', 'uploaded'])
        .returning('id')
        .execute(),
    );
    for (const d of done) failed.add(d.id);
  }
  for (const r of rows)
    await storage.delete(r.storage_key).catch((err: unknown) => {
      log?.warn({ err: (err as Error).name, uploadId: r.id }, 'refused upload: delete failed');
    });
  return failed;
}

/**
 * Step 4 begins here, inside the caller's transaction: takes the upload's row
 * lock and checks it is still open, before any row is written. A second
 * request naming the same upload waits for the first to commit, then finds it
 * attached and is refused with a 400 (never a unique-key 500).
 */
export async function lockOpenUpload(
  tx: TenantTx,
  uploadId: string,
  /** The key that was checked: only the slot's newest key is ever recorded. */
  checkedKey?: string,
): Promise<void> {
  if (!(await takeOpenUpload(tx, uploadId, checkedKey))) throw UPLOAD_USED();
}

/** lockOpenUpload's lock: false when the slot is no longer open (or holds a newer key). */
async function takeOpenUpload(tx: TenantTx, uploadId: string, checkedKey?: string) {
  // An UPDATE takes the row lock, and marks it submitted: from here a retry
  // can no longer issue a new PUT for it (it stays marked if this commits).
  const row = await tx
    .updateTable('pending_uploads')
    .set({ submitted_at: sql<Date>`coalesce(submitted_at, now())` })
    .where('id', '=', uploadId)
    .where('state', 'in', ['issued', 'uploaded'])
    .$if(checkedKey !== undefined, (q) => q.where('storage_key', '=', checkedKey ?? ''))
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

/*
 * A bill of lading's or a late document's slot names its booking or visit
 * from the moment it is issued, so the background verifier may record a sent
 * file before the page names it, or while the page is checking it. The page's
 * attach then finds the work done: it answers with the file on record, as if
 * it had recorded it itself, never "already used". Still one record per
 * upload: whoever takes the row lock first records it, the other records
 * nothing. (An iPhone carrier was told their bill of lading failed when the
 * verifier won by a few milliseconds; CI run 49400001457.)
 */

/** When the upload is no longer open: whether that is because it is on record for this owner. */
export async function recordedAlready(
  tx: TenantTx,
  uploadId: string,
  owns: (row: PendingRow) => boolean,
): Promise<boolean> {
  const [row] = await readPending(tx, [uploadId]);
  return row?.state === 'attached' && owns(row);
}

/**
 * Step 4 for a page's own attach, inside its transaction: 'open' when this
 * request holds the slot and records it now; 'recorded' when another
 * (the verifier) recorded it first. This request's own checked copy is then
 * no one's, and is listed for deletion. Otherwise refused, as lockOpenUpload.
 */
export async function lockForPageAttach(
  tx: TenantTx,
  row: Pick<PendingRow, 'id' | 'storage_key'>,
  confirmation: Confirmation,
): Promise<'open' | 'recorded'> {
  const verified = confirmation.result === 'verified';
  if (await takeOpenUpload(tx, row.id, verified ? row.storage_key : undefined)) return 'open';
  const [now] = await readPending(tx, [row.id]);
  if (now?.state !== 'attached') throw UPLOAD_USED();
  if (verified) await retireUploadedObject(tx, confirmation.stored.key);
  return 'recorded';
}

/**
 * Step 4, inside the caller's transaction: marks the upload attached to what
 * it became. Refuses (returns false) if another request attached it first, so
 * one upload never becomes two records.
 */
export async function markAttached(
  tx: TenantTx,
  uploadId: string,
  to: {
    documentId?: string;
    bookingFileId?: string;
    setupFormId?: string;
    paperFormDraftId?: string;
    safetyVideoId?: string;
    paperSheetId?: string;
    visitId?: string;
  },
): Promise<boolean> {
  const r = await tx
    .updateTable('pending_uploads')
    .set({
      state: 'attached',
      settled_at: new Date(),
      document_id: to.documentId ?? null,
      booking_file_id: to.bookingFileId ?? null,
      setup_form_id: to.setupFormId ?? null,
      paper_form_draft_id: to.paperFormDraftId ?? null,
      safety_video_id: to.safetyVideoId ?? null,
      paper_sheet_id: to.paperSheetId ?? null,
      ...(to.visitId ? { visit_id: to.visitId } : {}),
    })
    .where('id', '=', uploadId)
    .where('state', 'in', ['issued', 'uploaded'])
    .executeTakeFirst();
  return Number(r.numUpdatedRows) === 1;
}

export const UPLOAD_USED = () =>
  badRequest('That upload was already used or has expired. Choose the file again.');
