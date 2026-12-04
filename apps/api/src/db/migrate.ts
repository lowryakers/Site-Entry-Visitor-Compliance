// SQL-first migrations.
//
// A migration is a numbered .sql file in apps/api/migrations. Once applied, its
// contents are recorded by checksum and may never change: a database that ran
// version A of a file and one that ran version B would otherwise both claim to
// be "at 0007" while having different schemas. To change something, write the
// next migration.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));
const FILE_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

export interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
}

export interface AppliedMigration {
  name: string;
  checksum: string;
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

export const checksumOf = (sql: string): string => createHash('sha256').update(sql).digest('hex');

export async function readMigrations(dir: string = MIGRATIONS_DIR): Promise<MigrationFile[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort();
  const files: MigrationFile[] = [];
  for (const name of names) {
    if (!FILE_NAME.test(name)) {
      throw new MigrationError(`Migration file name "${name}" must look like 0001_snake_case.sql`);
    }
    const sql = await readFile(join(dir, name), 'utf8');
    files.push({ name, sql, checksum: checksumOf(sql) });
  }
  const numbers = files.map((f) => f.name.slice(0, 4));
  const duplicate = numbers.find((n, i) => numbers.indexOf(n) !== i);
  if (duplicate) throw new MigrationError(`Two migrations share the number ${duplicate}`);
  return files;
}

/**
 * Decides which files to apply. Pure, so every refusal is unit-tested.
 * Refuses when an applied migration was edited or deleted, or when a new file
 * sorts before one that is already applied (it would never run in production
 * in the order it ran on a fresh database).
 */
export function planMigrations(
  files: readonly MigrationFile[],
  applied: readonly AppliedMigration[],
): MigrationFile[] {
  const byName = new Map(files.map((f) => [f.name, f]));
  for (const a of applied) {
    const file = byName.get(a.name);
    if (!file)
      throw new MigrationError(`Applied migration ${a.name} is missing from the repository`);
    if (file.checksum !== a.checksum) {
      throw new MigrationError(
        `Applied migration ${a.name} has been edited. Revert the edit and write a new migration instead.`,
      );
    }
  }
  const appliedNames = new Set(applied.map((a) => a.name));
  const lastApplied = [...appliedNames].sort().at(-1);
  const pending = files.filter((f) => !appliedNames.has(f.name));
  const early = lastApplied ? pending.find((f) => f.name < lastApplied) : undefined;
  if (early) {
    throw new MigrationError(
      `Migration ${early.name} sorts before ${lastApplied ?? ''}, which is already applied. Renumber it after the latest.`,
    );
  }
  return pending;
}

/** Applies pending migrations, each in its own transaction. Returns the names applied. */
export async function migrate(
  ownerUrl: string,
  options: { dir?: string; log?: (message: string) => void } = {},
): Promise<string[]> {
  const log = options.log ?? (() => undefined);
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    // One runner at a time, e.g. two app instances starting together.
    await client.query("SELECT pg_advisory_lock(hashtext('meta.schema_migrations'))");
    await client.query('CREATE SCHEMA IF NOT EXISTS meta');
    await client.query(`CREATE TABLE IF NOT EXISTS meta.schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<AppliedMigration>(
      'SELECT name, checksum FROM meta.schema_migrations ORDER BY name',
    );
    const pending = planMigrations(await readMigrations(options.dir), rows);
    for (const file of pending) {
      await client.query('BEGIN');
      try {
        await client.query(file.sql);
        await client.query('INSERT INTO meta.schema_migrations (name, checksum) VALUES ($1, $2)', [
          file.name,
          file.checksum,
        ]);
        await client.query('COMMIT');
        log(`applied ${file.name}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new MigrationError(`${file.name} failed: ${(err as Error).message}`, { cause: err });
      }
    }
    return pending.map((f) => f.name);
  } finally {
    await client
      .query("SELECT pg_advisory_unlock(hashtext('meta.schema_migrations'))")
      .catch(() => undefined);
    await client.end();
  }
}
