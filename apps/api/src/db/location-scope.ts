// Per-location permissions (decision 0097): which of a site's locations the
// signed-in person's request may see.
//
// Worked out once per request, server-side, when the session is checked
// (http/user-auth.ts), never from anything the browser sends. Every 'user'
// route's handler then runs inside that scope (http/access.ts), and withTenant
// hands it to Postgres for each transaction it opens, where the location_scope
// policies (migration 0054) hide other locations' visits, entry points, roll
// call people, invites, bookings, paper sheets, previous records and pending
// uploads. No route has to remember it, including routes added later.
import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'kysely';
import type { Database } from './database.ts';
import { withTenant, type TenantTx } from './tenant.ts';

export interface LocationScope {
  orgId: string;
  /** The locations this person may see; null for every location. */
  locations: readonly string[] | null;
}

const scopes = new AsyncLocalStorage<LocationScope | undefined>();

/** Runs a request's work inside the signed-in person's location scope. */
export const runInLocationScope = <T>(scope: LocationScope | undefined, work: () => T): T =>
  scopes.run(scope, work);

/** The scope of the request this code is running for, if any. */
export const currentLocationScope = (): LocationScope | undefined => scopes.getStore();

/**
 * Work done for a scoped person that has to see every location. Kept to a
 * reviewed list (test/invariants/location-scope.test.ts): starting a roll
 * call, which lists everyone on site at every location (decision 0018).
 */
export const siteWide = <T>(work: () => T): T => scopes.run(undefined, work);

/** What withTenant sets for this transaction: the scope's ids, when it is this org's. */
export function locationIdsFor(orgId: string): string | null {
  const scope = currentLocationScope();
  if (!scope?.locations || scope.orgId !== orgId) return null;
  return `{${scope.locations.join(',')}}`;
}

export interface UserLocations {
  /** null: every location. */
  locations: string[] | null;
  /** Whether the site's first location is one of them (always true when unscoped). */
  hasFirstLocation: boolean;
}

export const ALL_LOCATIONS: UserLocations = { locations: null, hasFirstLocation: true };

/**
 * A person's locations, oldest first, with their names. Owners and the helper
 * always have every location (decision 0097); so does everyone at a site with
 * one location, and anyone with no rows in user_locations. null: every location.
 */
export async function scopedLocations(
  tx: TenantTx,
  user: { userId: string; role: string; helper: boolean },
): Promise<{ locations: { id: string; name: string }[]; hasFirstLocation: boolean } | null> {
  if (user.role === 'owner' || user.helper) return null;
  const { rows } = await sql<{ id: string; name: string; first: boolean; n: number }>`
    WITH ordered AS (
      SELECT l.id, l.name, row_number() OVER (ORDER BY l.created_at, l.id) AS place,
             count(*) OVER () AS n
      FROM locations l
    )
    SELECT o.id::text AS id, o.name, o.place = 1 AS first, o.n::int AS n
    FROM ordered o JOIN user_locations ul ON ul.location_id = o.id AND ul.user_id = ${user.userId}
    ORDER BY o.place`.execute(tx);
  if (!rows.length || (rows[0]?.n ?? 0) < 2) return null;
  return {
    locations: rows.map((r) => ({ id: r.id, name: r.name })),
    hasFirstLocation: rows.some((r) => r.first),
  };
}

/** The scope a signed-in person's requests run in: worked out once per request. */
export async function userLocations(
  db: Database,
  user: { orgId: string; userId: string; role: string; helper: boolean },
): Promise<UserLocations> {
  if (user.role === 'owner' || user.helper) return ALL_LOCATIONS;
  const scoped = await withTenant(db, user.orgId, (tx) => scopedLocations(tx, user));
  return scoped
    ? { locations: scoped.locations.map((l) => l.id), hasFirstLocation: scoped.hasFirstLocation }
    : ALL_LOCATIONS;
}
