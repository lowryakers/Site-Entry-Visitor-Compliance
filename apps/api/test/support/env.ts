// The test database. It is dropped and rebuilt from migration 0001 on every run,
// so the suite always proves that a brand-new database comes up correctly.
const admin =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const host = new URL(admin).host;

export const TEST_DB = {
  adminUrl: admin,
  ownerUrl: `postgres://se_test_owner:test_owner_password@${host}/site_entry_test`,
  runtimeUrl: `postgres://se_test_api:test_api_password@${host}/site_entry_test`,
  runtimeUser: 'se_test_api',
  ownerUser: 'se_test_owner',
} as const;
