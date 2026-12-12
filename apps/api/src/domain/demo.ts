// The live "try a check-in" demo (decision 0049): one made-up site, built from
// the food pack at start-up when DEMO_ENABLED is on. It has no users, so nobody
// signs in to it; it is marked is_demo through a definer function, which the
// database's triggers then hold to: no email, no user, no billing, no deletion.
import { sql } from 'kysely';
import type { Pack } from '@app/shared';
import type { Database } from '../db/database.ts';
import { createCustomer } from './setup.ts';

/** The demo's QR token: a public value by design, printed behind /try. */
export const DEMO_ENTRY_TOKEN = 'demo_sample_foods_entry';
export const DEMO_PACK = 'food_plant';
export const DEMO_SITE = {
  organizationName: 'Sample Foods Plant',
  locationName: 'Main plant',
  timezone: 'America/Denver',
  host: { name: 'Jordan Lee (sample host)', email: 'host@example.invalid' },
} as const;

/**
 * Makes the demo site if there is none. Idempotent and safe to run from two
 * instances at once (an advisory lock). An existing demo is left as it is: it
 * does not follow later changes to the pack (decision 0049).
 */
export async function ensureDemoSite(
  db: Database,
  packs: ReadonlyMap<string, Pack>,
): Promise<{ orgId: string; created: boolean }> {
  return db.connection().execute(async (conn) => {
    await sql`SELECT pg_advisory_lock(hashtext('app.ensure_demo'))`.execute(conn);
    try {
      const found = await sql<{ id: string | null }>`SELECT app.demo_organization() AS id`.execute(
        conn,
      );
      const existing = found.rows[0]?.id;
      if (existing) return { orgId: existing, created: false };
      const pack = packs.get(DEMO_PACK);
      if (!pack) throw new Error(`the demo needs the ${DEMO_PACK} pack`);
      const made = await createCustomer(db, {
        organizationName: DEMO_SITE.organizationName,
        locationName: DEMO_SITE.locationName,
        timezone: DEMO_SITE.timezone,
        pack,
        entryToken: DEMO_ENTRY_TOKEN,
        then: async (tx, created) => {
          await tx
            .insertInto('hosts')
            .values({ org_id: created.orgId, ...DEMO_SITE.host })
            .execute();
          await sql`SELECT app.mark_demo_organization(${created.orgId})`.execute(tx);
        },
      });
      return { orgId: made.orgId, created: true };
    } finally {
      await sql`SELECT pg_advisory_unlock(hashtext('app.ensure_demo'))`.execute(conn);
    }
  });
}
