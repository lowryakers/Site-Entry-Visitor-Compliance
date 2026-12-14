import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { DB } from './schema.gen.ts';

export type Database = Kysely<DB>;

const pools = new WeakMap<Database, pg.Pool>();

export function createDatabase(connectionString: string, options: { max?: number } = {}): Database {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });
  const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  pools.set(db, pool);
  return db;
}

/**
 * The pool behind a database: connections checked out and callers waiting for
 * one. Read by the storage failure tests and the load test (decision 0058): a
 * slow bucket must never hold a connection.
 */
export function poolStats(db: Database): { max: number; checkedOut: number; waiting: number } {
  const pool = pools.get(db);
  if (!pool) return { max: 0, checkedOut: 0, waiting: 0 };
  return {
    max: pool.options.max,
    checkedOut: pool.totalCount - pool.idleCount,
    waiting: pool.waitingCount,
  };
}
