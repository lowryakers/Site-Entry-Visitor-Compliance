import { MigrationConfig, parseConfig } from '../src/config.ts';
import { migrate } from '../src/db/migrate.ts';

const config = parseConfig(MigrationConfig);
const applied = await migrate(config.MIGRATION_DATABASE_URL, {
  log: (m) => {
    console.log(m);
  },
});
console.log(applied.length ? `${applied.length} migration(s) applied.` : 'Already up to date.');
