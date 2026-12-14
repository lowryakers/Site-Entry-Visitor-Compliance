// INVARIANT: every table whose rows point at bucket objects (a storage_key
// column) is known to the deletion job and the nightly orphan sweep (decision
// 0058). A table they did not know about would have its objects deleted a day
// after upload. Covers tables added later without anyone listing them here.
import type pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { RECORD_KEY_TABLES } from '../../src/storage/jobs.ts';
import { ownerClient } from '../support/db.ts';

let owner: pg.Client;
beforeAll(async () => {
  owner = await ownerClient();
});
afterAll(async () => {
  await owner.end();
});

it('the bucket jobs know every table that holds an object key', async () => {
  const { rows } = await owner.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'storage_key'
      ORDER BY table_name`,
  );
  // pending_uploads holds keys on their way; the sweep spares them, the
  // deletion job does not (a superseded key is listed on purpose).
  expect(rows.map((r) => r.table_name)).toEqual([...RECORD_KEY_TABLES, 'pending_uploads'].sort());
});
