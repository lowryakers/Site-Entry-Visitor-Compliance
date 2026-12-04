// Browser tests: a fresh database with one customer per industry pack. Each
// customer's QR token is e2e_<packId>_entry_token, so tests derive it from the
// pack they are exercising.
import { parseConfig, ProvisionConfig } from '../src/config.ts';
import { createDatabase } from '../src/db/database.ts';
import { resetLocalDatabase } from '../src/db/reset.ts';
import { createCustomer } from '../src/domain/setup.ts';
import { loadPacks } from '../src/packs/catalog.ts';

const config = parseConfig(ProvisionConfig);
await resetLocalDatabase({
  adminUrl: config.DATABASE_ADMIN_URL,
  ownerUrl: config.MIGRATION_DATABASE_URL,
  runtimeUrl: config.DATABASE_URL,
});
const db = createDatabase(config.DATABASE_URL);
try {
  for (const pack of loadPacks().values()) {
    await createCustomer(db, {
      organizationName: `${pack.name.en} Co`,
      locationName: 'Plant 1',
      timezone: 'America/Denver',
      pack,
      entryToken: `e2e_${pack.id}_entry_token`,
    });
  }
} finally {
  await db.destroy();
}
console.log('End-to-end database seeded.');
