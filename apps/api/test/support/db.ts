import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createDatabase, type Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { TEST_DB } from './env.ts';

/** The API's own connection: the runtime role, under row-level security. */
export const runtimeDatabase = (): Database => createDatabase(TEST_DB.runtimeUrl, { max: 4 });

/** A raw connection as the owner, for catalog queries and owner-level attacks. */
export async function ownerClient(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: TEST_DB.ownerUrl });
  await client.connect();
  return client;
}

/** A fresh organization, created the way sign-up will: id first, then the row under it. */
export async function createOrg(db: Database, name = 'Test Co'): Promise<string> {
  const id = randomUUID();
  await withTenant(db, id, (tx) => tx.insertInto('organizations').values({ id, name }).execute());
  return id;
}

/** Runs a query and returns the Postgres error code it fails with, or null. */
export async function sqlstateOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    return (err as { code?: string }).code ?? 'unknown';
  }
}

/**
 * A superuser connection to the test database, for setting up states the app
 * itself never produces (a visit three years old). Its session skips triggers,
 * so set-up can backdate a visit; it is never used to check a rule.
 */
export async function adminClient(): Promise<pg.Client> {
  const url = new URL(TEST_DB.adminUrl);
  url.pathname = `/${TEST_DB.database}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  return client;
}
