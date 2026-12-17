// Browser tests: a fresh database with one customer per industry pack. Each
// customer's QR token is e2e_<packId>_entry_token, so tests derive it from the
// pack they are exercising.
import { parseConfig, ProvisionConfig } from '../src/config.ts';
import { createDatabase } from '../src/db/database.ts';
import { resetLocalDatabase } from '../src/db/reset.ts';
import { createCustomer } from '../src/domain/setup.ts';
import { withTenant } from '../src/db/tenant.ts';
import { hashToken, newToken } from '../src/domain/tokens.ts';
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
  // Contractor certificate emails (decision 0093): a site whose contractors'
  // certificates expire in a week, one per browser project and language. The
  // API's job emails each of them when it starts; e2e/certificate-emails.spec.ts
  // reads the email from the log and follows its links.
  const food = loadPacks().get('food_plant');
  if (!food) throw new Error('food_plant pack missing');
  const certSite = await createCustomer(db, {
    organizationName: 'Contractor Email Co',
    locationName: 'North Yard',
    timezone: 'America/Denver',
    pack: food,
    entryToken: 'e2e_certificate_entry_token',
  });
  const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await withTenant(db, certSite.orgId, async (tx) => {
    const entryPoint = await tx.selectFrom('entry_points').select('id').executeTakeFirstOrThrow();
    const type = await tx
      .selectFrom('visitor_types')
      .select('id')
      .where('key', '=', 'contractor')
      .executeTakeFirstOrThrow();
    for (const project of ['phone-android', 'phone-iphone', 'tablet-kiosk'])
      for (const language of ['en', 'es'] as const) {
        const person = await tx
          .insertInto('people')
          .values({
            org_id: certSite.orgId,
            first_name: language === 'es' ? 'Lucía' : 'Rosa',
            last_name: 'Contratista',
            email: `certificate-${language}-${project}@example.com`,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await tx
          .insertInto('visits')
          .values({
            org_id: certSite.orgId,
            location_id: certSite.locationId,
            entry_point_id: entryPoint.id,
            visitor_type_id: type.id,
            person_id: person.id,
            language,
            pass_token_hash: hashToken(newToken()),
            documents_required: ['insurance'],
          })
          .execute();
        await tx
          .insertInto('documents')
          .values({
            org_id: certSite.orgId,
            person_id: person.id,
            kind: 'insurance',
            expires_on: inAWeek,
            content_type: 'application/pdf',
            data: Buffer.from('%PDF-1.4\n% seeded certificate\n'),
            size_bytes: 30,
            sha256: hashToken('seeded certificate'),
            token_hash: hashToken(newToken()),
          })
          .execute();
      }
  });
} finally {
  await db.destroy();
}
console.log('End-to-end database seeded.');
