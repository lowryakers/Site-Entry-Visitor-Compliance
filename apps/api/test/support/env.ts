// The test database. It is dropped and rebuilt from migration 0001 on every run,
// so the suite always proves that a brand-new database comes up correctly.
const admin =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const host = new URL(admin).host;

let database = 'site_entry_test';

/**
 * Points this test file's connections at its own database (see isolated.ts).
 * Call before any connection is made: at the top of the file.
 */
export function useDatabase(name: string): void {
  database = name;
}

export const TEST_DB = {
  adminUrl: admin,
  get ownerUrl() {
    return `postgres://se_test_owner:test_owner_password@${host}/${database}`;
  },
  get runtimeUrl() {
    return `postgres://se_test_api:test_api_password@${host}/${database}`;
  },
  runtimeUser: 'se_test_api',
  ownerUser: 'se_test_owner',
  get database() {
    return database;
  },
};
