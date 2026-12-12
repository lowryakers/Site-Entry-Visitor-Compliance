// The demo's abuse caps (decision 0049): per address, 20 check-ins a day, kept
// only in memory (addresses are never stored); and 500 demo visits a day in
// all, counted from the database. The day is the demo site's (America/Denver).
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { HttpError } from '../http/http-error.ts';

export const DEMO_PER_ADDRESS_PER_DAY = 20;
export const DEMO_VISITS_PER_DAY = 500;

const dayOf = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(at);

export const demoBusy = () =>
  new HttpError(
    429,
    'demo_busy',
    'The demo is busy right now. Try again tomorrow, or start a free trial.',
  );

export function demoCaps(db: Database, perAddress = DEMO_PER_ADDRESS_PER_DAY) {
  let day = dayOf(new Date());
  const counts = new Map<string, number>();
  return {
    /** Counts this check-in against its address, or refuses it. */
    async take(address: string, now = new Date()): Promise<void> {
      const today = dayOf(now);
      if (today !== day) {
        day = today;
        counts.clear();
      }
      const n = counts.get(address) ?? 0;
      if (n >= perAddress) throw demoBusy();
      const { rows } = await sql<{ n: number }>`SELECT app.demo_visits_today() AS n`.execute(db);
      if ((rows[0]?.n ?? 0) >= DEMO_VISITS_PER_DAY) throw demoBusy();
      counts.set(address, n + 1);
    },
  };
}
