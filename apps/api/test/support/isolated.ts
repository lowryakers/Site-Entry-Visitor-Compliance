// A database of this test file's own, for tests whose code works across every
// organization at once (the nightly purge): with the shared database, another
// file's rows, changing mid-run, would be in play. Created and migrated from
// 0001 before the file's own set-up; the global set-up has made the roles.
import pg from 'pg';
import { beforeAll } from 'vitest';
import { migrate } from '../../src/db/migrate.ts';
import { provision } from '../../src/db/provision.ts';
import { TEST_DB, useDatabase } from './env.ts';

/** Call at the top of the file, before its own beforeAll. */
export function isolatedDatabase(name: string): void {
  if (!/^[a-z_]+$/.test(name)) throw new Error(`bad database name ${name}`);
  useDatabase(`site_entry_test_${name}`);
  beforeAll(async () => {
    // Provisioning also sets the shared roles: one file at a time.
    const lock = new pg.Client({ connectionString: TEST_DB.adminUrl });
    await lock.connect();
    try {
      await lock.query(`SELECT pg_advisory_lock(hashtext('test.provision'))`);
      await provision({
        adminUrl: TEST_DB.adminUrl,
        ownerUrl: TEST_DB.ownerUrl,
        runtimeUrl: TEST_DB.runtimeUrl,
        recreate: true,
      });
    } finally {
      await lock.end();
    }
    await migrate(TEST_DB.ownerUrl);
  }, 120_000);
}
