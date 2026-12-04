// Runs before every deploy (railway.json preDeployCommand).
//  - With DATABASE_ADMIN_URL set (the first deploy only), creates the database
//    and its two roles. Remove that variable afterwards: the app never needs
//    administrator access to run.
//  - Always applies pending migrations, as the owner role.
import { MigrationConfig, parseConfig, ProvisionConfig } from '../src/config.ts';
import { migrate } from '../src/db/migrate.ts';
import { provision } from '../src/db/provision.ts';

if (process.env.DATABASE_ADMIN_URL) {
  const config = parseConfig(ProvisionConfig);
  await provision({
    adminUrl: config.DATABASE_ADMIN_URL,
    ownerUrl: config.MIGRATION_DATABASE_URL,
    runtimeUrl: config.DATABASE_URL,
  });
  console.log('Database and roles provisioned. Remove DATABASE_ADMIN_URL now that this is done.');
}
const config = parseConfig(MigrationConfig);
const applied = await migrate(config.MIGRATION_DATABASE_URL, {
  log: (m) => {
    console.log(m);
  },
});
console.log(
  applied.length ? `${applied.length} migration(s) applied.` : 'Database schema is up to date.',
);
