// One factory per tenant table, used by the tenant-isolation suite.
//
// The record type is keyed by every table in the generated schema, so adding a
// table without adding its factory here is a type error, and the isolation
// suite then proves the new table cannot leak between customers. Nobody has to
// remember to write that test.
import { randomUUID } from 'node:crypto';
import type { TenantTx } from '../../src/db/tenant.ts';
import type { DB } from '../../src/db/schema.gen.ts';

export type TenantTable = keyof DB;

/**
 * Inserts one row belonging to `orgId` using `tx`. The row's tenant key is
 * always `orgId`, even when `tx` is scoped to another organization: that is how
 * the suite checks that the database refuses a cross-tenant write.
 */
export type Factory = (tx: TenantTx, orgId: string) => Promise<unknown>;

/** The column each table's policy filters on. */
export const TENANT_KEY: Record<TenantTable, string> = {
  organizations: 'id',
  locations: 'org_id',
  audit_log: 'org_id',
};

export const FACTORIES: Record<TenantTable, Factory> = {
  // The org row already exists for the scoped org; a second one is inserted only
  // in the cross-tenant case, where it must be refused.
  organizations: (tx, orgId) =>
    tx
      .insertInto('organizations')
      .values({ id: orgId, name: `Org ${randomUUID().slice(0, 8)}` })
      .execute(),
  locations: (tx, orgId) =>
    tx
      .insertInto('locations')
      .values({ org_id: orgId, name: 'Main plant', timezone: 'America/Denver' })
      .execute(),
  audit_log: (tx, orgId) =>
    tx
      .insertInto('audit_log')
      .values({ org_id: orgId, actor_type: 'system', action: 'test.event' })
      .execute(),
};
