// The nightly retention job never fails silently (decision 0021, addendum): a
// purge that errors is logged at error level with the function's name, and
// the other retention step still runs. In a database of its own, where the
// purge is made to fail on purpose.
import type pg from 'pg';
import type { FastifyBaseLogger } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { MemoryTransport } from '../../src/email/transport.ts';
import { startJobs } from '../../src/jobs.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { isolatedDatabase } from '../support/isolated.ts';

isolatedDatabase('retention_job');

let db: Database;
let admin: pg.Client;
beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  // This database only: a purge that fails, as a broken one would.
  await admin.query(`
    CREATE OR REPLACE FUNCTION app.purge_expired_records() RETURNS int
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'purge broke on purpose'; END $$`);
});
afterAll(async () => {
  await admin.end();
  await db.destroy();
});

interface Entry {
  level: 'info' | 'error';
  data: Record<string, unknown>;
  msg: string;
}

function recordingLog(entries: Entry[]): FastifyBaseLogger {
  const at = (level: Entry['level']) => (data: unknown, msg?: string) => {
    entries.push({ level, data: (data ?? {}) as Record<string, unknown>, msg: msg ?? '' });
  };
  const noop = () => undefined;
  const log = {
    info: at('info'),
    error: at('error'),
    warn: noop,
    debug: noop,
    trace: noop,
    fatal: noop,
    silent: noop,
    level: 'info',
    child: () => log,
  };
  return log;
}

describe('retention job', () => {
  it('a failing purge is logged at error level with its name, and the other step still runs', async () => {
    const entries: Entry[] = [];
    const jobs = startJobs(db, new MemoryTransport(), recordingLog(entries), {
      billingEnabled: false,
      publicUrl: 'http://localhost:5173',
    });
    try {
      for (let i = 0; i < 100 && !entries.some((e) => e.msg === 'retention applied'); i++)
        await new Promise((r) => setTimeout(r, 50));
    } finally {
      jobs.stop();
    }
    const failed = entries.find(
      (e) => e.level === 'error' && e.data.fn === 'app.purge_expired_records',
    );
    expect(failed?.msg).toBe('retention: app.purge_expired_records() failed');
    expect(String(failed?.data.err)).toContain('purge broke on purpose');
    // The site deletions ran all the same.
    const applied = entries.find((e) => e.msg === 'retention applied');
    // The site deletions, the previous-system files' purge (decision 0060) and
    // the paper sheets' purge (decision 0087) ran all the same.
    expect(applied?.data).toEqual({
      visitsPurged: null,
      previousRecordsPurged: 0,
      paperSheetsPurged: 0,
      sitesDeleted: 0,
    });
  });
});
