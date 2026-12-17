// Our own check-in record (decision 0075): per site, per day (UTC), check-ins
// started, finished, and answers to a visitor's phone that were a server error.
//
// Counting never touches a check-in's own path. An answer adds one to a
// number in memory as it goes out (onSend, no I/O), and a timer writes the
// sums about once a minute: one upsert per site per day, in that site's own
// tenant transaction. A failing request therefore costs no extra write, and a
// slow or failing database delays the counts, never a visitor. Sums that could
// not be written are kept and tried again with the next ones. What is lost is
// at most the last minute of counts if the process dies.
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyBaseLogger } from 'fastify';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** The route a check-in is sent to: each answer from it is one check-in started (decision 0075). */
    checkInStart?: true;
  }
  interface FastifyRequest {
    /** Set once the visit is saved: this check-in finished (decision 0075). */
    checkInFinished?: true;
    /** Stopped at the screening questions (decision 0091): a check-in started, never sent on. */
    checkInStopped?: true;
  }
}

/** How often the sums are written. */
export const FLUSH_EVERY_MS = 60_000;

interface Sums {
  orgId: string;
  locationId: string;
  day: string;
  started: number;
  finished: number;
  errors: number;
}

export interface CheckInCounter {
  /** Called on every answer (onSend): adds to the sums in memory. Never throws. */
  count: (request: FastifyRequest, reply: FastifyReply) => void;
  /** Writes the sums so far. Safe to call at any time; what fails is kept for the next. */
  flush: () => Promise<void>;
  /** Stops the timer and writes what is left. */
  close: () => Promise<void>;
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

export function checkInCounter(
  db: Database,
  log: FastifyBaseLogger,
  options: { now?: () => Date; flushEveryMs?: number } = {},
): CheckInCounter {
  const now = options.now ?? (() => new Date());
  let pending = new Map<string, Sums>();
  let flushing: Promise<void> | null = null;

  const add = (s: Omit<Sums, 'started' | 'finished' | 'errors'>, by: Partial<Sums>) => {
    const key = `${s.orgId}|${s.locationId}|${s.day}`;
    const row = pending.get(key) ?? { ...s, started: 0, finished: 0, errors: 0 };
    row.started += by.started ?? 0;
    row.finished += by.finished ?? 0;
    row.errors += by.errors ?? 0;
    pending.set(key, row);
  };

  const count = (request: FastifyRequest, reply: FastifyReply) => {
    const entry = request.entry;
    // A phone or kiosk whose site we know, and never the demo site.
    if (!entry || entry.demo) return;
    const start =
      request.routeOptions.config.checkInStart === true || request.checkInStopped === true;
    const finished = request.checkInFinished === true;
    // A saved visit is finished even if something after it failed; otherwise a
    // 500 or above is an error of ours. A refusal by the site's own rules (a
    // screening answer, a missing document) is neither: started, not finished.
    const error = !finished && reply.statusCode >= 500;
    if (!start && !error) return;
    add(
      { orgId: entry.orgId, locationId: entry.locationId, day: utcDay(now()) },
      { started: start ? 1 : 0, finished: start && finished ? 1 : 0, errors: error ? 1 : 0 },
    );
  };

  const write = async () => {
    if (!pending.size) return;
    const batch = pending;
    pending = new Map();
    const byOrg = new Map<string, Sums[]>();
    for (const row of batch.values()) byOrg.set(row.orgId, [...(byOrg.get(row.orgId) ?? []), row]);
    for (const [orgId, rows] of byOrg) {
      try {
        await withTenant(db, orgId, (tx) =>
          tx
            .insertInto('check_in_counts')
            .values(
              rows.map((r) => ({
                org_id: r.orgId,
                location_id: r.locationId,
                day: r.day,
                started: r.started,
                finished: r.finished,
                errors: r.errors,
              })),
            )
            .onConflict((oc) =>
              oc.columns(['org_id', 'location_id', 'day']).doUpdateSet({
                started: sql`check_in_counts.started + excluded.started`,
                finished: sql`check_in_counts.finished + excluded.finished`,
                errors: sql`check_in_counts.errors + excluded.errors`,
                updated_at: sql`now()`,
              }),
            )
            .execute(),
        );
      } catch (err) {
        // Kept for the next write. Sums of counts: nothing about a visitor to log.
        for (const r of rows) add(r, r);
        log.warn({ err, sites: rows.length }, 'check-in counts not written; kept for the next try');
      }
    }
  };

  const flush = async () => {
    // One write at a time: a second call waits for the first, then writes
    // whatever arrived meanwhile.
    while (flushing) await flushing;
    flushing = write().finally(() => {
      flushing = null;
    });
    await flushing;
  };

  const timer = setInterval(() => void flush(), options.flushEveryMs ?? FLUSH_EVERY_MS);
  timer.unref();

  return {
    count: (request, reply) => {
      try {
        count(request, reply);
      } catch (err) {
        log.warn({ err }, 'check-in count skipped');
      }
    },
    flush,
    close: async () => {
      clearInterval(timer);
      await flush();
    },
  };
}
