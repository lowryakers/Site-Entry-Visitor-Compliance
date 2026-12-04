import { parseConfig, ProvisionConfig } from '../src/config.ts';
import { provision } from '../src/db/provision.ts';

const config = parseConfig(ProvisionConfig);
await provision({
  adminUrl: config.DATABASE_ADMIN_URL,
  ownerUrl: config.MIGRATION_DATABASE_URL,
  runtimeUrl: config.DATABASE_URL,
});
console.log('Database and roles are provisioned.');
