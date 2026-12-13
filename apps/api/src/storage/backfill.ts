// Moves files written before decision 0058 from Postgres to the bucket, one row
// at a time, gently. Run by hand (scripts/storage-backfill.ts), dry run unless
// told otherwise, only inside the night window, and stoppable at any row.
//
// Per row: read its id and size (no bytes); read its bytes in its own short
// transaction and let go of it; PUT to the bucket; HEAD and compare the size;
// read it all back through sha256 and compare with the row's own; only then
// app.move_to_storage, which refuses unless the sha256 is the row's. Any step
// failing leaves the row exactly as it was.
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { poolStats, type Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { StorageUnavailable } from './errors.ts';
import { newObjectKey } from './keys.ts';
import type { Storage } from './types.ts';

export type FileTable = 'documents' | 'booking_files';

export interface BackfillOptions {
  apply: boolean;
  batch: number;
  sleepMs: number;
  maxMinutes: number;
  /** America/Denver, e.g. { from: '02:00', to: '06:00' }. Null: any time (tests). */
  window: { from: string; to: string } | null;
  tables: FileTable[];
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** How long the breaker may stay open before the run gives up. */
  breakerGiveUpMs?: number;
}

export interface BackfillSummary {
  mode: 'dry-run' | 'apply';
  outsideWindow: boolean;
  paused: boolean;
  scanned: number;
  moved: number;
  skipped: number;
  failed: number;
  bytes: number;
  bytesMoved: number;
  stoppedBy: 'done' | 'paused' | 'time' | 'breaker' | 'window' | null;
}

interface Log {
  info: (obj: object, msg: string) => void;
  warn: (obj: object, msg: string) => void;
}

const MAX_SLEEP_MS = 10_000;

/** Minutes since midnight in Denver. */
function denverMinutes(at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Denver',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return Number(parts.hour) * 60 + Number(parts.minute);
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export function insideWindow(at: Date, window: { from: string; to: string }): boolean {
  const now = denverMinutes(at);
  const from = toMinutes(window.from);
  const to = toMinutes(window.to);
  return from <= to ? now >= from && now < to : now >= from || now < to;
}

/** The pause switch, read between every row. */
export async function setPaused(db: Database, paused: boolean): Promise<void> {
  await sql`
    INSERT INTO storage.backfill_state (id, paused) VALUES (true, ${paused})
    ON CONFLICT (id) DO UPDATE SET paused = EXCLUDED.paused, updated_at = now()`.execute(db);
}

async function readState(db: Database) {
  // The cursor's time as text: a JavaScript Date would drop its microseconds and
  // the next page would start one row early.
  const { rows } = await sql<{
    cursor_table: FileTable | null;
    cursor_at: string | null;
    cursor_id: string | null;
    paused: boolean;
  }>`SELECT cursor_table, cursor_at::text AS cursor_at, cursor_id, paused FROM storage.backfill_state WHERE id`.execute(
    db,
  );
  return rows[0] ?? { cursor_table: null, cursor_at: null, cursor_id: null, paused: false };
}

async function saveCursor(
  db: Database,
  table: FileTable,
  at: string | null,
  id: string | null,
  add: { scanned: number; moved: number; skipped: number; failed: number; bytes: number },
) {
  await sql`
    INSERT INTO storage.backfill_state (id, cursor_table, cursor_at, cursor_id, scanned, moved, skipped, failed, bytes_moved)
    VALUES (true, ${table}, ${at}::timestamptz, ${id}::uuid, ${add.scanned}, ${add.moved}, ${add.skipped}, ${add.failed}, ${add.bytes})
    ON CONFLICT (id) DO UPDATE SET
      cursor_table = EXCLUDED.cursor_table, cursor_at = EXCLUDED.cursor_at, cursor_id = EXCLUDED.cursor_id,
      scanned = backfill_state.scanned + EXCLUDED.scanned,
      moved = backfill_state.moved + EXCLUDED.moved,
      skipped = backfill_state.skipped + EXCLUDED.skipped,
      failed = backfill_state.failed + EXCLUDED.failed,
      bytes_moved = backfill_state.bytes_moved + EXCLUDED.bytes_moved,
      updated_at = now()`.execute(db);
}

interface Candidate {
  org_id: string;
  id: string;
  /** As text, microseconds kept (see readState). */
  uploaded_at: string;
  size_bytes: number;
}

const candidates = async (
  db: Database,
  table: FileTable,
  afterAt: string | null,
  afterId: string | null,
  limit: number,
) =>
  (
    await sql<Candidate>`
      SELECT org_id, id, uploaded_at::text AS uploaded_at, size_bytes
      FROM app.storage_backfill_candidates(${table}, ${afterAt}::timestamptz, ${afterId}::uuid, ${limit})`.execute(
      db,
    )
  ).rows;

/** One row: bytes up, checked twice, then the move. Returns why it did not move, or null. */
async function moveOne(
  db: Database,
  storage: Storage,
  table: FileTable,
  c: Candidate,
): Promise<{ moved: boolean; reason?: string; bytes: number }> {
  // The bytes, in a short transaction of their own, released before any bucket call.
  const row = await withTenant(db, c.org_id, async (tx) => {
    const r = await sql<{ data: Buffer | null; sha256: string; content_type: string }>`
      SELECT data, sha256, content_type FROM ${sql.table(table)} WHERE id = ${c.id}`.execute(tx);
    return r.rows[0];
  });
  if (!row?.data) return { moved: false, reason: 'already moved', bytes: 0 };
  const key = newObjectKey(c.org_id);
  try {
    await storage.put(key, row.data, row.content_type);
    const head = await storage.head(key);
    if (!head || head.size !== row.data.length) throw new Error('size differs after upload');
    const hash = createHash('sha256');
    for await (const chunk of await storage.getStream(key)) hash.update(chunk as Buffer);
    if (hash.digest('hex') !== row.sha256) throw new Error('sha256 differs after upload');
  } catch (err) {
    await storage.delete(key).catch(() => undefined);
    throw err;
  }
  const moved = await sql<{ moved: boolean }>`
    SELECT app.move_to_storage(${table}, ${c.id}::uuid, ${key}, ${row.sha256}) AS moved`.execute(
    db,
  );
  if (!moved.rows[0]?.moved) {
    await storage.delete(key).catch(() => undefined);
    return { moved: false, reason: 'moved meanwhile', bytes: 0 };
  }
  return { moved: true, bytes: row.data.length };
}

export async function runBackfill(
  db: Database,
  storage: Storage,
  log: Log,
  o: BackfillOptions,
): Promise<BackfillSummary> {
  const now = o.now ?? (() => new Date());
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const summary: BackfillSummary = {
    mode: o.apply ? 'apply' : 'dry-run',
    outsideWindow: false,
    paused: false,
    scanned: 0,
    moved: 0,
    skipped: 0,
    failed: 0,
    bytes: 0,
    bytesMoved: 0,
    stoppedBy: null,
  };

  if (!o.apply) {
    // Counts rows and bytes, a page of ids and sizes at a time. Touches nothing.
    for (const table of o.tables) {
      let at: string | null = null;
      let id: string | null = null;
      for (;;) {
        const page = await candidates(db, table, at, id, 500);
        if (!page.length) break;
        summary.scanned += page.length;
        summary.bytes += page.reduce((n, c) => n + c.size_bytes, 0);
        const last = page.at(-1);
        at = last?.uploaded_at ?? null;
        id = last?.id ?? null;
      }
    }
    summary.stoppedBy = 'done';
    return summary;
  }

  if (o.window && !insideWindow(now(), o.window)) {
    summary.outsideWindow = true;
    return summary;
  }
  const started = now().getTime();
  let sleepMs = o.sleepMs;
  let breakerOpenSince: number | null = null;
  const giveUp = o.breakerGiveUpMs ?? 5 * 60_000;

  for (const table of o.tables) {
    const state = await readState(db);
    let at = state.cursor_table === table ? state.cursor_at : null;
    let id = state.cursor_table === table ? state.cursor_id : null;
    for (;;) {
      const page = await candidates(db, table, at, id, o.batch);
      if (!page.length) {
        // The table is done: the next run starts it again (rows that failed are retried).
        await saveCursor(db, table, null, null, {
          scanned: 0,
          moved: 0,
          skipped: 0,
          failed: 0,
          bytes: 0,
        });
        break;
      }
      for (const c of page) {
        if ((await readState(db)).paused) {
          summary.paused = true;
          summary.stoppedBy = 'paused';
          return summary;
        }
        if (now().getTime() - started > o.maxMinutes * 60_000) {
          summary.stoppedBy = 'time';
          return summary;
        }
        if (o.window && !insideWindow(now(), o.window)) {
          summary.stoppedBy = 'window';
          return summary;
        }
        // Back off while the bucket is failing or the database is busy.
        const breaker = storage.stats().breaker;
        if (breaker === 'open') {
          breakerOpenSince ??= now().getTime();
          if (now().getTime() - breakerOpenSince > giveUp) {
            summary.stoppedBy = 'breaker';
            return summary;
          }
        } else breakerOpenSince = null;
        if (breaker === 'open' || poolStats(db).waiting > 0)
          sleepMs = Math.min(sleepMs * 2, MAX_SLEEP_MS);
        else sleepMs = o.sleepMs;
        if (breaker === 'open') {
          await sleep(sleepMs);
          continue;
        }

        summary.scanned++;
        const add = { scanned: 1, moved: 0, skipped: 0, failed: 0, bytes: 0 };
        try {
          const r = await moveOne(db, storage, table, c);
          if (r.moved) {
            summary.moved++;
            summary.bytesMoved += r.bytes;
            add.moved = 1;
            add.bytes = r.bytes;
          } else {
            summary.skipped++;
            add.skipped = 1;
          }
        } catch (err) {
          summary.failed++;
          add.failed = 1;
          // The id and why; never the content.
          log.warn(
            {
              storage: 'backfill',
              table,
              id: c.id,
              reason: err instanceof StorageUnavailable ? err.reason : (err as Error).message,
            },
            'backfill: row left as it was',
          );
        }
        at = c.uploaded_at;
        id = c.id;
        await saveCursor(db, table, at, id, add);
        await sleep(sleepMs);
      }
    }
  }
  summary.stoppedBy = 'done';
  return summary;
}
