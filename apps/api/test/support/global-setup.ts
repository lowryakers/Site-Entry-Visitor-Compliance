import { migrate } from '../../src/db/migrate.ts';
import { provision } from '../../src/db/provision.ts';
import { TEST_DB } from './env.ts';

export default async function setup(): Promise<void> {
  await provision({
    adminUrl: TEST_DB.adminUrl,
    ownerUrl: TEST_DB.ownerUrl,
    runtimeUrl: TEST_DB.runtimeUrl,
    recreate: true,
  });
  await migrate(TEST_DB.ownerUrl);
}
