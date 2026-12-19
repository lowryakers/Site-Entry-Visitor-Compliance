// The only way request code reaches customer data.
//
// withTenant opens a transaction and sets `app.org_id` for its duration only
// (set_config(..., true) is transaction-local, so a pooled connection never
// carries one customer's id into the next request). Every table's row-level
// security policy filters on that setting. A query run outside withTenant sees
// no customer rows at all: it fails closed, never open.
import { sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from './database.ts';
import type { DB } from './schema.gen.ts';
import { markTenantTx } from '../storage/guard.ts';
import { locationIdsFor } from './location-scope.ts';

declare const tenantScoped: unique symbol;

/** A transaction bound to one organization. Only withTenant creates one. */
export type TenantTx = Transaction<DB> & { readonly [tenantScoped]: string };

const OrgId = z.uuid();

export async function withTenant<T>(
  db: Database,
  orgId: string,
  work: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  const id = OrgId.parse(orgId);
  return db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.org_id', ${id}, true)`.execute(trx);
    // A person scoped to some locations (decision 0106): the location_scope
    // policies hide the others for this transaction only.
    const locations = locationIdsFor(id);
    if (locations)
      await sql`SELECT set_config('app.location_ids', ${locations}, true)`.execute(trx);
    // Marked, so a bucket call made inside throws in tests (decision 0058).
    return markTenantTx(() => work(trx as TenantTx));
  });
}
