import { sql } from 'kysely';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { HealthResponse } from '@app/shared';
import type { Database } from '../db/database.ts';

/** Liveness and database reachability, for the host and the synthetic monitor. */
export const healthRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/api/health',
      { config: { access: 'public' }, schema: { response: { 200: HealthResponse } } },
      async () => {
        await sql`SELECT 1`.execute(db);
        return { status: 'ok' as const, database: 'ok' as const };
      },
    );
    done();
  };
