// Browser tests: a fresh database with one customer per industry pack. Each
// customer's QR token is e2e_<packId>_entry_token, so tests derive it from the
// pack they are exercising.
import { parseConfig, ProvisionConfig } from '../src/config.ts';
import { createDatabase } from '../src/db/database.ts';
import { resetLocalDatabase } from '../src/db/reset.ts';
import { createCustomer } from '../src/domain/setup.ts';
import { withTenant } from '../src/db/tenant.ts';
import { hashToken } from '../src/domain/tokens.ts';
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
    const site = await createCustomer(db, {
      organizationName: `${pack.name.en} Co`,
      locationName: 'Plant 1',
      timezone: 'America/Denver',
      pack,
      entryToken: `e2e_${pack.id}_entry_token`,
    });
    // A tablet at the door too, so the kiosk behaviour is tested for every pack.
    const kioskToken = `e2e_${pack.id}_kiosk_token`;
    await withTenant(db, site.orgId, (tx) =>
      tx
        .insertInto('entry_points')
        .values({
          org_id: site.orgId,
          location_id: site.locationId,
          kind: 'kiosk',
          label: 'Tablet at the door',
          token: kioskToken,
          token_hash: hashToken(kioskToken),
        })
        .execute(),
    );
  }
} finally {
  await db.destroy();
}
console.log('End-to-end database seeded.');
