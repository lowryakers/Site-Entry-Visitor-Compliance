// The bucket's background work (decision 0058). Each step takes its rows in one
// short statement (a lease, so several instances never work the same row),
// then calls the bucket with no transaction open, then records the result in
// another short transaction. A bucket that is down only means the work waits.
import { sql } from 'kysely';
import type { DocumentKind } from '@app/shared';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { hashToken, newToken } from '../domain/tokens.ts';
import { insertLateDocument, siteToday, type DocumentType } from '../domain/documents.ts';
import { insertBillOfLading } from '../domain/scheduling.ts';
import {
  confirmUpload,
  lockOpenUpload,
  markAttached,
  openPending,
  refuse,
  retireUploadedObject,
  type PendingRow,
  type StoredCopy,
} from '../domain/uploads.ts';
import { StorageUnavailable } from './errors.ts';
import { orgOfKey } from './keys.ts';
import type { Storage } from './types.ts';

export interface JobLog {
  info: (obj: object, msg: string) => void;
  warn: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
}

/**
 * The rows an upload becomes, once the bucket has confirmed it: always the
 * checked copy and the server's SHA-256, and the uploaded object retired in the
 * same transaction.
 */
async function attach(db: Database, row: PendingRow, copy: StoredCopy): Promise<boolean> {
  const stored = () => ({
    key: copy.key,
    size: row.size_bytes,
    sha256: copy.sha256,
    contentType: row.content_type as DocumentType,
  });
  return withTenant(db, row.org_id, async (tx) => {
    const attached = await record(tx);
    if (attached) await retireUploadedObject(tx, row.storage_key);
    return attached;
  });

  async function record(tx: TenantTx): Promise<boolean> {
    // A retry from the pass may have moved the slot to a newer key since this
    // one was checked: then nothing is recorded, and the next run checks that.
    const current = await tx
      .selectFrom('pending_uploads')
      .select('storage_key')
      .where('id', '=', row.id)
      .executeTakeFirst();
    if (current?.storage_key !== row.storage_key) return false;
    await lockOpenUpload(tx, row.id, row.storage_key);
    if (row.scope === 'booking' && row.booking_id) {
      const bookingFileId = await insertBillOfLading(
        tx,
        { id: row.booking_id, org_id: row.org_id },
        { stored: stored() },
      );
      return markAttached(tx, row.id, { bookingFileId });
    }
    if (!row.visit_id || !row.expires_on) return false;
    const visit = await tx
      .selectFrom('visits')
      .select(['id', 'person_id', 'location_id'])
      .where('id', '=', row.visit_id)
      .executeTakeFirstOrThrow();
    if (row.scope === 'late' && row.added_by) {
      const documentId = await insertLateDocument(
        tx,
        { orgId: row.org_id, userId: row.added_by },
        visit,
        row.kind as DocumentKind,
        row.expires_on,
        { stored: stored() },
      );
      return markAttached(tx, row.id, { documentId });
    }
    // Given at sign-in, confirmed now: recorded as given at sign-in. The
    // visitor's phone never received a token for it, so none is kept.
    const today = await siteToday(tx, visit.location_id);
    const document = await tx
      .insertInto('documents')
      .values({
        org_id: row.org_id,
        person_id: visit.person_id,
        kind: row.kind,
        expires_on: row.expires_on,
        content_type: row.content_type,
        storage_key: copy.key,
        size_bytes: row.size_bytes,
        sha256: copy.sha256,
        token_hash: hashToken(newToken()),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('visit_documents')
      .values({
        org_id: row.org_id,
        visit_id: visit.id,
        document_id: document.id,
        current: row.expires_on >= today,
      })
      .execute();
    if (!(await markAttached(tx, row.id, { documentId: document.id })))
      throw new Error('upload settled meanwhile');
    return true;
  }
}

export interface VerifyResult {
  claimed: number;
  attached: number;
  waiting: number;
  refused: number;
}

/**
 * Every minute: uploads a visit or booking waits on, 20 at a time. Also marks
 * overdue ones failed or expired (in the claim itself) and lists their objects
 * for deletion.
 */
export async function verifyPendingUploads(
  db: Database,
  storage: Storage,
  log: JobLog,
  limit = 20,
): Promise<VerifyResult> {
  const result: VerifyResult = { claimed: 0, attached: 0, waiting: 0, refused: 0 };
  if (storage.mode !== 'direct') return result;
  const claimed = await sql<{
    org_id: string;
    id: string;
  }>`SELECT * FROM app.claim_pending_uploads(${limit})`.execute(db);
  result.claimed = claimed.rows.length;
  for (const c of claimed.rows) {
    const [row] = await withTenant(db, c.org_id, (tx) => openPending(tx, [c.id]));
    if (!row) continue;
    const confirmation = await confirmUpload(storage, row);
    if (confirmation.result === 'waiting') {
      result.waiting++;
      if (confirmation.reason === 'unavailable' && storage.stats().breaker === 'open') break;
      continue;
    }
    if (confirmation.result === 'refused') {
      // Failed only if the slot still holds the key that was checked; if a
      // retry moved it, the newest key waits for the next run (Lowry, Dec 13).
      if ((await refuse(db, storage, [row], log)).has(row.id)) result.refused++;
      else result.waiting++;
      continue;
    }
    try {
      if (await attach(db, row, confirmation.stored)) result.attached++;
    } catch (err) {
      log.error({ err, uploadId: row.id }, 'storage verifier: attaching an upload failed');
    }
  }
  if (result.claimed) log.info({ storage: 'verifier', ...result }, 'storage verifier ran');
  return result;
}

/**
 * The tables whose rows hold a bucket object for good: a key one of them holds
 * is never deleted. Every table with a storage_key column is here, or is
 * pending_uploads (checked in test/invariants/storage-keys.test.ts), so a
 * table added later cannot have its objects swept away.
 */
export const RECORD_KEY_TABLES = [
  'documents',
  'booking_files',
  'setup_forms',
  'paper_form_drafts',
  // The site's safety video (decision 0089).
  'safety_videos',
  'paper_sheets',
] as const;

/** Whether a row still points at the key: then it must never be deleted. */
async function stillReferenced(db: Database, key: string): Promise<boolean> {
  const orgId = orgOfKey(key);
  if (!orgId) return false;
  return withTenant(db, orgId, async (tx) => {
    // count(*) is a bigint: pg hands it over as text.
    const { rows } = await sql<{ n: string }>`
      SELECT ${sql.join(
        RECORD_KEY_TABLES.map(
          (t) => sql`(SELECT count(*) FROM ${sql.table(t)} WHERE storage_key = ${key})`,
        ),
        sql` + `,
      )} AS n`.execute(tx);
    return Number(rows[0]?.n ?? 0) > 0;
  });
}

export interface DeletionResult {
  claimed: number;
  deleted: number;
  failed: number;
}

/**
 * Every five minutes: objects the purge listed, 50 at a time. A missing object
 * counts as deleted; running it twice is harmless. A key a document or booking
 * file still holds is never deleted (a guard; the purge never lists one).
 */
export async function processDeletions(
  db: Database,
  storage: Storage,
  log: JobLog,
  limit = 50,
): Promise<DeletionResult> {
  const result: DeletionResult = { claimed: 0, deleted: 0, failed: 0 };
  if (storage.mode !== 'direct') return result;
  const claimed = await sql<{ id: string; storage_key: string }>`
    UPDATE storage.deletions d
       SET claimed_until = now() + interval '5 minutes', attempts = d.attempts + 1
     WHERE d.id IN (
       SELECT id FROM storage.deletions
        WHERE deleted_at IS NULL AND (claimed_until IS NULL OR claimed_until < now())
        ORDER BY id LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
    RETURNING d.id, d.storage_key`.execute(db);
  result.claimed = claimed.rows.length;
  for (const d of claimed.rows) {
    try {
      if (await stillReferenced(db, d.storage_key)) {
        log.warn({ storage: 'deletions', id: d.id }, 'storage deletion skipped: still referenced');
      } else {
        await storage.delete(d.storage_key);
        result.deleted++;
      }
      await sql`UPDATE storage.deletions SET deleted_at = now() WHERE id = ${d.id}`.execute(db);
    } catch (err) {
      result.failed++;
      if (err instanceof StorageUnavailable) {
        // Left for the next run once the lease ends; stop hammering a bucket that is down.
        if (err.reason === 'breaker_open') break;
        continue;
      }
      log.error({ err, id: d.id }, 'storage deletion failed');
    }
  }
  if (result.claimed) log.info({ storage: 'deletions', ...result }, 'storage deletions ran');
  return result;
}

export interface SweepOptions {
  /** Only count; delete nothing. */
  dryRun: boolean;
  /** Most objects deleted in one run. */
  maxDeletes?: number;
  /** Objects younger than this are never touched (an upload may be on its way). */
  minAgeMs?: number;
  pageSize?: number;
  now?: Date;
}

export interface SweepResult {
  listed: number;
  orphans: number;
  deleted: number;
  /** Keys not of this app's form (<org>/<uuid>): never deleted, only counted. */
  foreign: number;
  capped: boolean;
}

/**
 * Nightly (02:30 America/Denver): objects older than a day with no row in
 * RECORD_KEY_TABLES or pending_uploads are deleted, a page of 1000 keys
 * at a time, at most 5000 a run. Each key names its organization, so the check
 * runs as that organization, under its own row-level security.
 */
export async function sweepOrphans(
  db: Database,
  storage: Storage,
  log: JobLog,
  o: SweepOptions,
): Promise<SweepResult> {
  const result: SweepResult = { listed: 0, orphans: 0, deleted: 0, foreign: 0, capped: false };
  if (storage.mode !== 'direct') return result;
  const maxDeletes = o.maxDeletes ?? 5000;
  const cutoff = (o.now ?? new Date()).getTime() - (o.minAgeMs ?? 24 * 3_600_000);
  let next: string | undefined;
  do {
    const page = await storage.list('', next, o.pageSize ?? 1000);
    next = page.next;
    result.listed += page.objects.length;
    const byOrg = new Map<string, string[]>();
    for (const obj of page.objects) {
      if (obj.lastModified.getTime() > cutoff) continue;
      const orgId = orgOfKey(obj.key);
      if (!orgId) {
        result.foreign++;
        continue;
      }
      byOrg.set(orgId, [...(byOrg.get(orgId) ?? []), obj.key]);
    }
    for (const [orgId, keys] of byOrg) {
      const known = await withTenant(db, orgId, async (tx) => {
        const { rows } = await sql<{ storage_key: string }>`${sql.join(
          [...RECORD_KEY_TABLES, 'pending_uploads'].map(
            (t) => sql`SELECT storage_key FROM ${sql.table(t)} WHERE storage_key = ANY (${keys})`,
          ),
          sql` UNION `,
        )}`.execute(tx);
        return new Set(rows.map((r) => r.storage_key));
      });
      for (const key of keys) {
        if (known.has(key)) continue;
        result.orphans++;
        if (o.dryRun) continue;
        if (result.deleted >= maxDeletes) {
          result.capped = true;
          continue;
        }
        await storage.delete(key);
        result.deleted++;
      }
    }
  } while (next);
  log.info({ storage: 'sweep', dryRun: o.dryRun, ...result }, 'storage orphan sweep ran');
  return result;
}

/** The sweep's night: 02:30 America/Denver or later, once per Denver date. */
export function sweepNight(now: Date): string | null {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Denver',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  if (minutes < 150) return null;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Runs the sweep once a night, on one instance: the first to claim the night's row. */
export async function nightlySweep(
  db: Database,
  storage: Storage,
  log: JobLog,
  o: { dryRun: boolean; now?: Date },
): Promise<SweepResult | null> {
  if (storage.mode !== 'direct') return null;
  const night = sweepNight(o.now ?? new Date());
  if (!night) return null;
  const claimed = await sql<{ night: string }>`
    INSERT INTO storage.sweeps (night) VALUES (${night}::date)
    ON CONFLICT (night) DO NOTHING RETURNING night`.execute(db);
  if (!claimed.rows.length) return null;
  const result = await sweepOrphans(db, storage, log, { dryRun: o.dryRun });
  await sql`UPDATE storage.sweeps SET finished_at = now(), listed = ${result.listed}, deleted = ${result.deleted}
            WHERE night = ${night}::date`.execute(db);
  return result;
}
