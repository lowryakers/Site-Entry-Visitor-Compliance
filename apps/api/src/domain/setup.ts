// Creating a customer: organization, first location, a QR entry point, and the
// content of their chosen industry pack. Sign-up (M2) calls this; so do the
// development seed and the tests, so all three set up a customer the same way.
import { randomUUID } from 'node:crypto';
import type { Pack } from '@app/shared';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { applyPack } from '../packs/apply.ts';
import { hashToken, newToken } from './tokens.ts';

export interface NewCustomer {
  organizationName: string;
  locationName: string;
  timezone: string;
  pack: Pack;
  /** Fixed entry token, for the development seed only. Otherwise one is generated. */
  entryToken?: string;
}

export interface CreatedCustomer {
  orgId: string;
  locationId: string;
  entryToken: string;
}

export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export async function createCustomer(db: Database, input: NewCustomer): Promise<CreatedCustomer> {
  if (!isTimeZone(input.timezone)) throw new Error(`Unknown time zone ${input.timezone}`);
  const orgId = randomUUID();
  const entryToken = input.entryToken ?? newToken();
  return withTenant(db, orgId, async (tx) => {
    await tx
      .insertInto('organizations')
      .values({ id: orgId, name: input.organizationName })
      .execute();
    const location = await tx
      .insertInto('locations')
      .values({ org_id: orgId, name: input.locationName, timezone: input.timezone })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('entry_points')
      .values({
        org_id: orgId,
        location_id: location.id,
        kind: 'qr',
        label: 'Main entrance',
        token_hash: hashToken(entryToken),
      })
      .execute();
    await applyPack(tx, orgId, input.pack);
    return { orgId, locationId: location.id, entryToken };
  });
}
