// INVARIANT: every database reaches the same schema by the same path.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import {
  checksumOf,
  migrate,
  MigrationError,
  planMigrations,
  readMigrations,
  type MigrationFile,
} from '../../src/db/migrate.ts';
import { ownerClient } from '../support/db.ts';
import { TEST_DB } from '../support/env.ts';

const file = (name: string, sql = `-- ${name}`): MigrationFile => ({
  name,
  sql,
  checksum: checksumOf(sql),
});

describe('planMigrations', () => {
  const files = [file('0001_a.sql'), file('0002_b.sql'), file('0003_c.sql')];
  const applied = (n: number) =>
    files.slice(0, n).map(({ name, checksum }) => ({ name, checksum }));

  it('applies everything to an empty database, in order', () => {
    expect(planMigrations(files, []).map((f) => f.name)).toEqual([
      '0001_a.sql',
      '0002_b.sql',
      '0003_c.sql',
    ]);
  });

  it('applies only what is new', () => {
    expect(planMigrations(files, applied(2)).map((f) => f.name)).toEqual(['0003_c.sql']);
  });

  it('refuses when an applied migration was edited', () => {
    const edited = [file('0001_a.sql', 'ALTER TABLE x ADD y int'), ...files.slice(1)];
    expect(() => planMigrations(edited, applied(2))).toThrow(/has been edited/);
  });

  it('refuses when an applied migration was deleted', () => {
    expect(() => planMigrations(files.slice(1), applied(2))).toThrow(/missing/);
  });

  it('refuses a new migration numbered before one already applied', () => {
    const late = [...files, file('0002_late.sql')].sort((a, b) => a.name.localeCompare(b.name));
    expect(() => planMigrations(late, applied(3))).toThrow(MigrationError);
  });
});

describe('the repository', () => {
  it('has well-formed, uniquely numbered migration files', async () => {
    const files = await readMigrations();
    expect(files.length).toBeGreaterThan(0);
  });
});

describe('the test database', () => {
  let owner: pg.Client;
  beforeAll(async () => {
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
  });

  it('was built from empty by applying every migration', async () => {
    const files = await readMigrations();
    const { rows } = await owner.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM meta.schema_migrations ORDER BY name',
    );
    expect(rows).toEqual(files.map(({ name, checksum }) => ({ name, checksum })));
  });

  it('is unchanged by running migrations again', async () => {
    expect(await migrate(TEST_DB.ownerUrl)).toEqual([]);
  });
});
