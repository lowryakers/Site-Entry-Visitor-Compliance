import { sql } from 'kysely';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { HealthResponse, StorageHealth } from '@app/shared';
import type { Database } from '../db/database.ts';
import { postgresStorage } from '../storage/postgres.ts';
import type { Storage } from '../storage/index.ts';

// Postgres codes meaning "connected, but the schema is not there": the
// migrations have not run against this database.
const NOT_MIGRATED = new Set(['3F000', '42883', '42P01']);

/**
 * Liveness and readiness, for the host's health check and the synthetic
 * monitor. It runs as the API's own role and calls a function every request
 * depends on, so "ok" means the API can actually serve customers: connected,
 * logged in as itself, and migrated. Anything less is 503, with the cause
 * logged on one line.
 */
/** Degraded: the breaker is open, five or more failures in five minutes, or slow. */
export const STORAGE_SLOW_P95_MS = 2_000;

export const healthRoutes =
  (db: Database, storage: Storage = postgresStorage()): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // The file bucket's state (decision 0058), for a second uptime check. Always
    // 200 and never part of /api/health: a bucket outage must never fail a
    // deploy's health check. Counts only; never a key, a URL or a credential.
    // Makes no bucket call itself: it reports what real calls saw.
    app.get(
      '/api/health/storage',
      { config: { access: 'public' }, schema: { response: { 200: StorageHealth } } },
      async (request) => {
        const stats = storage.stats();
        let pendingUploads = 0;
        let failedUploads24h = 0;
        try {
          const r = await sql<{
            pending: number;
            failed_24h: number;
          }>`SELECT * FROM app.storage_upload_counts()`.execute(db);
          pendingUploads = r.rows[0]?.pending ?? 0;
          failedUploads24h = r.rows[0]?.failed_24h ?? 0;
        } catch (err) {
          request.log.error({ err }, 'storage health: upload counts unavailable');
        }
        const degraded =
          stats.breaker === 'open' || stats.errors5m >= 5 || stats.p95Ms5m > STORAGE_SLOW_P95_MS;
        return {
          storage:
            storage.driver !== 's3'
              ? ('off' as const)
              : degraded
                ? ('degraded' as const)
                : ('ok' as const),
          breaker: stats.breaker,
          errors5m: stats.errors5m,
          p95Ms5m: stats.p95Ms5m,
          pendingUploads,
          failedUploads24h,
        };
      },
    );
    // /health is the same check at a short address, for an uptime monitor.
    for (const path of ['/api/health', '/health'])
      app.get(
        path,
        {
          config: { access: 'public' },
          schema: { response: { 200: HealthResponse, 503: HealthResponse } },
        },
        async (request, reply) => {
          try {
            await sql`SELECT app.current_org_id()`.execute(db);
            return { status: 'ok' as const, database: 'ok' as const };
          } catch (err) {
            const code = (err as { code?: string }).code;
            const database =
              code && NOT_MIGRATED.has(code) ? ('not_migrated' as const) : ('unreachable' as const);
            request.log.error({ err, code, database }, 'health check: database not ready');
            return reply.code(503).send({ status: 'unavailable' as const, database });
          }
        },
      );
    done();
  };
