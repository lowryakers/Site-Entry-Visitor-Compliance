// Local development: drop the database, recreate it, and migrate from 0001.
// Use it while a new migration is still unmerged and being edited.
import { parseConfig, ProvisionConfig } from '../src/config.ts';
import { resetLocalDatabase } from '../src/db/reset.ts';

const config = parseConfig(ProvisionConfig);
const applied = await resetLocalDatabase({
  adminUrl: config.DATABASE_ADMIN_URL,
  ownerUrl: config.MIGRATION_DATABASE_URL,
  runtimeUrl: config.DATABASE_URL,
});
console.log(`Database recreated; ${applied.length} migration(s) applied.`);
