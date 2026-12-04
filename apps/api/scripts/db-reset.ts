// Local development only: drop the database, recreate it, and migrate from 0001.
// Use it while a new migration is still unmerged and being edited.
import { parseConfig, ProvisionConfig } from '../src/config.ts';
import { migrate } from '../src/db/migrate.ts';
import { provision } from '../src/db/provision.ts';

if (process.env.NODE_ENV === 'production') {
  throw new Error('db:reset refuses to run with NODE_ENV=production');
}
const config = parseConfig(ProvisionConfig);
const host = new URL(config.MIGRATION_DATABASE_URL).hostname;
if (!['localhost', '127.0.0.1'].includes(host)) {
  throw new Error(`db:reset only runs against a local database, not ${host}`);
}
await provision({
  adminUrl: config.DATABASE_ADMIN_URL,
  ownerUrl: config.MIGRATION_DATABASE_URL,
  runtimeUrl: config.DATABASE_URL,
  recreate: true,
});
const applied = await migrate(config.MIGRATION_DATABASE_URL);
console.log(`Database recreated; ${applied.length} migration(s) applied.`);
