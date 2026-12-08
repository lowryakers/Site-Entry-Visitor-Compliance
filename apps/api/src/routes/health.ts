import { sql } from 'kysely';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { HealthResponse } from '@app/shared';
import type { Database } from '../db/database.ts';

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
export const healthRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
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
