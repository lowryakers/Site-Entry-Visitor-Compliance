// The 'entry' access level: the token printed in a QR poster's URL (or saved on
// a kiosk tablet) identifies the customer, location and entry point. A revoked
// or unknown token gets the same 404 as a page that does not exist.
import { sql } from 'kysely';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../db/database.ts';
import { hashToken } from '../domain/tokens.ts';
import type { Authenticator } from './access.ts';
import type { SubscriptionStatus } from '@app/shared';
import { isLive } from '../billing/billing.ts';
import { withTenant } from '../db/tenant.ts';
import { HttpError, notFound } from './http-error.ts';

export interface EntryContext {
  orgId: string;
  locationId: string;
  entryPointId: string;
  /** The made-up demo site (decision 0049). */
  demo: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    entry?: EntryContext;
  }
}

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * @param billingEnabled where billing is on, a site's QR codes work only while
 * its subscription is live (trialing, active, or past due while Stripe retries).
 * @param demoEnabled the demo site (decision 0049) answers only while the demo
 * is on, and then without a subscription: it never has one.
 */
export function entryAuthenticator(
  db: Database,
  billingEnabled: boolean,
  demoEnabled = false,
): Authenticator {
  return async (request) => {
    const token = (request.params as { entryToken?: unknown }).entryToken;
    if (typeof token !== 'string' || !TOKEN.test(token)) throw notFound();
    const { rows } = await sql<{ org_id: string; location_id: string; entry_point_id: string }>`
      SELECT * FROM app.resolve_entry_point(${hashToken(token)})`.execute(db);
    const row = rows[0];
    if (!row) throw notFound();
    const org = await withTenant(db, row.org_id, (tx) =>
      tx.selectFrom('organizations').select('is_demo').executeTakeFirst(),
    );
    const demo = org?.is_demo === true;
    if (demo && !demoEnabled) throw notFound();
    if (billingEnabled && !demo) {
      const sub = await withTenant(db, row.org_id, (tx) =>
        tx.selectFrom('subscriptions').select('status').executeTakeFirst(),
      );
      if (!isLive((sub?.status ?? null) as SubscriptionStatus | null)) {
        throw new HttpError(403, 'site_inactive', 'Sign-in is not active for this site right now.');
      }
    }
    request.entry = {
      orgId: row.org_id,
      locationId: row.location_id,
      entryPointId: row.entry_point_id,
      demo,
    };
  };
}

/** The entry context of a request on an 'entry' route. Always set by the authenticator. */
export function entryOf(request: FastifyRequest): EntryContext {
  if (!request.entry)
    throw new Error('entry context missing: route is not declared with access "entry"');
  return request.entry;
}
