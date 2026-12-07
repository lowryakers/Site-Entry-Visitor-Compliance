// Creating a customer: organization, first location, a QR entry point, the
// content of their chosen industry pack, and (at sign-up) its first user.
// Sign-up, the development seed and the tests all call this, so all three set
// up a customer the same way.
import { randomUUID } from 'node:crypto';
import { packContent, type Language, type Pack, type Setup } from '@app/shared';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { applyPack } from '../packs/apply.ts';
import { hashToken, newToken } from './tokens.ts';

export interface NewCustomer {
  organizationName: string;
  locationName: string;
  timezone: string;
  pack: Pack;
  /** Lean (essential questions and agreements only) or full. Defaults to full. */
  setup?: Setup;
  /** Fixed entry token, for the development seed only. Otherwise one is generated. */
  entryToken?: string;
  /** The first user, an owner. Created in the same transaction as the customer. */
  owner?: { name: string; email: string; language?: Language };
  /** Runs inside the same transaction, after everything is created (sign-up queues its email here). */
  then?: (tx: TenantTx, created: CreatedCustomer) => Promise<void>;
}

export interface CreatedCustomer {
  orgId: string;
  locationId: string;
  entryToken: string;
  ownerId: string | null;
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
        token: entryToken,
        token_hash: hashToken(entryToken),
      })
      .execute();
    await applyPack(tx, orgId, packContent(input.pack, input.setup ?? 'full'));
    const owner = input.owner
      ? await tx
          .insertInto('users')
          .values({
            org_id: orgId,
            email: input.owner.email,
            name: input.owner.name,
            role: 'owner',
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      : null;
    // The owner is the first person visitors can ask for, so arrival alerts
    // work from day one without another setup step (decision 0012).
    if (input.owner) {
      await tx
        .insertInto('hosts')
        .values({
          org_id: orgId,
          name: input.owner.name,
          email: input.owner.email,
          language: input.owner.language ?? 'en',
        })
        .execute();
    }
    const created = { orgId, locationId: location.id, entryToken, ownerId: owner?.id ?? null };
    if (input.then) await input.then(tx, created);
    return created;
  });
}
