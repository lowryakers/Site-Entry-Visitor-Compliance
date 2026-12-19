// INVARIANT: a person given some of a site's locations (decision 0106) sees
// and changes only those locations' records, and that holds for code added
// later without anyone remembering it:
//   1. every table with a location_id is filtered by a location_scope policy,
//      or is on a short reviewed list of exceptions;
//   2. a change a scoped person may make is on a reviewed list (undeclared
//      changes are refused to them), and so is everything kept at the first
//      location;
//   3. the one way to step outside the scope (siteWide) is used in reviewed
//      places alone.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { ownerClient, runtimeDatabase } from '../support/db.ts';

let db: Database;
let owner: pg.Client;
beforeAll(async () => {
  db = runtimeDatabase();
  owner = await ownerClient();
});
afterAll(async () => {
  await db.destroy();
  await owner.end();
});

/**
 * Tables that hold a location_id and are not filtered by it, each for a reason.
 * Adding one changes in review, on purpose.
 */
const UNFILTERED_LOCATION_TABLES = {
  // The first location's booking page settings: reached through 'first' routes alone.
  booking_settings: 'first location only',
  // Our own check-in record's sums (decision 0075): never shown to a site.
  check_in_counts: 'not shown to a site',
  // The site's one safety video, kept with the first location, plays at every location (0095).
  safety_videos: 'site-wide',
  // Who has which location: the scope itself, read when the session is checked.
  user_locations: 'the scope itself',
  // A gate's ticket for the video on a visitor's phone: entry routes alone.
  video_watch_tickets: 'entry routes only',
};

/** Changes a scoped person may make, at their own locations. Reviewed on purpose. */
const SCOPED_CHANGES = [
  'POST /api/auth/logout',
  'POST /api/staff/visits/:visitId/sign-out',
  'POST /api/staff/visits/:visitId/documents/:kind',
  'POST /api/staff/visits/:visitId/documents/:kind/uploads',
  'POST /api/staff/visits/:visitId/documents/:kind/uploads/retry',
  // Reading a late certificate, and checking a certificate's reading (decision 0109):
  // a visit or a document they can see, at one of their locations.
  'POST /api/staff/visits/:visitId/documents/:kind/reading',
  'POST /api/staff/documents/:documentId/reading',
  // Starting one lists everyone at every location (decision 0018); they see theirs.
  'POST /api/staff/roll-calls',
  'POST /api/staff/roll-calls/:rollCallId/marks',
  // A preview of one of their entry points; nothing is saved (decision 0057).
  'POST /api/staff/preview/:entryPointId/screening',
  'POST /api/staff/preview/:entryPointId/visits',
  // A per-location setting (decision 0099): set for their own locations; another is 404.
  'PUT /api/staff/contractor-emails',
  // Request a feature (decision 0101): an email to Entrisa; changes nothing at the site.
  'POST /api/staff/feature-requests',
];

/** Kept at the site's first location: open to a scoped person who has it. */
const FIRST_LOCATION_ROUTES = [
  'POST /api/staff/entry-points/kiosk',
  'GET /api/staff/invites',
  'POST /api/staff/invites',
  'POST /api/staff/invites/:inviteId/cancel',
  'GET /api/staff/schedule',
  'POST /api/staff/schedule/:bookingId/:action',
  'PUT /api/staff/schedule/:bookingId/door',
  'GET /api/staff/schedule/settings',
  'PUT /api/staff/schedule/settings',
  'POST /api/staff/schedule/settings/new-link',
  'GET /api/staff/booking-files/:fileId',
  'GET /api/staff/paper-sheets',
  'POST /api/staff/paper-sheets',
  'GET /api/staff/paper-sheets/:sheetId',
  'POST /api/staff/paper-sheets/uploads',
  // Reading a sheet's names (decision 0110), with the sheet.
  'POST /api/staff/paper-sheets/:sheetId/reading',
  'GET /api/staff/paper-sheets/:sheetId/scan',
  'POST /api/staff/paper-sheets/:sheetId/rows',
  'GET /api/staff/paper-sheets/:sheetId/view',
  'GET /api/staff/paper-sheets/search',
  'GET /api/staff/previous-records',
  'POST /api/staff/previous-records',
  'GET /api/staff/previous-records/:recordId',
  'DELETE /api/staff/previous-records/:recordId',
];

describe('the database', () => {
  it('filters every table with a location by the person’s locations', async () => {
    const { rows } = await owner.query<{ table: string; scoped: boolean }>(`
      SELECT c.relname AS table,
             EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
                     AND p.tablename = c.relname AND p.policyname = 'location_scope'
                     AND p.permissive = 'RESTRICTIVE') AS scoped
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'location_id' AND NOT a.attisdropped
      WHERE c.relkind IN ('r', 'p') ORDER BY 1`);
    const unfiltered = rows.filter((r) => !r.scoped).map((r) => r.table);
    expect(unfiltered).toEqual(Object.keys(UNFILTERED_LOCATION_TABLES).sort());
  });
});

describe('the server', () => {
  it('refuses every other change to a scoped person, and gates the first location’s routes', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const user = app.routeTable.filter((r) => r.access === 'user' && r.method !== 'HEAD');
    const label = (r: { method: string; url: string }) => `${r.method} ${r.url}`;
    const scopedChanges = user
      .filter((r) => r.method !== 'GET' && r.locations === 'scoped')
      .map(label)
      .sort();
    expect(scopedChanges).toEqual([...SCOPED_CHANGES].sort());
    expect(
      user
        .filter((r) => r.locations === 'first')
        .map(label)
        .sort(),
    ).toEqual([...FIRST_LOCATION_ROUTES].sort());
    // Every read is scoped or first-location; no read is refused outright.
    expect(user.filter((r) => r.method === 'GET' && r.locations === 'all').map(label)).toEqual([]);
    // Finishing a roll call is for someone with every location.
    expect(
      user.find((r) => label(r) === 'POST /api/staff/roll-calls/:rollCallId/finish')?.locations,
    ).toBe('all');
    await app.close();
  });
});

describe('the code', () => {
  const src = fileURLToPath(new URL('../../src', import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
    });

  it('steps outside a person’s locations in reviewed places alone', () => {
    const uses = files(src)
      .filter((f) => !f.endsWith('location-scope.ts'))
      .flatMap((f) =>
        [...readFileSync(f, 'utf8').matchAll(/\bsiteWide\(/g)].map(() => relative(src, f)),
      );
    // Starting a roll call: the list is everyone at every location (decision 0018).
    expect(uses).toEqual(['routes/staff.ts']);
  });
});
