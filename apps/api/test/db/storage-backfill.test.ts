// The backfill (decision 0058) against an S3-compatible server in this
// process: 20 rows of mixed sizes, one of 8 MB and one whose upload comes back
// corrupted. Dry run changes nothing; a real run moves every good row after
// checking size and sha256, nulls its bytes, and leaves the corrupted one as it
// was; pause stops it between rows and resume carries on from the cursor; a
// second run is a no-op; outside the window it does nothing.
import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { runBackfill, setPaused, type BackfillOptions } from '../../src/storage/backfill.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { adminClient, createOrg, runtimeDatabase } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';

// The backfill reads across every organization.
isolatedDatabase('storage_backfill');

let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let storage: Storage;
const log = { info: () => undefined, warn: () => undefined };
const warnings: object[] = [];
const recording = { info: () => undefined, warn: (o: object) => warnings.push(o) };

const EIGHT_MB = 8 * 1024 * 1024;
const CORRUPT_SIZE = 77_777;

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  const real = s3Storage(settingsFor(mock), log);
  // A bucket that hands back a different byte for one file: the sha256 check must catch it.
  storage = {
    ...real,
    put: async (key, body, type) => {
      if (body.length === CORRUPT_SIZE) {
        const bad = Buffer.from(body);
        bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 0xff;
        return real.put(key, bad, type);
      }
      return real.put(key, body, type);
    },
  };
});
afterAll(async () => {
  await mock.close();
  await admin.end();
  await db.destroy();
});

const options = (over: Partial<BackfillOptions> = {}): BackfillOptions => ({
  apply: true,
  batch: 5,
  sleepMs: 0,
  maxMinutes: 30,
  window: null,
  tables: ['documents', 'booking_files'],
  sleep: () => Promise.resolve(),
  ...over,
});

const pdf = (size: number) => {
  const b = Buffer.alloc(size, 0x41);
  b.write('%PDF-1.7\n');
  return b;
};

/** 20 rows across two organizations and both tables: sizes from 1 KB to 8 MB, one corrupted. */
async function seed(): Promise<{ id: string; table: string; sha: string; size: number }[]> {
  await admin.query('SET session_replication_role = replica');
  await admin.query(
    'DELETE FROM documents; DELETE FROM booking_files; DELETE FROM storage.backfill_state',
  );
  await admin.query('SET session_replication_role = DEFAULT');
  const sizes = [
    1024,
    2048,
    4096,
    10_000,
    50_000,
    100_000,
    250_000,
    500_000,
    1_000_000,
    2_000_000,
    3_000_000,
    4_000_000,
    5_000_000,
    6_000_000,
    7_000_000,
    EIGHT_MB,
    CORRUPT_SIZE,
    3000,
    9000,
    20_000,
  ];
  const orgs = [await createOrg(db), await createOrg(db)];
  const rows = [];
  for (const [i, size] of sizes.entries()) {
    const orgId = orgs[i % 2] ?? '';
    const data = pdf(size);
    const sha = createHash('sha256').update(data).digest('hex');
    const table = i % 4 === 3 ? 'booking_files' : 'documents';
    const id = await withTenant(db, orgId, async (tx) => {
      if (table === 'booking_files') {
        await FACTORIES.booking_files(tx, orgId);
        const b = await tx
          .selectFrom('booking_files')
          .select('booking_id')
          .orderBy('uploaded_at', 'desc')
          .executeTakeFirstOrThrow();
        const r = await tx
          .insertInto('booking_files')
          .values({
            org_id: orgId,
            booking_id: b.booking_id,
            content_type: 'application/pdf',
            data,
            sha256: sha,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return r.id;
      }
      const person = await tx
        .insertInto('people')
        .values({ org_id: orgId, first_name: 'P', last_name: String(i) })
        .returning('id')
        .executeTakeFirstOrThrow();
      const r = await tx
        .insertInto('documents')
        .values({
          org_id: orgId,
          person_id: person.id,
          kind: 'insurance',
          expires_on: '2030-01-01',
          content_type: 'application/pdf',
          data,
          sha256: sha,
          token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return r.id;
    });
    rows.push({ id, table, sha, size });
  }
  // The factory's own booking files (tiny PDFs, stored sha256 random) are not part of the 20.
  await admin.query('SET session_replication_role = replica');
  await admin.query(`DELETE FROM booking_files WHERE NOT (id = ANY($1::uuid[]))`, [
    rows.map((r) => r.id),
  ]);
  await admin.query('SET session_replication_role = DEFAULT');
  return rows;
}

const state = async () =>
  (
    await admin.query<{
      id: string;
      data_null: boolean;
      storage_key: string | null;
      size_bytes: number | null;
    }>(
      `SELECT id, data IS NULL AS data_null, storage_key, size_bytes FROM documents
       UNION ALL SELECT id, data IS NULL, storage_key, size_bytes FROM booking_files`,
    )
  ).rows;

beforeEach(() => {
  warnings.length = 0;
});

describe('storage backfill', () => {
  it('dry run counts rows and bytes and changes nothing', async () => {
    const rows = await seed();
    const before = await state();
    const objects = mock.objects.size;
    const s = await runBackfill(db, storage, log, options({ apply: false }));
    expect(s).toMatchObject({ mode: 'dry-run', scanned: 20, moved: 0 });
    expect(s.bytes).toBe(rows.reduce((n, r) => n + r.size, 0));
    expect(await state()).toEqual(before);
    expect(mock.objects.size).toBe(objects);
    expect((await admin.query('SELECT * FROM storage.backfill_state')).rows).toEqual([]);
  }, 60_000);

  it('moves every good row after checking size and sha256; the corrupted one stays as it was', async () => {
    const rows = await seed();
    const s = await runBackfill(db, storage, recording, options());
    expect(s).toMatchObject({ mode: 'apply', scanned: 20, moved: 19, failed: 1, skipped: 0 });
    expect(s.bytesMoved).toBe(
      rows.filter((r) => r.size !== CORRUPT_SIZE).reduce((n, r) => n + r.size, 0),
    );
    const after = await state();
    for (const r of rows) {
      const row = after.find((a) => a.id === r.id);
      if (r.size === CORRUPT_SIZE) {
        expect(row).toMatchObject({ data_null: false, storage_key: null });
        continue;
      }
      expect(row).toMatchObject({ data_null: true, size_bytes: r.size });
      const obj = mock.objects.get(row?.storage_key ?? '');
      expect(
        createHash('sha256')
          .update(obj?.body ?? Buffer.alloc(0))
          .digest('hex'),
      ).toBe(r.sha);
    }
    // The failure is logged by id and reason, nothing of the file; no stray object left.
    const corrupted = rows.find((r) => r.size === CORRUPT_SIZE);
    expect(warnings).toEqual([
      expect.objectContaining({ id: corrupted?.id, reason: 'sha256 differs after upload' }),
    ]);
    expect([...mock.objects.values()].some((o) => o.body.length === CORRUPT_SIZE)).toBe(false);
  }, 120_000);

  it('a second run is a no-op for what moved; the failed row is tried again, untouched', async () => {
    const s = await runBackfill(db, storage, log, options());
    expect(s).toMatchObject({ moved: 0, failed: 1, scanned: 1 });
  }, 60_000);

  it('pause stops it between rows; resume carries on from the cursor', async () => {
    await seed();
    let rowsDone = 0;
    const first = await runBackfill(
      db,
      storage,
      log,
      options({
        sleep: async () => {
          if (++rowsDone === 3) await setPaused(db, true);
        },
      }),
    );
    expect(first).toMatchObject({ paused: true, stoppedBy: 'paused', scanned: 3 });
    // Paused: a new run does nothing either.
    expect(await runBackfill(db, storage, log, options())).toMatchObject({
      scanned: 0,
      stoppedBy: 'paused',
    });
    await setPaused(db, false);
    const second = await runBackfill(db, storage, log, options());
    expect(second.scanned).toBe(17);
    expect(first.moved + second.moved).toBe(19);
  }, 120_000);

  it('outside the window it exits having done nothing', async () => {
    await seed();
    const before = await state();
    const noon = new Date('2026-12-12T19:00:00Z'); // 12:00 in Denver
    const s = await runBackfill(
      db,
      storage,
      log,
      options({ window: { from: '02:00', to: '06:00' }, now: () => noon }),
    );
    expect(s).toMatchObject({ outsideWindow: true, scanned: 0, moved: 0 });
    expect(await state()).toEqual(before);
    const night = new Date('2026-12-12T10:00:00Z'); // 03:00 in Denver
    expect(
      (
        await runBackfill(
          db,
          storage,
          log,
          options({ window: { from: '02:00', to: '06:00' }, now: () => night, maxMinutes: 1 }),
        )
      ).outsideWindow,
    ).toBe(false);
  }, 120_000);

  it('gives up when the breaker stays open, touching nothing', async () => {
    await seed();
    const before = await state();
    const open = { ...storage, stats: () => ({ ...storage.stats(), breaker: 'open' as const }) };
    let t = Date.now();
    const s = await runBackfill(db, open, log, options({ now: () => new Date((t += 60_000)) }));
    expect(s).toMatchObject({ stoppedBy: 'breaker', moved: 0 });
    expect(await state()).toEqual(before);
  }, 60_000);
});
